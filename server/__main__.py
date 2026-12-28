"""サーバーの入口。引数を読み、部品を作ってつなぎ、起動する。例外は、表示と終了コードに変える。

既定値は持たない。どの値も引数で受け取る（scripts/serve.sh が .env から決めて渡す）。
"""

import argparse
import signal
import sys
from dataclasses import dataclass
from datetime import datetime
from http.server import ThreadingHTTPServer
from pathlib import Path
from types import FrameType

from server.adapters.sqlite_backup import SqliteBackup
from server.adapters.sqlite_library_store import SqliteLibraryStore
from server.domain.errors import BookLogServerError, ServerStartError
from server.web.http_handler import create_request_handler_class

EXIT_CODE_FAILURE = 1


@dataclass(frozen=True)
class ServerOptions:
    """サーバーの起動のしかた。

    Attributes:
        port: 待ち受けるポート。0 なら、空いているポートを OS に選ばせる。
        bind: 待ち受けるアドレス。
        database_path: データベースのファイル。
        static_root: 配るファイルの置き場所。
        backup_dir: バックアップを置くフォルダ。バックアップしないなら None。
        backup_keep: 残すバックアップの数。バックアップしないなら None。
    """

    port: int
    bind: str
    database_path: Path
    static_root: Path
    backup_dir: Path | None
    backup_keep: int | None


class _RaisingArgumentParser(argparse.ArgumentParser):
    """引数の誤りを、プロセスの終了ではなく例外で知らせる。終了は入口だけが行うためである。"""

    def error(self, message: str) -> None:  # type: ignore[override]
        raise ServerStartError(f"引数が正しくありません: {message}")


def parse_options(arguments: list[str]) -> ServerOptions:
    """引数を読む。

    Args:
        arguments: プログラム名を除いた引数。

    Returns:
        起動のしかた。パスは絶対パスにする。

    Raises:
        ServerStartError: 必要な引数がないとき、値が正しくないとき、
            バックアップの置き場所と残す数の片方だけがあるとき、残す数が 1 未満のとき。
    """
    parser = _RaisingArgumentParser(prog="python3 -m server", description="book_logs のローカルサーバー")
    parser.add_argument("--port", type=int, required=True, help="待ち受けるポート")
    parser.add_argument("--bind", required=True, help="待ち受けるアドレス")
    parser.add_argument("--database", type=Path, required=True, help="データベースのファイル")
    parser.add_argument("--static-root", type=Path, required=True, help="配るファイルの置き場所")
    parser.add_argument("--backup-dir", type=Path, help="バックアップを置くフォルダ。--backup-keep と一緒に渡す")
    parser.add_argument("--backup-keep", type=int, help="残すバックアップの数")
    parsed = parser.parse_args(arguments)

    if (parsed.backup_dir is None) != (parsed.backup_keep is None):
        raise ServerStartError("--backup-dir と --backup-keep は、両方を渡すか、どちらも渡さないでください")
    if parsed.backup_keep is not None and parsed.backup_keep < 1:
        raise ServerStartError(f"--backup-keep は 1 以上にしてください: {parsed.backup_keep}")
    if not parsed.static_root.is_dir():
        raise ServerStartError(f"--static-root のフォルダがありません: {parsed.static_root}")
    return ServerOptions(
        port=parsed.port,
        bind=parsed.bind,
        database_path=parsed.database.expanduser().resolve(),
        static_root=parsed.static_root.resolve(),
        backup_dir=None if parsed.backup_dir is None else parsed.backup_dir.expanduser().resolve(),
        backup_keep=parsed.backup_keep,
    )


def _back_up(backup: SqliteBackup | None) -> None:
    """バックアップを指定されていれば、データベースが変わっているときに写しを作り、結果を表示する。"""
    if backup is None:
        return
    backup_path = backup.back_up_if_changed(datetime.now())
    if backup_path is not None:
        print(f"💾 データベースをバックアップしました: {backup_path}", flush=True)


def _raise_keyboard_interrupt(_signal_number: int, _frame: FrameType | None) -> None:
    raise KeyboardInterrupt


def run_server(options: ServerOptions) -> None:
    """サーバーを起動し、止められるまで要求を受け付ける。起動時と終了時に、バックアップを作る。

    Args:
        options: 起動のしかた。

    Raises:
        BookLogServerError: データベースを使えないとき、バックアップを作れないとき、待ち受けを始められないとき。
    """
    store = SqliteLibraryStore(options.database_path)
    store.prepare()
    backup = (
        None
        if options.backup_dir is None or options.backup_keep is None
        else SqliteBackup(options.database_path, options.backup_dir, options.backup_keep)
    )
    if backup is None:
        print("ℹ️ バックアップの置き場所が指定されていないため、データベースをバックアップしません", flush=True)
    _back_up(backup)

    handler_class = create_request_handler_class(store, options.static_root)
    try:
        http_server = ThreadingHTTPServer((options.bind, options.port), handler_class)
    except OSError as error:
        raise ServerStartError(
            f"{options.bind} のポート {options.port} で待ち受けを始められません: {error}"
        ) from error

    # 端末を閉じたときや kill で止められたときも、Ctrl+C と同じ道を通って、終了時のバックアップまで進める
    signal.signal(signal.SIGTERM, _raise_keyboard_interrupt)
    port = http_server.server_address[1]
    print(f"🌐 http://localhost:{port} で起動しました（待ち受け: {options.bind}）。停止は Ctrl+C", flush=True)
    print(f"🗄️ データベース: {options.database_path}", flush=True)
    try:
        http_server.serve_forever()
    except KeyboardInterrupt:
        print("\n🛑 サーバーを止めます", flush=True)
    finally:
        http_server.server_close()
    _back_up(backup)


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
