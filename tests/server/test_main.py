"""入口のテスト。引数の読み取りと、プロセスを起動して止めたときの終了コード・バックアップを確かめる。"""

import http.client
import json
import os
import queue
import re
import shutil
import signal
import subprocess
import sys
import threading
import urllib.error
import urllib.request
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from datetime import datetime
from http import HTTPStatus
from pathlib import Path
from typing import Any

import pytest

from server.__main__ import EXIT_CODE_FAILURE, BackupOptions, KindleFetchOptions, main, parse_options
from server.adapters.sqlite_backup import BACKUP_FILE_PATTERN, TEMPORARY_SUFFIX
from server.adapters.sqlite_library_store import SqliteLibraryStore
from server.domain.errors import ServerStartError
from server.domain.stored_data import SnapshotImport, StoredSnapshot

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
"""`python3 -m server` を起動するフォルダ。server パッケージの 1 つ上。"""

LOOPBACK_HOST = "127.0.0.1"
ALL_ADDRESSES_BIND = "0.0.0.0"
"""この PC のどのアドレスでも待ち受ける指定。ほかの端末からも接続できる。"""
PORT_CHOSEN_BY_OS = "0"
BACKUP_KEEP = "3"
EXIT_CODE_SUCCESS = 0
MAX_PORT = 65535
EXTRA_HOST_NAME = "my-pc.example"
"""ほかの端末から開くときに使う名前の例。--allow-host で渡したときだけ通る。"""
STARTUP_TIMEOUT_SECONDS = 30
EXIT_TIMEOUT_SECONDS = 30
REQUEST_TIMEOUT_SECONDS = 10
STARTED_URL_PATTERN = re.compile(r"http://localhost:(\d+)")
"""起動したときに標準出力へ出る、開く先のアドレス。"""
FAKE_KINDLE_FETCH_COMMAND = Path(__file__).resolve().parents[1] / "fixtures" / "fake-kindle-fetch.sh"
"""Kindle の本の一覧を取得するスクリプトの代わり。Amazon には問い合わせない。"""
FAKE_KINDLE_FETCH_DIR_VARIABLE = "FAKE_KINDLE_FETCH_DIR"
"""代わりのスクリプトが、呼ばれた記録と終了コードのファイルを置くフォルダを読む環境変数。"""
KINDLE_FETCH_MIN_INTERVAL_SECONDS = "60"
READING_LOG_DIR_NAME = "reading-log"
"""テストが渡す、控えのフォルダの名前。データベースのファイルと同じフォルダの中に置く。"""
NEW_DATABASE_NOTICE = "新しく作ります"
"""データベースのファイルがない状態で起動したときに、標準出力へ出る知らせの一部。"""
REACHABLE_FROM_OUTSIDE_WARNING = "この PC の外からも接続できる"
"""ほかの端末からも接続できるアドレスで待ち受けるときに、標準出力へ出る警告の一部。"""


@dataclass
class ServerProcess:
    """起動したサーバーのプロセスと、その標準出力の行。"""

    process: subprocess.Popen[str]
    output_lines: "queue.Queue[str | None]"
    """標準出力の行。出力が閉じたら、最後に None が入る。"""

    def wait_for_started_output(self) -> str:
        """起動の知らせの行が出るまで待ち、そこまでの標準出力を返す。出ないまま終わるか、期限が来たら失敗にする。"""
        lines: list[str] = []
        while True:
            try:
                line = self.output_lines.get(timeout=STARTUP_TIMEOUT_SECONDS)
            except queue.Empty:
                pytest.fail(f"{STARTUP_TIMEOUT_SECONDS} 秒待っても、サーバーが起動の知らせを出しませんでした")
            if line is None:
                pytest.fail("サーバーが、起動の知らせを出さずに終わりました")
            lines.append(line)
            if STARTED_URL_PATTERN.search(line) is not None:
                return "".join(lines)

    def wait_for_started_port(self) -> int:
        """起動の知らせの行が出るまで待ち、待ち受けているポートを返す。出ないまま終わるか、期限が来たら失敗にする。"""
        matched = STARTED_URL_PATTERN.search(self.wait_for_started_output())
        assert matched is not None
        return int(matched.group(1))

    def read_remaining_output(self) -> str:
        """プロセスが終わった後に呼び、まだ読んでいない標準出力をすべて返す。"""
        lines: list[str] = []
        while True:
            line = self.output_lines.get(timeout=EXIT_TIMEOUT_SECONDS)
            if line is None:
                return "".join(lines)
            lines.append(line)

    def stop_with_signal(self, signal_number: signal.Signals) -> int:
        """シグナルを送り、終わるのを待って、終了コードを返す。"""
        return self.stop_with_signals((signal_number,))

    def stop_with_signals(self, signal_numbers: tuple[signal.Signals, ...]) -> int:
        """シグナルを、間を置かずに続けて送り、終わるのを待って、終了コードを返す。"""
        for signal_number in signal_numbers:
            self.process.send_signal(signal_number)
        return self.process.wait(timeout=EXIT_TIMEOUT_SECONDS)

    def stop_with_sigterm(self) -> int:
        """SIGTERM を送り、終わるのを待って、終了コードを返す。"""
        return self.stop_with_signal(signal.SIGTERM)


def _forward_lines(process: subprocess.Popen[str], output_lines: "queue.Queue[str | None]") -> None:
    """プロセスの標準出力を 1 行ずつ渡す。読む側が、期限つきで行を待てるようにするためである。"""
    assert process.stdout is not None
    for line in process.stdout:
        output_lines.put(line)
    output_lines.put(None)


@pytest.fixture
def static_root(tmp_path: Path) -> Path:
    root = tmp_path / "static"
    root.mkdir()
    (root / "index.html").write_text("<!doctype html>", encoding="utf-8")
    return root


@pytest.fixture
def backup_dir(tmp_path: Path) -> Path:
    """バックアップの置き場所。フォルダはまだない。"""
    return tmp_path / "data" / "db-backups"


@pytest.fixture
def launch_server(tmp_path: Path) -> Iterator[Callable[[list[str]], ServerProcess]]:
    """引数を渡すと `python3 -m server` を起動する関数。テストの後で、残っているプロセスを必ず止める。"""
    launched: list[tuple[ServerProcess, threading.Thread]] = []

    def launch(arguments: list[str]) -> ServerProcess:
        # 要求の記録やスタックトレースでパイプが詰まらないように、標準エラーはファイルへ流す
        with (tmp_path / f"server-stderr-{len(launched)}.log").open("w", encoding="utf-8") as stderr_file:
            process = subprocess.Popen(
                [sys.executable, "-m", "server", *arguments],
                cwd=REPOSITORY_ROOT,
                stdout=subprocess.PIPE,
                stderr=stderr_file,
                encoding="utf-8",
                env={**os.environ, "PYTHONIOENCODING": "utf-8"},
            )
        output_lines: queue.Queue[str | None] = queue.Queue()
        reader = threading.Thread(target=_forward_lines, args=(process, output_lines), daemon=True)
        reader.start()
        server_process = ServerProcess(process=process, output_lines=output_lines)
        launched.append((server_process, reader))
        return server_process

    yield launch

    for server_process, reader in launched:
        if server_process.process.poll() is None:
            server_process.process.kill()
        server_process.process.wait(timeout=EXIT_TIMEOUT_SECONDS)
        reader.join(timeout=EXIT_TIMEOUT_SECONDS)
        assert server_process.process.stdout is not None
        server_process.process.stdout.close()


def _server_arguments(
    database_path: Path, static_root: Path, backup_dir: Path | None, bind: str = LOOPBACK_HOST
) -> list[str]:
    arguments = [
        "--port",
        PORT_CHOSEN_BY_OS,
        "--bind",
        bind,
        "--database",
        str(database_path),
        "--static-root",
        str(static_root),
        "--kindle-fetch-command",
        str(FAKE_KINDLE_FETCH_COMMAND),
        "--kindle-fetch-min-interval-seconds",
        KINDLE_FETCH_MIN_INTERVAL_SECONDS,
        "--reading-log-dir",
        str(database_path.parent / READING_LOG_DIR_NAME),
    ]
    if backup_dir is not None:
        arguments += ["--backup-dir", str(backup_dir), "--backup-keep", BACKUP_KEEP]
    return arguments


def _request(port: int, method: str, path: str, body: Any = None) -> tuple[int, bytes]:
    """起動したサーバーに要求を送り、状態コードと本文を返す。"""
    request = urllib.request.Request(
        f"http://{LOOPBACK_HOST}:{port}{path}",
        data=None if body is None else json.dumps(body).encode("utf-8"),
        method=method,
        headers={} if body is None else {"Content-Type": "application/json"},
    )
    # 環境変数のプロキシを通すと、テスト用のサーバーに届かないことがある
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(request, timeout=REQUEST_TIMEOUT_SECONDS) as response:
        return response.status, response.read()


def _request_status_with_host(port: int, host: str) -> int:
    """Host ヘッダーを host にした API の読み込みを送り、状態コードを返す。"""
    connection = http.client.HTTPConnection(LOOPBACK_HOST, port, timeout=REQUEST_TIMEOUT_SECONDS)
    try:
        connection.putrequest("GET", "/api/library", skip_host=True)
        connection.putheader("Host", host)
        connection.endheaders()
        response = connection.getresponse()
        response.read()
        return response.status
    finally:
        connection.close()


def _load_snapshot(database_file: Path) -> StoredSnapshot:
    """データベース（またはその写し）のファイルから、蔵書とユーザーデータを読む。取り込み前なら失敗にする。"""
    loaded = SqliteLibraryStore(database_file).load_or_none()
    assert loaded is not None
    return loaded.snapshot


def _backup_files(backup_dir: Path) -> list[Path]:
    return sorted(path for path in backup_dir.iterdir() if BACKUP_FILE_PATTERN.match(path.name))


def _replace_folder_with_file(folder: Path) -> None:
    """フォルダを消し、同じ場所に普通のファイルを置く。そこには、もう写しを書けなくなる。"""
    shutil.rmtree(folder)
    folder.write_text("フォルダではない", encoding="utf-8")


class TestParseOptions:
    """引数の読み取り。"""

    def test_reads_all_options(self, tmp_path: Path, static_root: Path, backup_dir: Path) -> None:
        """すべての引数を読み、バックアップの指定も持つ。"""
        database_path = tmp_path / "book_log.sqlite3"

        options = parse_options(_server_arguments(database_path, static_root, backup_dir))

        assert options.port == int(PORT_CHOSEN_BY_OS)
        assert options.bind == LOOPBACK_HOST
        assert options.database_path == database_path.resolve()
        assert options.static_root == static_root.resolve()
        assert options.backup == BackupOptions(directory=backup_dir.resolve(), keep_count=int(BACKUP_KEEP))
        assert options.kindle_fetch == KindleFetchOptions(
            command_path=FAKE_KINDLE_FETCH_COMMAND, min_interval_seconds=int(KINDLE_FETCH_MIN_INTERVAL_SECONDS)
        )
        assert options.reading_log_dir == (tmp_path / READING_LOG_DIR_NAME).resolve()

    def test_backup_options_can_be_omitted_together(self, tmp_path: Path, static_root: Path) -> None:
        """バックアップの置き場所と残す数は、両方とも省ける（バックアップしない）。"""
        options = parse_options(_server_arguments(tmp_path / "book_log.sqlite3", static_root, None))

        assert options.backup is None

    def test_relative_paths_become_absolute(
        self, tmp_path: Path, static_root: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """相対パスは、今のフォルダを起点にした絶対パスにする。"""
        monkeypatch.chdir(tmp_path)
        (tmp_path / "fetch.sh").write_text("#!/bin/sh\n", encoding="utf-8")
        (tmp_path / "fetch.sh").chmod(0o755)
        arguments = ["--port", PORT_CHOSEN_BY_OS, "--bind", LOOPBACK_HOST, "--database", "db.sqlite3"]
        arguments += ["--static-root", "static", "--kindle-fetch-command", "fetch.sh"]
        arguments += ["--kindle-fetch-min-interval-seconds", KINDLE_FETCH_MIN_INTERVAL_SECONDS]
        arguments += ["--reading-log-dir", "data/reading-log"]

        options = parse_options(arguments)

        assert options.database_path == (tmp_path / "db.sqlite3").resolve()
        assert options.static_root == static_root.resolve()
        assert options.kindle_fetch.command_path == (tmp_path / "fetch.sh").resolve()
        assert options.reading_log_dir == (tmp_path / "data" / "reading-log").resolve()

    @pytest.mark.parametrize(
        "missing_option",
        [
            "--port",
            "--bind",
            "--database",
            "--static-root",
            "--kindle-fetch-command",
            "--kindle-fetch-min-interval-seconds",
            "--reading-log-dir",
        ],
        ids=[
            "port",
            "bind",
            "database",
            "static_root",
            "kindle_fetch_command",
            "kindle_fetch_min_interval_seconds",
            "reading_log_dir",
        ],
    )
    def test_missing_required_option_is_rejected(
        self, tmp_path: Path, static_root: Path, missing_option: str
    ) -> None:
        """必要な引数が 1 つでも足りなければ、プロセスを終わらせずに ServerStartError で知らせる。"""
        arguments = _server_arguments(tmp_path / "book_log.sqlite3", static_root, None)
        option_index = arguments.index(missing_option)
        del arguments[option_index : option_index + 2]

        with pytest.raises(ServerStartError):
            parse_options(arguments)

    def test_no_arguments_is_rejected(self) -> None:
        """引数が 1 つもなければ断る。"""
        with pytest.raises(ServerStartError):
            parse_options([])

    @pytest.mark.parametrize(
        "backup_arguments",
        [["--backup-dir", "backups"], ["--backup-keep", BACKUP_KEEP]],
        ids=["backup_dir_only", "backup_keep_only"],
    )
    def test_only_one_backup_option_is_rejected(
        self, tmp_path: Path, static_root: Path, backup_arguments: list[str]
    ) -> None:
        """バックアップの置き場所と残す数の、片方だけを渡すと断る。"""
        arguments = _server_arguments(tmp_path / "book_log.sqlite3", static_root, None) + backup_arguments

        with pytest.raises(ServerStartError):
            parse_options(arguments)

    @pytest.mark.parametrize("backup_keep", ["0", "-1"], ids=["zero", "negative"])
    def test_backup_keep_below_one_is_rejected(
        self, tmp_path: Path, static_root: Path, backup_dir: Path, backup_keep: str
    ) -> None:
        """残す数が 1 未満なら断る。"""
        arguments = _server_arguments(tmp_path / "book_log.sqlite3", static_root, None)
        arguments += ["--backup-dir", str(backup_dir), "--backup-keep", backup_keep]

        with pytest.raises(ServerStartError):
            parse_options(arguments)

    def test_missing_static_root_folder_is_rejected(self, tmp_path: Path) -> None:
        """配るファイルの置き場所のフォルダがなければ断る。"""
        arguments = _server_arguments(tmp_path / "book_log.sqlite3", tmp_path / "missing-static", None)

        with pytest.raises(ServerStartError):
            parse_options(arguments)

    @pytest.mark.parametrize(
        ("option", "value"),
        [("--port", "http"), ("--backup-keep", "many"), ("--kindle-fetch-min-interval-seconds", "soon")],
        ids=["port", "backup_keep", "kindle_fetch_min_interval_seconds"],
    )
    def test_non_integer_value_is_rejected(
        self, tmp_path: Path, static_root: Path, backup_dir: Path, option: str, value: str
    ) -> None:
        """整数で渡す引数に、整数でない値を渡すと断る。"""
        arguments = _server_arguments(tmp_path / "book_log.sqlite3", static_root, backup_dir)
        arguments[arguments.index(option) + 1] = value

        with pytest.raises(ServerStartError):
            parse_options(arguments)


    def test_missing_kindle_fetch_command_file_is_rejected(self, tmp_path: Path, static_root: Path) -> None:
        """Kindle の本の一覧を取得するスクリプトのファイルがなければ断る。"""
        arguments = _server_arguments(tmp_path / "book_log.sqlite3", static_root, None)
        arguments[arguments.index("--kindle-fetch-command") + 1] = str(tmp_path / "missing-fetch.sh")

        with pytest.raises(ServerStartError):
            parse_options(arguments)

    def test_kindle_fetch_command_file_without_execute_permission_is_rejected(
        self, tmp_path: Path, static_root: Path
    ) -> None:
        """Kindle の本の一覧を取得するスクリプトに実行の権限がなければ、起動の時点で断る。"""
        command_path = tmp_path / "not-executable.sh"
        command_path.write_text("#!/bin/sh\n", encoding="utf-8")
        command_path.chmod(0o644)
        arguments = _server_arguments(tmp_path / "book_log.sqlite3", static_root, None)
        arguments[arguments.index("--kindle-fetch-command") + 1] = str(command_path)

        with pytest.raises(ServerStartError, match="実行の権限"):
            parse_options(arguments)

    def test_negative_kindle_fetch_interval_is_rejected(self, tmp_path: Path, static_root: Path) -> None:
        """取得と取得の間隔が 0 未満なら断る。"""
        arguments = _server_arguments(tmp_path / "book_log.sqlite3", static_root, None)
        arguments[arguments.index("--kindle-fetch-min-interval-seconds") + 1] = "-1"

        with pytest.raises(ServerStartError):
            parse_options(arguments)

    def test_zero_kindle_fetch_interval_is_accepted(self, tmp_path: Path, static_root: Path) -> None:
        """取得と取得の間隔は 0 にできる（間隔を空けない）。"""
        arguments = _server_arguments(tmp_path / "book_log.sqlite3", static_root, None)
        arguments[arguments.index("--kindle-fetch-min-interval-seconds") + 1] = "0"

        assert parse_options(arguments).kindle_fetch.min_interval_seconds == 0

    def test_allow_host_can_be_omitted(self, tmp_path: Path, static_root: Path) -> None:
        """--allow-host を渡さなければ、足す名前は空になる。"""
        options = parse_options(_server_arguments(tmp_path / "book_log.sqlite3", static_root, None))

        assert options.allowed_host_names == frozenset()

    def test_repeated_allow_host_values_are_all_read(self, tmp_path: Path, static_root: Path) -> None:
        """--allow-host を何度か渡すと、すべての名前を持つ。"""
        arguments = _server_arguments(tmp_path / "book_log.sqlite3", static_root, None)
        arguments += ["--allow-host", EXTRA_HOST_NAME, "--allow-host", "192.168.0.10"]

        options = parse_options(arguments)

        assert options.allowed_host_names == frozenset({EXTRA_HOST_NAME, "192.168.0.10"})

    @pytest.mark.parametrize(
        ("allow_host", "expected_name"),
        [("My-PC.Example", "my-pc.example"), ("[fe80::1]", "fe80::1"), ("[FE80::A]", "fe80::a"), ("::1", "::1")],
        ids=["upper_case_name", "bracketed_ipv6", "bracketed_upper_case_ipv6", "bare_ipv6"],
    )
    def test_allow_host_is_normalized_for_host_comparison(
        self, tmp_path: Path, static_root: Path, allow_host: str, expected_name: str
    ) -> None:
        """--allow-host の値は、要求の Host と比べられる形（小文字。IPv6 は角かっこなし）にして持つ。"""
        arguments = _server_arguments(tmp_path / "book_log.sqlite3", static_root, None)
        arguments += ["--allow-host", allow_host]

        options = parse_options(arguments)

        assert options.allowed_host_names == frozenset({expected_name})

    @pytest.mark.parametrize("port", ["-1", str(MAX_PORT + 1)], ids=["negative", "above_max"])
    def test_port_out_of_range_is_rejected(self, tmp_path: Path, static_root: Path, port: str) -> None:
        """ポートが 0〜65535 の外なら断る。"""
        arguments = _server_arguments(tmp_path / "book_log.sqlite3", static_root, None)
        arguments[arguments.index("--port") + 1] = port

        with pytest.raises(ServerStartError):
            parse_options(arguments)

    @pytest.mark.parametrize("port", [0, MAX_PORT], ids=["min", "max"])
    def test_port_at_range_boundary_is_accepted(self, tmp_path: Path, static_root: Path, port: int) -> None:
        """ポートは、範囲の端の 0 と 65535 も受け付ける。"""
        arguments = _server_arguments(tmp_path / "book_log.sqlite3", static_root, None)
        arguments[arguments.index("--port") + 1] = str(port)

        options = parse_options(arguments)

        assert options.port == port

    @pytest.mark.parametrize(
        "database_location",
        ["book_log.sqlite3", "data/book_log.sqlite3", "js/../data/book_log.sqlite3"],
        ids=["directly_inside", "in_subfolder", "with_parent_reference"],
    )
    def test_database_inside_static_root_is_rejected(
        self, static_root: Path, backup_dir: Path, database_location: str
    ) -> None:
        """データベースが配るファイルの置き場所の中にあると、中身が配られてしまうので断る。"""
        arguments = _server_arguments(static_root / database_location, static_root, backup_dir)

        with pytest.raises(ServerStartError):
            parse_options(arguments)

    @pytest.mark.parametrize(
        "backup_location",
        [".", "db-backups", "data/db-backups"],
        ids=["static_root_itself", "directly_inside", "in_subfolder"],
    )
    def test_backup_dir_inside_static_root_is_rejected(
        self, tmp_path: Path, static_root: Path, backup_location: str
    ) -> None:
        """バックアップの置き場所が配るファイルの置き場所の中にあると、写しが配られてしまうので断る。"""
        arguments = _server_arguments(tmp_path / "book_log.sqlite3", static_root, static_root / backup_location)

        with pytest.raises(ServerStartError):
            parse_options(arguments)

    def test_relative_database_path_inside_static_root_is_rejected(
        self, tmp_path: Path, static_root: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """相対パスで渡しても、配るファイルの置き場所の中なら断る。"""
        monkeypatch.chdir(static_root)
        arguments = _server_arguments(Path("book_log.sqlite3"), static_root, None)

        with pytest.raises(ServerStartError):
            parse_options(arguments)

    def test_paths_beside_static_root_with_same_name_prefix_are_accepted(
        self, tmp_path: Path, static_root: Path
    ) -> None:
        """配るファイルの置き場所と名前の頭が同じだけの、外のフォルダは受け付ける。"""
        database_path = tmp_path / f"{static_root.name}-data" / "book_log.sqlite3"
        backup_dir = tmp_path / f"{static_root.name}-backups"

        options = parse_options(_server_arguments(database_path, static_root, backup_dir))

        assert options.database_path == database_path.resolve()
        assert options.backup is not None
        assert options.backup.directory == backup_dir.resolve()


def test_main_returns_failure_code_for_invalid_arguments() -> None:
    """引数が正しくないとき、main は例外を外へ出さず、失敗の終了コードを返す。"""
    assert main([]) == EXIT_CODE_FAILURE


class TestServerProcess:
    """`python3 -m server` を起動して止める。"""

    def test_serves_static_files_and_api_in_one_process(
        self, launch_server: Callable[[list[str]], ServerProcess], database_path: Path, static_root: Path
    ) -> None:
        """1 つのプロセスが、ファイルの配信と API の両方に答える（R-サーバー-1）。"""
        server = launch_server(_server_arguments(database_path, static_root, None))
        port = server.wait_for_started_port()

        static_status, static_body = _request(port, "GET", "/index.html")
        api_status, api_body = _request(port, "GET", "/api/library")

        assert (static_status, static_body) == (HTTPStatus.OK, b"<!doctype html>")
        assert (api_status, json.loads(api_body)) == (HTTPStatus.OK, {"initialized": False})

    def test_kindle_fetch_request_runs_the_fetch_command_once(
        self,
        launch_server: Callable[[list[str]], ServerProcess],
        database_path: Path,
        static_root: Path,
        tmp_path: Path,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        """取得の求めを受けると、引数で渡したスクリプトを、取得の引数で 1 度起動し、その結果を返す。続く求めは、間隔が空くまで断る（R-即時-1、R-即時-4）。"""
        fake_command_dir = tmp_path / "fake-kindle-fetch"
        fake_command_dir.mkdir()
        (fake_command_dir / "exit-code").write_text("0", encoding="utf-8")
        monkeypatch.setenv(FAKE_KINDLE_FETCH_DIR_VARIABLE, str(fake_command_dir))
        server = launch_server(_server_arguments(database_path, static_root, None))
        port = server.wait_for_started_port()

        status, body = _request(port, "POST", "/api/kindle-fetch", {})
        with pytest.raises(urllib.error.HTTPError) as second_request:
            _request(port, "POST", "/api/kindle-fetch", {})

        result = json.loads(body)
        assert (status, result["succeeded"]) == (HTTPStatus.OK, True)
        assert datetime.fromisoformat(result["startedAt"]).utcoffset() is not None
        assert second_request.value.code == HTTPStatus.TOO_MANY_REQUESTS
        assert (fake_command_dir / "calls").read_text(encoding="utf-8").splitlines() == ["fetch --sign-in-if-needed"]

    def test_reading_fetch_request_runs_the_fetch_command_for_reading(
        self,
        launch_server: Callable[[list[str]], ServerProcess],
        database_path: Path,
        static_root: Path,
        tmp_path: Path,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        """読書の記録の取得の求めを受けると、同じスクリプトを、読書の記録の取得の引数で 1 度起動する。続く本の一覧の取得は、間隔が空くまで断る（R-即時-1、R-即時-3）。"""
        fake_command_dir = tmp_path / "fake-kindle-fetch"
        fake_command_dir.mkdir()
        (fake_command_dir / "exit-code").write_text("0", encoding="utf-8")
        monkeypatch.setenv(FAKE_KINDLE_FETCH_DIR_VARIABLE, str(fake_command_dir))
        server = launch_server(_server_arguments(database_path, static_root, None))
        port = server.wait_for_started_port()

        status, body = _request(port, "POST", "/api/reading-fetch", {})
        with pytest.raises(urllib.error.HTTPError) as library_fetch_request:
            _request(port, "POST", "/api/kindle-fetch", {})

        assert (status, json.loads(body)["succeeded"]) == (HTTPStatus.OK, True)
        assert library_fetch_request.value.code == HTTPStatus.TOO_MANY_REQUESTS
        assert (fake_command_dir / "calls").read_text(encoding="utf-8").splitlines() == [
            "fetch-reading --sign-in-if-needed"
        ]

    def test_reading_log_request_reads_the_folder_passed_by_argument(
        self, launch_server: Callable[[list[str]], ServerProcess], database_path: Path, static_root: Path
    ) -> None:
        """控えの求めには、引数で渡したフォルダの中身を返す。フォルダがまだなければ 404 を返す（R-控え-6）。"""
        reading_log_dir = database_path.parent / READING_LOG_DIR_NAME
        server = launch_server(_server_arguments(database_path, static_root, None))
        port = server.wait_for_started_port()

        with pytest.raises(urllib.error.HTTPError) as request_before_first_fetch:
            _request(port, "GET", "/api/reading-log")
        reading_log_dir.mkdir()
        (reading_log_dir / "20261230T153002Z-3f9a1c2e.snapshot.json").write_text("{}", encoding="utf-8")
        status, body = _request(port, "GET", "/api/reading-log")

        assert request_before_first_fetch.value.code == HTTPStatus.NOT_FOUND
        assert (status, json.loads(body)) == (
            HTTPStatus.OK,
            {"files": [{"name": "20261230T153002Z-3f9a1c2e.snapshot.json", "text": "{}"}], "otherNames": []},
        )

    def test_sigterm_exits_with_success_and_leaves_backup(
        self,
        launch_server: Callable[[list[str]], ServerProcess],
        database_path: Path,
        static_root: Path,
        backup_dir: Path,
        import_body: dict[str, Any],
    ) -> None:
        """起動中に取り込み、SIGTERM で止めると、終了コード 0 で、写しが 1 つ残る（R-バックアップ-1）。"""
        server = launch_server(_server_arguments(database_path, static_root, backup_dir))
        port = server.wait_for_started_port()
        _request(port, "POST", "/api/import", import_body)

        exit_code = server.stop_with_sigterm()

        assert exit_code == EXIT_CODE_SUCCESS
        assert len(_backup_files(backup_dir)) == 1

    def test_sighup_exits_with_success_and_leaves_backup(
        self,
        launch_server: Callable[[list[str]], ServerProcess],
        database_path: Path,
        static_root: Path,
        backup_dir: Path,
        import_body: dict[str, Any],
    ) -> None:
        """端末を閉じられたとき（SIGHUP）も、SIGTERM と同じく、終了コード 0 で、写しが 1 つ残る。"""
        server = launch_server(_server_arguments(database_path, static_root, backup_dir))
        port = server.wait_for_started_port()
        _request(port, "POST", "/api/import", import_body)

        exit_code = server.stop_with_signal(signal.SIGHUP)

        assert exit_code == EXIT_CODE_SUCCESS
        assert len(_backup_files(backup_dir)) == 1

    def test_sigint_exits_with_success_and_leaves_backup(
        self,
        launch_server: Callable[[list[str]], ServerProcess],
        database_path: Path,
        static_root: Path,
        backup_dir: Path,
        import_body: dict[str, Any],
        sample_import: SnapshotImport,
    ) -> None:
        """Ctrl+C（SIGINT）で止めたときも、終了コード 0 で、起動中に取り込んだ中身の写しが 1 つ残る。"""
        server = launch_server(_server_arguments(database_path, static_root, backup_dir))
        port = server.wait_for_started_port()
        _request(port, "POST", "/api/import", import_body)

        exit_code = server.stop_with_signal(signal.SIGINT)

        assert exit_code == EXIT_CODE_SUCCESS
        (backup_file,) = _backup_files(backup_dir)
        assert _load_snapshot(backup_file) == sample_import.snapshot

    @pytest.mark.parametrize(
        "signal_numbers",
        [
            (signal.SIGHUP, signal.SIGHUP),
            (signal.SIGTERM, signal.SIGINT),
            (signal.SIGINT, signal.SIGINT),
            (signal.SIGTERM, signal.SIGTERM),
            (signal.SIGINT, signal.SIGTERM),
            (signal.SIGHUP, signal.SIGTERM),
        ],
        ids=[
            "sighup_twice",
            "sigterm_then_sigint",
            "sigint_twice",
            "sigterm_twice",
            "sigint_then_sigterm",
            "sighup_then_sigterm",
        ],
    )
    def test_second_stop_signal_does_not_interrupt_backup_at_exit(
        self,
        launch_server: Callable[[list[str]], ServerProcess],
        database_path: Path,
        static_root: Path,
        backup_dir: Path,
        import_body: dict[str, Any],
        sample_import: SnapshotImport,
        signal_numbers: tuple[signal.Signals, ...],
    ) -> None:
        """止める合図を続けて 2 回受けても、終了コード 0 で、読める写しが 1 つ残り、書きかけのファイルは残らない。"""
        server = launch_server(_server_arguments(database_path, static_root, backup_dir))
        port = server.wait_for_started_port()
        _request(port, "POST", "/api/import", import_body)

        exit_code = server.stop_with_signals(signal_numbers)

        assert exit_code == EXIT_CODE_SUCCESS
        (backup_file,) = _backup_files(backup_dir)
        assert _load_snapshot(backup_file) == sample_import.snapshot
        assert [path.name for path in backup_dir.iterdir() if path.name.endswith(TEMPORARY_SUFFIX)] == []

    def test_backup_left_at_sighup_contains_imported_data(
        self,
        launch_server: Callable[[list[str]], ServerProcess],
        database_path: Path,
        static_root: Path,
        backup_dir: Path,
        import_body: dict[str, Any],
        sample_import: SnapshotImport,
    ) -> None:
        """SIGHUP で止めたときに残る写しは、起動中に取り込んだ中身を持つ。"""
        server = launch_server(_server_arguments(database_path, static_root, backup_dir))
        port = server.wait_for_started_port()
        _request(port, "POST", "/api/import", import_body)

        server.stop_with_signal(signal.SIGHUP)

        (backup_file,) = _backup_files(backup_dir)
        assert _load_snapshot(backup_file) == sample_import.snapshot

    def test_backup_left_at_exit_contains_imported_data(
        self,
        launch_server: Callable[[list[str]], ServerProcess],
        database_path: Path,
        static_root: Path,
        backup_dir: Path,
        import_body: dict[str, Any],
        sample_import: SnapshotImport,
    ) -> None:
        """終了時に残る写しは、起動中に取り込んだ中身を持つ。"""
        server = launch_server(_server_arguments(database_path, static_root, backup_dir))
        port = server.wait_for_started_port()
        _request(port, "POST", "/api/import", import_body)

        server.stop_with_sigterm()

        (backup_file,) = _backup_files(backup_dir)
        assert _load_snapshot(backup_file) == sample_import.snapshot

    def test_sigterm_without_import_leaves_no_backup(
        self,
        launch_server: Callable[[list[str]], ServerProcess],
        database_path: Path,
        static_root: Path,
        backup_dir: Path,
    ) -> None:
        """何も取り込まずに止めると、終了コード 0 で、写しは作られない。"""
        server = launch_server(_server_arguments(database_path, static_root, backup_dir))
        server.wait_for_started_port()

        exit_code = server.stop_with_sigterm()

        assert exit_code == EXIT_CODE_SUCCESS
        assert _backup_files(backup_dir) == []

    def test_startup_backs_up_initialized_database(
        self,
        launch_server: Callable[[list[str]], ServerProcess],
        initialized_store: SqliteLibraryStore,
        database_path: Path,
        static_root: Path,
        backup_dir: Path,
    ) -> None:
        """取り込み済みのデータベースで起動すると、待ち受けを始める前に写しができている（R-バックアップ-1）。"""
        server = launch_server(_server_arguments(database_path, static_root, backup_dir))

        server.wait_for_started_port()

        assert len(_backup_files(backup_dir)) == 1

    def test_unchanged_database_adds_no_backup_at_exit(
        self,
        launch_server: Callable[[list[str]], ServerProcess],
        initialized_store: SqliteLibraryStore,
        database_path: Path,
        static_root: Path,
        backup_dir: Path,
    ) -> None:
        """起動時に写した後、何も変えずに止めると、写しは増えない（R-バックアップ-1）。"""
        server = launch_server(_server_arguments(database_path, static_root, backup_dir))
        server.wait_for_started_port()

        exit_code = server.stop_with_sigterm()

        assert exit_code == EXIT_CODE_SUCCESS
        assert len(_backup_files(backup_dir)) == 1

    def test_unusable_backup_dir_prevents_startup(
        self,
        launch_server: Callable[[list[str]], ServerProcess],
        tmp_path: Path,
        database_path: Path,
        static_root: Path,
    ) -> None:
        """バックアップの置き場所を作れないと、待ち受けを始めずに、終了コード 1 で終わる（R-バックアップ-4）。"""
        blocking_file = tmp_path / "blocking-file"
        blocking_file.write_text("フォルダではない", encoding="utf-8")

        server = launch_server(_server_arguments(database_path, static_root, blocking_file / "db-backups"))
        exit_code = server.process.wait(timeout=EXIT_TIMEOUT_SECONDS)

        assert exit_code == EXIT_CODE_FAILURE
        assert STARTED_URL_PATTERN.search(server.read_remaining_output()) is None

    def test_backup_failure_at_exit_makes_exit_code_failure(
        self,
        launch_server: Callable[[list[str]], ServerProcess],
        initialized_store: SqliteLibraryStore,
        database_path: Path,
        static_root: Path,
        backup_dir: Path,
    ) -> None:
        """起動中に写し先が使えなくなると、止めたときの終了コードが 1 になる（R-バックアップ-4）。"""
        server = launch_server(_server_arguments(database_path, static_root, backup_dir))
        port = server.wait_for_started_port()
        # 起動時の写しから変わった状態にして、終了時に写しが要るようにする
        _request(port, "PUT", "/api/known-kindle-book-ids", {"bookIds": ["K-changed"]})
        _replace_folder_with_file(backup_dir)

        exit_code = server.stop_with_sigterm()

        assert exit_code == EXIT_CODE_FAILURE

    def test_broken_latest_backup_prevents_startup_and_is_kept(
        self,
        launch_server: Callable[[list[str]], ServerProcess],
        initialized_store: SqliteLibraryStore,
        database_path: Path,
        static_root: Path,
        backup_dir: Path,
    ) -> None:
        """いちばん新しい写しを読めないと、待ち受けを始めずに、終了コード 1 で終わり、その写しを消さない。"""
        backup_dir.mkdir(parents=True)
        broken_backup = backup_dir / "book_log-20261228-093015.sqlite3"
        broken_backup.write_bytes(b"broken backup " * 100)

        server = launch_server(_server_arguments(database_path, static_root, backup_dir))
        exit_code = server.process.wait(timeout=EXIT_TIMEOUT_SECONDS)

        assert exit_code == EXIT_CODE_FAILURE
        assert STARTED_URL_PATTERN.search(server.read_remaining_output()) is None
        assert _backup_files(backup_dir) == [broken_backup]

    def test_unreadable_database_prevents_startup(
        self,
        launch_server: Callable[[list[str]], ServerProcess],
        database_path: Path,
        static_root: Path,
    ) -> None:
        """データベースとして読めないファイルを渡すと、待ち受けを始めずに、終了コード 1 で終わる。"""
        database_path.parent.mkdir(parents=True)
        database_path.write_text("これは SQLite のデータベースではありません。" * 10, encoding="utf-8")

        server = launch_server(_server_arguments(database_path, static_root, None))
        exit_code = server.process.wait(timeout=EXIT_TIMEOUT_SECONDS)

        assert exit_code == EXIT_CODE_FAILURE
        assert STARTED_URL_PATTERN.search(server.read_remaining_output()) is None

    def test_localhost_name_is_accepted_when_bound_to_loopback_address(
        self, launch_server: Callable[[list[str]], ServerProcess], database_path: Path, static_root: Path
    ) -> None:
        """127.0.0.1 で待ち受けていても、localhost の名前で開いた要求は通る。"""
        server = launch_server(_server_arguments(database_path, static_root, None))
        port = server.wait_for_started_port()

        status = _request_status_with_host(port, f"localhost:{port}")

        assert status == HTTPStatus.OK

    def test_name_passed_as_allow_host_is_accepted(
        self, launch_server: Callable[[list[str]], ServerProcess], database_path: Path, static_root: Path
    ) -> None:
        """--allow-host で渡した名前で開いた要求は通る。"""
        arguments = _server_arguments(database_path, static_root, None) + ["--allow-host", EXTRA_HOST_NAME]
        server = launch_server(arguments)
        port = server.wait_for_started_port()

        status = _request_status_with_host(port, f"{EXTRA_HOST_NAME}:{port}")

        assert status == HTTPStatus.OK

    def test_name_not_passed_as_allow_host_is_forbidden(
        self, launch_server: Callable[[list[str]], ServerProcess], database_path: Path, static_root: Path
    ) -> None:
        """--allow-host で渡していない名前で開いた要求は、403 で断る。"""
        server = launch_server(_server_arguments(database_path, static_root, None))
        port = server.wait_for_started_port()

        status = _request_status_with_host(port, f"{EXTRA_HOST_NAME}:{port}")

        assert status == HTTPStatus.FORBIDDEN


class TestStartupNotices:
    """起動したときに、標準出力へ出す知らせ。"""

    def test_missing_database_file_is_announced_with_its_path(
        self, launch_server: Callable[[list[str]], ServerProcess], database_path: Path, static_root: Path
    ) -> None:
        """データベースのファイルがない状態で起動すると、新しく作ることと、そのパスを知らせる。"""
        server = launch_server(_server_arguments(database_path, static_root, None))

        output = server.wait_for_started_output()

        assert NEW_DATABASE_NOTICE in output
        assert str(database_path) in output.split(NEW_DATABASE_NOTICE, maxsplit=1)[1].splitlines()[0]

    @pytest.mark.parametrize(
        "existing_store_fixture", ["store", "initialized_store"], ids=["before_import", "after_import"]
    )
    def test_existing_database_file_is_not_announced_as_new(
        self,
        launch_server: Callable[[list[str]], ServerProcess],
        request: pytest.FixtureRequest,
        database_path: Path,
        static_root: Path,
        existing_store_fixture: str,
    ) -> None:
        """データベースのファイルがある状態で起動したときは、新しく作るという知らせを出さない。"""
        request.getfixturevalue(existing_store_fixture)

        server = launch_server(_server_arguments(database_path, static_root, None))

        assert NEW_DATABASE_NOTICE not in server.wait_for_started_output()

    def test_second_startup_does_not_announce_new_database(
        self, launch_server: Callable[[list[str]], ServerProcess], database_path: Path, static_root: Path
    ) -> None:
        """1 度起動して止めた後の、2 度目の起動では、新しく作るという知らせを出さない。"""
        first_server = launch_server(_server_arguments(database_path, static_root, None))
        first_server.wait_for_started_output()
        first_server.stop_with_sigterm()

        second_server = launch_server(_server_arguments(database_path, static_root, None))

        assert NEW_DATABASE_NOTICE not in second_server.wait_for_started_output()

    def test_bind_to_all_addresses_warns_about_access_from_outside(
        self, launch_server: Callable[[list[str]], ServerProcess], database_path: Path, static_root: Path
    ) -> None:
        """どのアドレスでも待ち受ける指定で起動すると、この PC の外からも接続できることを警告する。"""
        server = launch_server(_server_arguments(database_path, static_root, None, bind=ALL_ADDRESSES_BIND))

        assert REACHABLE_FROM_OUTSIDE_WARNING in server.wait_for_started_output()

    def test_bind_to_loopback_address_does_not_warn(
        self, launch_server: Callable[[list[str]], ServerProcess], database_path: Path, static_root: Path
    ) -> None:
        """この PC の中からしか接続できないアドレスで起動したときは、警告を出さない。"""
        server = launch_server(_server_arguments(database_path, static_root, None))

        assert REACHABLE_FROM_OUTSIDE_WARNING not in server.wait_for_started_output()
