"""入口のテスト。引数の読み取りと、プロセスを起動して止めたときの終了コード・バックアップを確かめる。"""

import json
import os
import queue
import re
import shutil
import signal
import subprocess
import sys
import threading
import urllib.request
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from http import HTTPStatus
from pathlib import Path
from typing import Any

import pytest

from server.__main__ import EXIT_CODE_FAILURE, main, parse_options
from server.adapters.sqlite_backup import BACKUP_FILE_PATTERN
from server.adapters.sqlite_library_store import SqliteLibraryStore
from server.domain.errors import ServerStartError
from server.domain.stored_data import SnapshotImport

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
"""`python3 -m server` を起動するフォルダ。server パッケージの 1 つ上。"""

LOOPBACK_HOST = "127.0.0.1"
PORT_CHOSEN_BY_OS = "0"
BACKUP_KEEP = "3"
EXIT_CODE_SUCCESS = 0
STARTUP_TIMEOUT_SECONDS = 30
EXIT_TIMEOUT_SECONDS = 30
REQUEST_TIMEOUT_SECONDS = 10
STARTED_URL_PATTERN = re.compile(r"http://localhost:(\d+)")
"""起動したときに標準出力へ出る、開く先のアドレス。"""


@dataclass
class ServerProcess:
    """起動したサーバーのプロセスと、その標準出力の行。"""

    process: subprocess.Popen[str]
    output_lines: "queue.Queue[str | None]"
    """標準出力の行。出力が閉じたら、最後に None が入る。"""

    def wait_for_started_port(self) -> int:
        """起動の知らせの行が出るまで待ち、待ち受けているポートを返す。出ないまま終わるか、期限が来たら失敗にする。"""
        while True:
            try:
                line = self.output_lines.get(timeout=STARTUP_TIMEOUT_SECONDS)
            except queue.Empty:
                pytest.fail(f"{STARTUP_TIMEOUT_SECONDS} 秒待っても、サーバーが起動の知らせを出しませんでした")
            if line is None:
                pytest.fail("サーバーが、起動の知らせを出さずに終わりました")
            matched = STARTED_URL_PATTERN.search(line)
            if matched is not None:
                return int(matched.group(1))

    def read_remaining_output(self) -> str:
        """プロセスが終わった後に呼び、まだ読んでいない標準出力をすべて返す。"""
        lines: list[str] = []
        while True:
            line = self.output_lines.get(timeout=EXIT_TIMEOUT_SECONDS)
            if line is None:
                return "".join(lines)
            lines.append(line)

    def stop_with_sigterm(self) -> int:
        """SIGTERM を送り、終わるのを待って、終了コードを返す。"""
        self.process.send_signal(signal.SIGTERM)
        return self.process.wait(timeout=EXIT_TIMEOUT_SECONDS)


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


def _server_arguments(database_path: Path, static_root: Path, backup_dir: Path | None) -> list[str]:
    arguments = [
        "--port",
        PORT_CHOSEN_BY_OS,
        "--bind",
        LOOPBACK_HOST,
        "--database",
        str(database_path),
        "--static-root",
        str(static_root),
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
        assert options.backup_dir == backup_dir.resolve()
        assert options.backup_keep == int(BACKUP_KEEP)

    def test_backup_options_can_be_omitted_together(self, tmp_path: Path, static_root: Path) -> None:
        """バックアップの置き場所と残す数は、両方とも省ける（バックアップしない）。"""
        options = parse_options(_server_arguments(tmp_path / "book_log.sqlite3", static_root, None))

        assert options.backup_dir is None
        assert options.backup_keep is None

    def test_relative_paths_become_absolute(
        self, tmp_path: Path, static_root: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """相対パスは、今のフォルダを起点にした絶対パスにする。"""
        monkeypatch.chdir(tmp_path)

        options = parse_options(
            ["--port", PORT_CHOSEN_BY_OS, "--bind", LOOPBACK_HOST, "--database", "db.sqlite3", "--static-root", "static"]
        )

        assert options.database_path == (tmp_path / "db.sqlite3").resolve()
        assert options.static_root == static_root.resolve()

    @pytest.mark.parametrize(
        "missing_option",
        ["--port", "--bind", "--database", "--static-root"],
        ids=["port", "bind", "database", "static_root"],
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
        [("--port", "http"), ("--backup-keep", "many")],
        ids=["port", "backup_keep"],
    )
    def test_non_integer_value_is_rejected(
        self, tmp_path: Path, static_root: Path, backup_dir: Path, option: str, value: str
    ) -> None:
        """整数で渡す引数に、整数でない値を渡すと断る。"""
        arguments = _server_arguments(tmp_path / "book_log.sqlite3", static_root, backup_dir)
        arguments[arguments.index(option) + 1] = value

        with pytest.raises(ServerStartError):
            parse_options(arguments)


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
        assert SqliteLibraryStore(backup_file).load_or_none() == sample_import.snapshot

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
