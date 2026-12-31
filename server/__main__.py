"""サーバーの入口。引数を読み、部品を作ってつなぎ、起動する。例外は、表示と終了コードに変える。

既定値は持たない。どの値も引数で受け取る（scripts/serve.sh が .env から決めて渡す）。
"""

import argparse
import os
import signal
import sys
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from http.server import ThreadingHTTPServer
from pathlib import Path
from types import FrameType

from server.adapters.kindle_fetch_process import KindleFetchProcess
from server.adapters.reading_log_folder import FileSystemReadingLogFolder
from server.adapters.sqlite_backup import SqliteBackup
from server.adapters.sqlite_library_store import SqliteLibraryStore
from server.domain.errors import BookLogServerError, ServerStartError
from server.usecases.kindle_fetch import KindleFetchService
from server.usecases.reading_log import ReadingLogService
from server.web.http_handler import ApiServices, create_request_handler_class

EXIT_CODE_FAILURE = 1

MAX_PORT = 65535

LOOPBACK_HOST_NAMES = frozenset({"localhost", "127.0.0.1", "::1"})
"""この PC の中から開くときの名前とアドレス。いつも受け付ける。"""

WILDCARD_BIND_ADDRESSES = frozenset({"", "0.0.0.0", "::"})
"""「どのアドレスでも待ち受ける」を表す値。開くときの名前にはならない。"""


@dataclass(frozen=True)
class BackupOptions:
    """バックアップのしかた。

    Attributes:
        directory: バックアップを置くフォルダ。
        keep_count: 残すバックアップの数。1 以上。
    """

    directory: Path
    keep_count: int


@dataclass(frozen=True)
class KindleFetchOptions:
    """画面からの求めに応じた、Kindle の本の一覧と、読書の記録の取得のしかた。

    Attributes:
        command_path: 取得のスクリプト。2 つの取得で、同じものを使う。
        min_interval_seconds: 前の取得（どちらの種類でも）が終わってから、次の取得を始められるまでの秒数。0 以上。
    """

    command_path: Path
    min_interval_seconds: int


@dataclass(frozen=True)
class ServerOptions:
    """サーバーの起動のしかた。

    Attributes:
        port: 待ち受けるポート。0 なら、空いているポートを OS に選ばせる。
        bind: 待ち受けるアドレス。
        database_path: データベースのファイル。
        static_root: 配るファイルの置き場所。
        backup: バックアップのしかた。バックアップしないなら None。
        kindle_fetch: Kindle の本の一覧と、読書の記録の取得のしかた。
        reading_log_dir: 読んだ位置の控えのフォルダ。まだなくてもよい（取得も、過去の記録の取り込みも、1 度もしていないとき）。
        allowed_host_names: この PC の中からの名前と待ち受けるアドレスのほかに、開くときに使ってよい名前。
    """

    port: int
    bind: str
    database_path: Path
    static_root: Path
    backup: BackupOptions | None
    kindle_fetch: KindleFetchOptions
    reading_log_dir: Path
    allowed_host_names: frozenset[str]


class _RaisingArgumentParser(argparse.ArgumentParser):
    """引数の誤りを、プロセスの終了ではなく例外で知らせる。終了は入口だけが行うためである。"""

    def error(self, message: str) -> None:  # type: ignore[override]
        raise ServerStartError(f"引数が正しくありません: {message}")


def _create_argument_parser() -> argparse.ArgumentParser:
    """受け付ける引数を決めた、引数の読み取りを作る。"""
    parser = _RaisingArgumentParser(prog="python3 -m server", description="book_logs のローカルサーバー")
    parser.add_argument("--port", type=int, required=True, help="待ち受けるポート")
    parser.add_argument("--bind", required=True, help="待ち受けるアドレス")
    parser.add_argument("--database", type=Path, required=True, help="データベースのファイル")
    parser.add_argument("--static-root", type=Path, required=True, help="配るファイルの置き場所")
    parser.add_argument("--backup-dir", type=Path, help="バックアップを置くフォルダ。--backup-keep と一緒に渡す")
    parser.add_argument("--backup-keep", type=int, help="残すバックアップの数")
    parser.add_argument(
        "--kindle-fetch-command",
        type=Path,
        required=True,
        help="Kindle の本の一覧と、読書の記録を取得するスクリプト",
    )
    parser.add_argument(
        "--kindle-fetch-min-interval-seconds",
        type=int,
        required=True,
        help="前の取得（Kindle の本の一覧か、読書の記録）が終わってから、次の取得を始められるまでの秒数",
    )
    parser.add_argument("--reading-log-dir", type=Path, required=True, help="読んだ位置の控えのフォルダ")
    parser.add_argument(
        "--allow-host",
        action="append",
        default=[],
        help="ほかの端末から開くときに使う、この PC の名前やアドレス。いくつでも渡せる",
    )
    return parser


def _to_kindle_fetch_options(command_path: Path, min_interval_seconds: int) -> KindleFetchOptions:
    """引数で受け取った、Kindle の本の一覧と、読書の記録の取得のしかたを確かめる。

    Raises:
        ServerStartError: スクリプトのファイルがないとき、実行の権限がないとき、間隔が 0 未満のとき。
    """
    if not command_path.is_file():
        raise ServerStartError(f"--kindle-fetch-command のファイルがありません: {command_path}")
    # 実行できないことが、画面のボタンを押すまで分からないのを防ぐ
    if not os.access(command_path, os.X_OK):
        raise ServerStartError(f"--kindle-fetch-command のファイルに、実行の権限がありません: {command_path}")
    if min_interval_seconds < 0:
        raise ServerStartError(f"--kindle-fetch-min-interval-seconds は 0 以上にしてください: {min_interval_seconds}")
    return KindleFetchOptions(command_path=command_path.resolve(), min_interval_seconds=min_interval_seconds)


def parse_options(arguments: list[str]) -> ServerOptions:
    """引数を読む。

    Args:
        arguments: プログラム名を除いた引数。

    Returns:
        起動のしかた。パスは絶対パスにする。

    Raises:
        ServerStartError: 必要な引数がないとき、値が正しくないとき、
            バックアップの置き場所と残す数の片方だけがあるとき、残す数が 1 未満のとき、
            データベースかバックアップの置き場所が、配るファイルの置き場所の中にあるとき、
            取得のスクリプトのファイルがないか、実行の権限がないとき、取得の間隔が 0 未満のとき。
    """
    parsed = _create_argument_parser().parse_args(arguments)

    if not 0 <= parsed.port <= MAX_PORT:
        raise ServerStartError(f"--port は 0 から {MAX_PORT} にしてください: {parsed.port}")

    if (parsed.backup_dir is None) != (parsed.backup_keep is None):
        raise ServerStartError("--backup-dir と --backup-keep は、両方を渡すか、どちらも渡さないでください")
    if parsed.backup_keep is not None and parsed.backup_keep < 1:
        raise ServerStartError(f"--backup-keep は 1 以上にしてください: {parsed.backup_keep}")
    if not parsed.static_root.is_dir():
        raise ServerStartError(f"--static-root のフォルダがありません: {parsed.static_root}")
    kindle_fetch = _to_kindle_fetch_options(parsed.kindle_fetch_command, parsed.kindle_fetch_min_interval_seconds)
    static_root = parsed.static_root.resolve()
    database_path = parsed.database.expanduser().resolve()
    backup_dir = None if parsed.backup_dir is None else parsed.backup_dir.expanduser().resolve()
    _assert_not_served(static_root, database_path, "--database")
    if backup_dir is not None:
        _assert_not_served(static_root, backup_dir, "--backup-dir")
    return ServerOptions(
        port=parsed.port,
        bind=parsed.bind,
        database_path=database_path,
        static_root=static_root,
        backup=None if backup_dir is None else BackupOptions(directory=backup_dir, keep_count=parsed.backup_keep),
        kindle_fetch=kindle_fetch,
        reading_log_dir=parsed.reading_log_dir.expanduser().resolve(),
        allowed_host_names=frozenset(_normalize_host_name(name) for name in parsed.allow_host),
    )


def _assert_not_served(static_root: Path, path: Path, option_name: str) -> None:
    """データベースやその写しが、ファイルとして配られる場所にないことを確かめる。"""
    if path.is_relative_to(static_root):
        raise ServerStartError(
            f"{option_name} が、配るファイルの置き場所（{static_root}）の中にあります。"
            f"中身がそのまま配られてしまうので、外の場所にしてください: {path}"
        )


def _normalize_host_name(name: str) -> str:
    """名前やアドレスを、要求の Host と比べられる形（小文字。IPv6 は角かっこなし）にする。"""
    return name.strip("[]").lower()


def _allowed_host_names(options: ServerOptions) -> frozenset[str]:
    """このサーバーを開くときに使ってよい名前とアドレスを返す。"""
    bind_names = set() if options.bind in WILDCARD_BIND_ADDRESSES else {_normalize_host_name(options.bind)}
    return LOOPBACK_HOST_NAMES | bind_names | options.allowed_host_names


def _back_up(backup: SqliteBackup | None) -> None:
    """バックアップを指定されていれば、データベースが変わっているときに写しを作り、結果を表示する。"""
    if backup is None:
        return
    backup_path = backup.back_up_if_changed(datetime.now())
    if backup_path is not None:
        print(f"💾 データベースをバックアップしました: {backup_path}", flush=True)


def _print_if_terminal_remains(message: str) -> None:
    """終了の知らせを表示する。端末がもうなければ、表示しない。"""
    try:
        print(message, flush=True)
    except OSError:
        # 端末を閉じられて止まるときは、書く先がない。知らせる相手がいないので、表示だけをあきらめて終了を続ける
        return


STOP_SIGNALS = (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)
"""サーバーを止める合図。Ctrl+C、kill、端末を閉じたとき。"""


def _stop_once(_signal_number: int, _frame: FrameType | None) -> None:
    """止める合図を受けたら、以後の合図を無視にしてから、待ち受けを抜けさせる。

    端末を閉じたときなどは、合図が続けて届く。2 つ目の合図で終了時のバックアップが途中で止まらないように、
    1 つ目を受けたその場で無視に切り替える。
    """
    for signal_number in STOP_SIGNALS:
        signal.signal(signal_number, signal.SIG_IGN)
    raise KeyboardInterrupt


def _print_startup_notice(options: ServerOptions, port: int) -> None:
    if _normalize_host_name(options.bind) not in LOOPBACK_HOST_NAMES:
        print(
            f"⚠️ この PC の外からも接続できるアドレス（{options.bind}）で待ち受けます。"
            "接続できる人は誰でも、蔵書とメモを読み、書き換えられます。信頼できるネットワークの中だけで使ってください",
            flush=True,
        )
    print(f"🌐 http://localhost:{port} で起動しました（待ち受け: {options.bind}）。停止は Ctrl+C", flush=True)
    print(f"🗄️ データベース: {options.database_path}", flush=True)


def _get_now() -> datetime:
    """今の日時を、タイムゾーンつきで返す。"""
    return datetime.now(UTC)


def _create_api_services(store: SqliteLibraryStore, options: ServerOptions) -> ApiServices:
    """API が使う処理を作る。"""
    kindle_fetch = options.kindle_fetch
    kindle_fetch_service = KindleFetchService(
        KindleFetchProcess(kindle_fetch.command_path), kindle_fetch.min_interval_seconds, time.monotonic
    )
    return ApiServices(
        store=store,
        kindle_fetch=kindle_fetch_service,
        reading_log=ReadingLogService(FileSystemReadingLogFolder(options.reading_log_dir)),
        get_now=_get_now,
    )


def run_server(options: ServerOptions) -> None:
    """サーバーを起動し、止められるまで要求を受け付ける。起動時と終了時に、データベースが前の写しから変わっていれば、写しを残す。

    Args:
        options: 起動のしかた。

    Raises:
        BookLogServerError: データベースを使えないとき、バックアップを作れないとき、待ち受けを始められないとき。
    """
    if not options.database_path.exists():
        # 置き場所の指定を誤ると、空のデータベースで始まってしまう。気付けるように、新しく作ることを知らせる
        print(
            f"🆕 データベースがないので、新しく作ります: {options.database_path}\n"
            "   前から使っているデータベースがあるはずなら、ここで止めて、BOOK_LOG_DB_PATH の指定を確かめてください",
            flush=True,
        )
    store = SqliteLibraryStore(options.database_path)
    store.prepare()
    backup = (
        None
        if options.backup is None
        else SqliteBackup(options.database_path, options.backup.directory, options.backup.keep_count)
    )
    if backup is None:
        print("ℹ️ バックアップの置き場所が指定されていないため、データベースをバックアップしません", flush=True)
    _back_up(backup)

    handler_class = create_request_handler_class(
        _create_api_services(store, options), options.static_root, _allowed_host_names(options)
    )
    try:
        http_server = ThreadingHTTPServer((options.bind, options.port), handler_class)
    except OSError as error:
        raise ServerStartError(
            f"{options.bind} のポート {options.port} で待ち受けを始められません: {error}"
        ) from error

    port = http_server.server_address[1]
    # 合図を受けるようにした直後に止められても終了時のバックアップまで進むように、受ける用意から先を、同じ try に入れる
    try:
        # kill で止められたときや端末を閉じられたときも、Ctrl+C と同じ道を通って、終了時のバックアップまで進める
        for signal_number in STOP_SIGNALS:
            signal.signal(signal_number, _stop_once)
        _print_startup_notice(options, port)
        http_server.serve_forever()
    except KeyboardInterrupt:
        # 止められたのは、利用者の操作による正常な終わり方である。終了時のバックアップへ進む
        pass
    finally:
        http_server.server_close()
    backup_path = None if backup is None else backup.back_up_if_changed(datetime.now())
    # 端末を閉じられた後は表示が失敗する。表示より先にバックアップを済ませ、表示の失敗でバックアップを失わない
    _print_if_terminal_remains("🛑 サーバーを止めました")
    if backup_path is not None:
        _print_if_terminal_remains(f"💾 データベースをバックアップしました: {backup_path}")


def main(arguments: list[str]) -> int:
    """サーバーを起動する。

    Args:
        arguments: プログラム名を除いた引数。

    Returns:
        終了コード。止められて正常に終わったら 0、起動できなかったか、バックアップを作れなかったら 1。
    """
    try:
        run_server(parse_options(arguments))
    except BookLogServerError as error:
        print(f"❌ {error}", file=sys.stderr, flush=True)
        return EXIT_CODE_FAILURE
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
