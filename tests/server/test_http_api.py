"""HTTP の API とファイルの配信のテスト。空いているポートでサーバーを立てて、実際に要求を送る。"""

import http.client
import json
import socket
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Callable, Iterator, Mapping, Set
from dataclasses import dataclass
from datetime import UTC, datetime
from http import HTTPStatus
from http.server import ThreadingHTTPServer
from pathlib import Path
from typing import Any, Protocol

import pytest

from server.adapters.reading_log_folder import FileSystemReadingLogFolder
from server.adapters.sqlite_library_store import SqliteLibraryStore
from server.domain.errors import (
    DatabaseAccessError,
    InvalidStoredDataError,
    KindleFetchInProgressError,
    KindleFetchLaunchError,
    KindleFetchLockUnavailableError,
    StoreAlreadyInitializedError,
    StoreConflictError,
    StoreNotInitializedError,
)
from server.domain.kindle_fetch_kind import KindleFetchKind
from server.domain.reading_log import ReadingLogFolderEntry
from server.domain.stored_data import LoadedSnapshot, SnapshotChanges, SnapshotImport, StoredSnapshot
from server.usecases.kindle_fetch import KindleFetchService
from server.usecases.ports import KindleFetchCommand, LibraryStore, ReadingLogFolder
from server.usecases.reading_log import ReadingLogService
from server.web.http_handler import (
    MAX_REQUEST_BODY_BYTES,
    ApiServices,
    BookLogRequestHandler,
    create_request_handler_class,
    is_local_client,
    is_loopback_address,
)

LOOPBACK_HOST = "127.0.0.1"
REQUEST_TIMEOUT_SECONDS = 10
RECEIVE_BUFFER_BYTES = 65536
SERVER_STOP_TIMEOUT_SECONDS = 10
SHUTDOWN_POLL_INTERVAL_SECONDS = 0.01
"""サーバーが、止める合図を見に行く間隔。既定の間隔のままだと、テストごとの後始末に時間がかかる。"""
JSON_HEADERS = {"Content-Type": "application/json"}
STATIC_FILE_CONTENT = "<!doctype html><title>本棚</title>"
FILE_ABOVE_STATIC_ROOT_CONTENT = "配ってはいけない中身"
HIDDEN_FILE_CONTENT = "SECRET_VALUE=do-not-serve"
INTERNAL_FAILURE_DETAIL = "internal-detail-that-must-not-leak"
ONLY_LOOPBACK_ADDRESS = frozenset({LOOPBACK_HOST})
LOOPBACK_HOST_NAMES = frozenset({LOOPBACK_HOST, "localhost", "::1"})
"""この PC の中から開くときの名前とアドレス。Host の確かめのテストで、サーバーに許す。"""
FORBIDDEN_HOST_NAME = "evil.example"
ALLOWED_HOSTS_SETTING_NAME = "BOOK_LOG_ALLOWED_HOSTS"
"""開くときに使ってよい名前を足す設定の名前。Host を断るときの文で、利用者に知らせる。"""
FORGED_LOG_LINE = "forged-log-line"
"""Host に改行を入れて、記録に書き足そうとする行。"""
ESCAPE_CHARACTER = "\x1b"
"""端末の表示を変える指示の始まりに使われる制御文字。"""
UNISSUED_REVISION = "revision-never-issued"
"""サーバーが 1 度も返していない版。"""
DATABASE_FAILURE_DETAIL = "database-failure-detail-for-terminal"
TRACEBACK_HEADER = "Traceback (most recent call last)"
"""Python が、例外の経路を書き出すときの最初の行。"""
UNPAIRED_SURROGATE_TEXT = "x\ud83d"
"""絵文字の途中で切れた文字列。対になっていないサロゲートで終わるので、UTF-8 にできない。"""
EMOJI = "\U0001f600"
"""JSON では、対になったサロゲート（\\ud83d\\ude00）で書ける絵文字。"""
TOO_MANY_DIGITS = 5000
"""Python が、文字列から整数に読むのを断る桁数（既定の上限は 4300 桁）。"""
KINDLE_FETCH_PATH = "/api/kindle-fetch"
READING_FETCH_PATH = "/api/reading-fetch"
READING_LOG_PATH = "/api/reading-log"
FIRST_SNAPSHOT_NAME = "20261229T153002Z-0a1b2c3d.snapshot.json"
FIRST_FOLLOWUP_NAME = "20261229T153002Z-0a1b2c3d.followup.json"
SECOND_SNAPSHOT_NAME = "20261230T153002Z-3f9a1c2e.snapshot.json"
KINDLE_FETCH_LAUNCH_FAILURE_MESSAGE = "取得のスクリプトを起動できません（テスト用の失敗）"
KINDLE_FETCH_MIN_INTERVAL_SECONDS = 3600
"""テストの間には過ぎない、取得と取得の間隔。"""
NO_INTERVAL = 0
ADDRESS_OUTSIDE_THIS_PC = "192.0.2.10"
LAN_ADDRESS_OF_THIS_PC = "192.168.1.5"
KINDLE_FETCH_STARTED_AT = datetime(2026, 12, 1, 4, 0, 0, 123000, tzinfo=UTC)
"""サーバーの時計が返す日時。取得を始めた日時として、応答に入る。"""
KINDLE_FETCH_STARTED_AT_TEXT = "2026-12-01T04:00:00.123+00:00"
"""この PC の外の端末のアドレスの例（文書用に取ってあるアドレス）。"""
WAIT_TIMEOUT_SECONDS = 10
"""別スレッドの取得が、始まるのと終わるのを待つ時間の上限。"""


@dataclass(frozen=True)
class ServerAddress:
    """テスト用に立てたサーバーの待ち受け先。"""

    host: str
    port: int

    @property
    def authority(self) -> str:
        """Host ヘッダーと同じ形の「ホスト:ポート」。"""
        return f"{self.host}:{self.port}"

    @property
    def base_url(self) -> str:
        return f"http://{self.authority}"


@dataclass(frozen=True)
class HttpResponse:
    """受け取った応答。"""

    status: int
    headers: http.client.HTTPMessage
    body: bytes

    def json(self) -> Any:
        return json.loads(self.body.decode("utf-8"))


class RaisingLibraryStore:
    """どの操作でも、決めた例外を投げる保存先。"""

    def __init__(self, error: Exception) -> None:
        self._error = error

    def load_or_none(self) -> LoadedSnapshot | None:
        raise self._error

    def save(self, changes: SnapshotChanges) -> str:
        raise self._error

    def import_snapshot(self, snapshot_import: SnapshotImport) -> str:
        raise self._error

    def load_known_kindle_book_ids_or_none(self) -> tuple[str, ...] | None:
        raise self._error

    def save_known_kindle_book_ids(self, book_ids: tuple[str, ...]) -> None:
        raise self._error


class FakeKindleFetchCommand:
    """呼ばれた回数を数え、決めた結果を返す取得の処理。Amazon には問い合わせない。"""

    def __init__(self, succeeded: bool) -> None:
        self._succeeded = succeeded
        self.run_count = 0
        self.kinds: list[KindleFetchKind] = []

    def run(self, kind: KindleFetchKind) -> bool:
        self.run_count += 1
        self.kinds.append(kind)
        return self._succeeded


class UnlaunchableKindleFetchCommand:
    """起動できない取得の処理。"""

    def run(self, kind: KindleFetchKind) -> bool:
        raise KindleFetchLaunchError(KINDLE_FETCH_LAUNCH_FAILURE_MESSAGE)


class RejectedKindleFetchCommand:
    """ほかの取得の途中か、ロックの仕組みがなくて、断られる取得の処理。"""

    def __init__(self, rejection: Exception) -> None:
        self._rejection = rejection

    def run(self, kind: KindleFetchKind) -> bool:
        raise self._rejection


class BlockingKindleFetchCommand:
    """止められるまで終わらない取得の処理。取得の途中の状態を作るのに使う。"""

    def __init__(self) -> None:
        self.started = threading.Event()
        self.release = threading.Event()

    def run(self, kind: KindleFetchKind) -> bool:
        self.started.set()
        assert self.release.wait(timeout=WAIT_TIMEOUT_SECONDS)
        return True


class EmptyReadingLogFolder:
    """何も入っていない、控えのフォルダ。"""

    def list_entries(self) -> tuple[ReadingLogFolderEntry, ...]:
        return ()

    def read_text(self, name: str) -> str:
        raise AssertionError(f"空のフォルダのファイルは読めません: {name}")


def _api_services(
    library_store: LibraryStore,
    command: KindleFetchCommand,
    min_interval_seconds: int,
    reading_log_folder: ReadingLogFolder | None = None,
) -> ApiServices:
    """API が使う部品を、決まった日時を返す時計で組み立てる。控えのフォルダを渡さなければ、空のフォルダにする。"""
    return ApiServices(
        store=library_store,
        kindle_fetch=KindleFetchService(command, min_interval_seconds, time.monotonic),
        reading_log=ReadingLogService(EmptyReadingLogFolder() if reading_log_folder is None else reading_log_folder),
        get_now=lambda: KINDLE_FETCH_STARTED_AT,
    )


def _send(
    address: ServerAddress,
    method: str,
    path: str,
    body: bytes | None = None,
    headers: Mapping[str, str] | None = None,
) -> HttpResponse:
    """要求を送り、状態コードが失敗のときも、応答として返す。"""
    request = urllib.request.Request(address.base_url + path, data=body, method=method, headers=dict(headers or {}))
    # 環境変数のプロキシを通すと、テスト用のサーバーに届かないことがある
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(request, timeout=REQUEST_TIMEOUT_SECONDS) as response:
            return HttpResponse(response.status, response.headers, response.read())
    except urllib.error.HTTPError as error:
        # urllib は 4xx・5xx を例外にする。このテストは、失敗の応答の中身を確かめたいので、応答に戻す
        return HttpResponse(error.code, error.headers, error.read())


def _send_json(
    address: ServerAddress,
    method: str,
    path: str,
    body: Any,
    extra_headers: Mapping[str, str] | None = None,
) -> HttpResponse:
    encoded = json.dumps(body, ensure_ascii=False).encode("utf-8")
    return _send(address, method, path, encoded, {**JSON_HEADERS, **(extra_headers or {})})


def _send_ascii_json(address: ServerAddress, method: str, path: str, body: Any) -> HttpResponse:
    """本文を、ASCII でない文字を \\uXXXX の形に書いた JSON にして送る。

    対になっていないサロゲートは UTF-8 にできないので、そのままの文字では送れない。
    """
    return _send(address, method, path, json.dumps(body, ensure_ascii=True).encode("ascii"), JSON_HEADERS)


def _current_revision(address: ServerAddress) -> str:
    """読み込みの API で、蔵書とユーザーデータの今の版を読む。"""
    revision = _send(address, "GET", "/api/library").json()["revision"]
    assert isinstance(revision, str)
    return revision


def _single_book_library_json(book_id: str) -> dict[str, Any]:
    """渡した ID の本を 1 冊だけ持つ、本文の library の形の値。"""
    return {"books": [{"bookId": book_id}], "metadata": {"lastImportDate": None}}


def _load_snapshot(store: SqliteLibraryStore) -> StoredSnapshot:
    """保存されている蔵書とユーザーデータを読む。取り込み前なら失敗にする。"""
    loaded = store.load_or_none()
    assert loaded is not None
    return loaded.snapshot


def _send_raw(
    address: ServerAddress,
    method: str,
    path: str,
    headers: Mapping[str, str] | None = None,
    body: bytes | None = None,
    *,
    host: str | None = None,
) -> HttpResponse:
    """渡したヘッダーだけを付けて、要求をそのまま送る。

    urllib は、Content-Type と Content-Length を自動で足す。それらがない要求を確かめるために使う。
    本文を渡したときだけ、その長さの Content-Length を足す。
    host を渡すと、Host ヘッダーを、接続先のアドレスの代わりにその値にする。
    """
    connection = http.client.HTTPConnection(address.host, address.port, timeout=REQUEST_TIMEOUT_SECONDS)
    try:
        connection.putrequest(method, path, skip_host=host is not None)
        if host is not None:
            connection.putheader("Host", host)
        for name, value in (headers or {}).items():
            connection.putheader(name, value)
        if body is not None:
            connection.putheader("Content-Length", str(len(body)))
        connection.endheaders(message_body=body)
        response = connection.getresponse()
        return HttpResponse(response.status, response.headers, response.read())
    finally:
        connection.close()


def _send_without_host(address: ServerAddress, method: str, path: str) -> HttpResponse:
    """Host ヘッダーのない要求を送る。Host を省けるのは HTTP/1.0 だけなので、要求の行を自分で書く。"""
    with socket.create_connection((address.host, address.port), timeout=REQUEST_TIMEOUT_SECONDS) as connection:
        connection.sendall(f"{method} {path} HTTP/1.0\r\n\r\n".encode("ascii"))
        response = http.client.HTTPResponse(connection, method=method)
        response.begin()
        return HttpResponse(response.status, response.headers, response.read())


def _receive_raw_head_response(address: ServerAddress, path: str, host: str) -> bytes:
    """HEAD の要求を送り、サーバーが接続を閉じるまでに送ってきたバイト列を、そのまま返す。

    http.client は、HEAD の応答の本文を読まずに捨てるので、本文が送られていないことを確かめられない。
    """
    with socket.create_connection((address.host, address.port), timeout=REQUEST_TIMEOUT_SECONDS) as connection:
        connection.sendall(f"HEAD {path} HTTP/1.0\r\nHost: {host}\r\n\r\n".encode("ascii"))
        return b"".join(iter(lambda: connection.recv(RECEIVE_BUFFER_BYTES), b""))


def _assert_failure(response: HttpResponse, status: HTTPStatus, code: str) -> None:
    """失敗の応答が、決まった形（状態コード、code、空でない message、キャッシュさせない）であることを確かめる。"""
    assert response.status == status
    error = response.json()["error"]
    assert error["code"] == code
    assert isinstance(error["message"], str)
    assert error["message"] != ""
    assert response.headers["Cache-Control"] == "no-store"


class StartServer(Protocol):
    """サーバーを立てる関数の形。"""

    def __call__(
        self, library_store: LibraryStore, allowed_host_names: Set[str] = ONLY_LOOPBACK_ADDRESS
    ) -> ServerAddress:
        """別スレッドでサーバーを立てる。Kindle の本の一覧の取得は、呼ばれても何もせずに成功を返す。

        Args:
            library_store: API が読み書きする保存先。
            allowed_host_names: 要求の Host に許す名前とアドレス。渡さなければ、待ち受けるアドレスだけを許す。

        Returns:
            待ち受け先。
        """
        ...


@pytest.fixture
def static_root(tmp_path: Path) -> Path:
    """配るファイルの置き場所。その 1 つ上のフォルダに、配ってはいけないファイルを置く。"""
    root = tmp_path / "static"
    root.mkdir()
    (root / "index.html").write_text(STATIC_FILE_CONTENT, encoding="utf-8")
    (root / "js").mkdir()
    (root / "js" / "app.js").write_text("export {};", encoding="utf-8")
    (tmp_path / "secret.txt").write_text(FILE_ABOVE_STATIC_ROOT_CONTENT, encoding="utf-8")
    return root


@pytest.fixture
def serve_handler_class() -> Iterator[Callable[[type[BookLogRequestHandler]], ServerAddress]]:
    """要求の受け付けのクラスを渡すと、別スレッドでサーバーを立てて待ち受け先を返す関数。テストの後で止める。"""
    running: list[tuple[ThreadingHTTPServer, threading.Thread]] = []

    def serve(handler_class: type[BookLogRequestHandler]) -> ServerAddress:
        http_server = ThreadingHTTPServer((LOOPBACK_HOST, 0), handler_class)
        thread = threading.Thread(
            target=http_server.serve_forever, kwargs={"poll_interval": SHUTDOWN_POLL_INTERVAL_SECONDS}, daemon=True
        )
        thread.start()
        running.append((http_server, thread))
        return ServerAddress(host=LOOPBACK_HOST, port=http_server.server_address[1])

    yield serve

    for http_server, thread in running:
        http_server.shutdown()
        http_server.server_close()
        thread.join(timeout=SERVER_STOP_TIMEOUT_SECONDS)


@pytest.fixture
def start_server(
    serve_handler_class: Callable[[type[BookLogRequestHandler]], ServerAddress], static_root: Path
) -> StartServer:
    """保存先を渡すと、別スレッドでサーバーを立てて待ち受け先を返す関数。"""

    def start(library_store: LibraryStore, allowed_host_names: Set[str] = ONLY_LOOPBACK_ADDRESS) -> ServerAddress:
        services = _api_services(library_store, FakeKindleFetchCommand(succeeded=True), NO_INTERVAL)
        return serve_handler_class(create_request_handler_class(services, static_root, allowed_host_names))

    return start


class StartKindleFetchServer(Protocol):
    """Kindle の本の一覧の取得を決めて、サーバーを立てる関数の形。"""

    def __call__(
        self, command: KindleFetchCommand, min_interval_seconds: int = KINDLE_FETCH_MIN_INTERVAL_SECONDS
    ) -> ServerAddress:
        """別スレッドでサーバーを立てる。

        Args:
            command: 取得の求めを受けたときに動かす処理。
            min_interval_seconds: 取得と取得の間に空ける秒数。渡さなければ、テストの間には過ぎない長さにする。

        Returns:
            待ち受け先。
        """
        ...


@pytest.fixture
def start_kindle_fetch_server(
    serve_handler_class: Callable[[type[BookLogRequestHandler]], ServerAddress],
    static_root: Path,
    store: SqliteLibraryStore,
) -> StartKindleFetchServer:
    """取得の処理を渡すと、別スレッドでサーバーを立てて待ち受け先を返す関数。"""

    def start(
        command: KindleFetchCommand, min_interval_seconds: int = KINDLE_FETCH_MIN_INTERVAL_SECONDS
    ) -> ServerAddress:
        services = _api_services(store, command, min_interval_seconds)
        return serve_handler_class(create_request_handler_class(services, static_root, ONLY_LOOPBACK_ADDRESS))

    return start


class StartReadingLogServer(Protocol):
    """控えのフォルダを決めて、サーバーを立てる関数の形。"""

    def __call__(self, reading_log_folder: ReadingLogFolder) -> ServerAddress:
        """別スレッドでサーバーを立てる。

        Args:
            reading_log_folder: 控えの求めを受けたときに読むフォルダ。

        Returns:
            待ち受け先。
        """
        ...


@pytest.fixture
def start_reading_log_server(
    serve_handler_class: Callable[[type[BookLogRequestHandler]], ServerAddress],
    static_root: Path,
    store: SqliteLibraryStore,
) -> StartReadingLogServer:
    """控えのフォルダを渡すと、別スレッドでサーバーを立てて待ち受け先を返す関数。"""

    def start(reading_log_folder: ReadingLogFolder) -> ServerAddress:
        services = _api_services(store, FakeKindleFetchCommand(succeeded=True), NO_INTERVAL, reading_log_folder)
        return serve_handler_class(create_request_handler_class(services, static_root, ONLY_LOOPBACK_ADDRESS))

    return start


@pytest.fixture
def empty_api(start_server: Callable[[LibraryStore], ServerAddress], store: SqliteLibraryStore) -> ServerAddress:
    """まだ何も取り込んでいないデータベースを使うサーバー。"""
    return start_server(store)


@pytest.fixture
def initialized_api(
    start_server: Callable[[LibraryStore], ServerAddress], initialized_store: SqliteLibraryStore
) -> ServerAddress:
    """conftest の import_body を取り込み済みのデータベースを使うサーバー。"""
    return start_server(initialized_store)


class TestGetLibrary:
    """GET /api/library。"""

    def test_before_import_returns_not_initialized(self, empty_api: ServerAddress) -> None:
        """取り込み前は、200 で initialized が false だけの本文を返す。"""
        response = _send(empty_api, "GET", "/api/library")

        assert response.status == HTTPStatus.OK
        assert response.json() == {"initialized": False}

    def test_after_import_returns_revision_library_and_user_data(
        self,
        initialized_api: ServerAddress,
        initialized_store: SqliteLibraryStore,
        library_json: dict[str, Any],
        user_data_json: dict[str, Any],
    ) -> None:
        """取り込み後は、200 で、保存先の今の版と、取り込んだ library と userData を返す。"""
        loaded = initialized_store.load_or_none()
        assert loaded is not None

        response = _send(initialized_api, "GET", "/api/library")

        assert response.status == HTTPStatus.OK
        assert response.json() == {
            "initialized": True,
            "revision": loaded.revision,
            "library": library_json,
            "userData": user_data_json,
        }

    def test_response_is_json_and_not_cached(self, empty_api: ServerAddress) -> None:
        """応答は JSON で、キャッシュさせない。"""
        response = _send(empty_api, "GET", "/api/library")

        assert response.headers.get_content_type() == "application/json"
        assert response.headers["Cache-Control"] == "no-store"

    def test_japanese_text_is_returned_as_utf8(self, initialized_api: ServerAddress) -> None:
        """日本語の値は、UTF-8 のまま返す。"""
        response = _send(initialized_api, "GET", "/api/library")

        assert "吾輩は猫である" in response.body.decode("utf-8")

    def test_query_string_is_ignored(self, empty_api: ServerAddress) -> None:
        """場所の後ろに問い合わせの文字列が付いていても、同じ API として受ける。"""
        response = _send(empty_api, "GET", "/api/library?cacheBust=1")

        assert response.status == HTTPStatus.OK
        assert response.json() == {"initialized": False}


class TestPutLibrary:
    """PUT /api/library。"""

    def test_returns_new_revision(self, initialized_api: ServerAddress, library_json: dict[str, Any]) -> None:
        """保存できたら、200 で、新しい版だけを持つ JSON を、キャッシュさせない指定で返す。"""
        base_revision = _current_revision(initialized_api)

        response = _send_json(
            initialized_api, "PUT", "/api/library", {"baseRevision": base_revision, "library": library_json}
        )

        assert response.status == HTTPStatus.OK
        assert response.headers.get_content_type() == "application/json"
        assert response.headers["Cache-Control"] == "no-store"
        body = response.json()
        assert list(body) == ["revision"]
        assert isinstance(body["revision"], str)
        assert body["revision"] not in ("", base_revision)

    def test_returned_revision_is_one_that_get_returns(
        self, initialized_api: ServerAddress, library_json: dict[str, Any]
    ) -> None:
        """保存の応答の版は、その後に読み込みの API が返す版と同じである。"""
        response = _send_json(
            initialized_api,
            "PUT",
            "/api/library",
            {"baseRevision": _current_revision(initialized_api), "library": library_json},
        )

        assert _current_revision(initialized_api) == response.json()["revision"]

    def test_library_only_is_saved_and_user_data_kept(
        self, initialized_api: ServerAddress, user_data_json: dict[str, Any]
    ) -> None:
        """library だけを送ると、蔵書が変わり、ユーザーデータは残る。"""
        new_library = {"books": [{"bookId": "B-only", "title": "1 冊だけ"}], "metadata": {"lastImportDate": None}}

        _send_json(
            initialized_api,
            "PUT",
            "/api/library",
            {"baseRevision": _current_revision(initialized_api), "library": new_library},
        )

        saved = _send(initialized_api, "GET", "/api/library").json()
        assert saved["library"] == new_library
        assert saved["userData"] == user_data_json

    def test_user_data_only_is_saved_and_library_kept(
        self, initialized_api: ServerAddress, library_json: dict[str, Any]
    ) -> None:
        """userData だけを送ると、ユーザーデータが変わり、蔵書は残る。"""
        new_user_data = {"bookshelves": [], "notes": {"B-zeta": {"memo": "書き換えた"}}, "seriesOverrides": {}}

        _send_json(
            initialized_api,
            "PUT",
            "/api/library",
            {"baseRevision": _current_revision(initialized_api), "userData": new_user_data},
        )

        saved = _send(initialized_api, "GET", "/api/library").json()
        assert saved["userData"] == new_user_data
        assert saved["library"] == library_json

    def test_content_type_with_charset_is_accepted(
        self, initialized_api: ServerAddress, library_json: dict[str, Any]
    ) -> None:
        """Content-Type に charset が付いていても、JSON として受ける。"""
        response = _send_json(
            initialized_api,
            "PUT",
            "/api/library",
            {"baseRevision": _current_revision(initialized_api), "library": library_json},
            {"Content-Type": "application/json; charset=utf-8"},
        )

        assert response.status == HTTPStatus.OK

    def test_before_import_is_conflict(self, empty_api: ServerAddress, library_json: dict[str, Any]) -> None:
        """取り込み前に呼ぶと、409 の not_initialized を返す。"""
        response = _send_json(
            empty_api, "PUT", "/api/library", {"baseRevision": UNISSUED_REVISION, "library": library_json}
        )

        _assert_failure(response, HTTPStatus.CONFLICT, "not_initialized")


class TestPutLibraryRevision:
    """PUT /api/library の、版の照らし合わせ。ほかのタブやブラウザが書き換えた内容を、上書きしないこと。"""

    def test_stale_revision_is_conflict(self, initialized_api: ServerAddress) -> None:
        """サーバーの今の版と違う baseRevision の保存は、409 の conflict を返す。"""
        response = _send_json(
            initialized_api,
            "PUT",
            "/api/library",
            {"baseRevision": UNISSUED_REVISION, "library": _single_book_library_json("B-stale")},
        )

        _assert_failure(response, HTTPStatus.CONFLICT, "conflict")

    def test_second_save_from_same_revision_is_conflict(self, initialized_api: ServerAddress) -> None:
        """同じ版を元にした 2 つの保存のうち、2 つ目は、409 の conflict を返す。"""
        base_revision = _current_revision(initialized_api)
        _send_json(
            initialized_api,
            "PUT",
            "/api/library",
            {"baseRevision": base_revision, "library": _single_book_library_json("B-first")},
        )

        response = _send_json(
            initialized_api,
            "PUT",
            "/api/library",
            {"baseRevision": base_revision, "library": _single_book_library_json("B-second")},
        )

        _assert_failure(response, HTTPStatus.CONFLICT, "conflict")

    def test_rejected_save_keeps_content_and_revision_of_first_save(
        self, initialized_api: ServerAddress, user_data_json: dict[str, Any]
    ) -> None:
        """断った 2 つ目の保存は何も変えず、1 つ目の保存の内容と版が残る。"""
        base_revision = _current_revision(initialized_api)
        first_library = _single_book_library_json("B-first")
        first_revision = _send_json(
            initialized_api, "PUT", "/api/library", {"baseRevision": base_revision, "library": first_library}
        ).json()["revision"]

        _send_json(
            initialized_api,
            "PUT",
            "/api/library",
            {
                "baseRevision": base_revision,
                "library": _single_book_library_json("B-second"),
                "userData": {"bookshelves": [], "notes": {}, "seriesOverrides": {}},
            },
        )

        assert _send(initialized_api, "GET", "/api/library").json() == {
            "initialized": True,
            "revision": first_revision,
            "library": first_library,
            "userData": user_data_json,
        }

    def test_save_with_returned_revision_is_accepted(self, initialized_api: ServerAddress) -> None:
        """保存の応答の版を baseRevision にすれば、読み直さずに、続けて保存できる。"""
        second_library = _single_book_library_json("B-second")
        first_revision = _send_json(
            initialized_api,
            "PUT",
            "/api/library",
            {"baseRevision": _current_revision(initialized_api), "library": _single_book_library_json("B-first")},
        ).json()["revision"]

        response = _send_json(
            initialized_api, "PUT", "/api/library", {"baseRevision": first_revision, "library": second_library}
        )

        assert response.status == HTTPStatus.OK
        assert _send(initialized_api, "GET", "/api/library").json()["library"] == second_library

    def test_save_with_revision_returned_by_import_is_accepted(
        self, empty_api: ServerAddress, import_body: dict[str, Any]
    ) -> None:
        """取り込みの応答の版を baseRevision にすれば、読み直さずに保存できる。"""
        first_library = _single_book_library_json("B-first")
        imported_revision = _send_json(empty_api, "POST", "/api/import", import_body).json()["revision"]

        response = _send_json(
            empty_api, "PUT", "/api/library", {"baseRevision": imported_revision, "library": first_library}
        )

        assert response.status == HTTPStatus.OK
        assert _send(empty_api, "GET", "/api/library").json()["library"] == first_library

    def test_save_with_previous_revision_is_accepted_after_saving_known_kindle_book_ids(
        self, initialized_api: ServerAddress
    ) -> None:
        """確かめ済みの ID を保存した後も、その前に読んだ版を baseRevision にして保存できる。"""
        first_library = _single_book_library_json("B-first")
        base_revision = _current_revision(initialized_api)
        _send_json(initialized_api, "PUT", "/api/known-kindle-book-ids", {"bookIds": ["K-9"]})

        response = _send_json(
            initialized_api, "PUT", "/api/library", {"baseRevision": base_revision, "library": first_library}
        )

        assert response.status == HTTPStatus.OK
        assert _send(initialized_api, "GET", "/api/library").json()["library"] == first_library

    def test_save_with_previous_revision_is_conflict_after_replacing_import(
        self, initialized_api: ServerAddress, import_body: dict[str, Any]
    ) -> None:
        """置き換えの取り込みの後は、その前に読んだ版を baseRevision にした保存を断り、取り込んだ内容が残る。"""
        base_revision = _current_revision(initialized_api)
        import_body["replaceExisting"] = True
        import_body["library"] = _single_book_library_json("B-imported")
        _send_json(initialized_api, "POST", "/api/import", import_body)

        response = _send_json(
            initialized_api,
            "PUT",
            "/api/library",
            {"baseRevision": base_revision, "library": _single_book_library_json("B-stale")},
        )

        _assert_failure(response, HTTPStatus.CONFLICT, "conflict")
        assert _send(initialized_api, "GET", "/api/library").json()["library"] == import_body["library"]


class TestPostImport:
    """POST /api/import。"""

    def test_returns_new_revision(self, empty_api: ServerAddress, import_body: dict[str, Any]) -> None:
        """取り込めたら、200 で、新しい版だけを持つ JSON を、キャッシュさせない指定で返す。"""
        response = _send_json(empty_api, "POST", "/api/import", import_body)

        assert response.status == HTTPStatus.OK
        assert response.headers.get_content_type() == "application/json"
        assert response.headers["Cache-Control"] == "no-store"
        body = response.json()
        assert list(body) == ["revision"]
        assert isinstance(body["revision"], str)
        assert body["revision"] != ""

    def test_imported_data_is_readable_with_returned_revision(
        self, empty_api: ServerAddress, import_body: dict[str, Any]
    ) -> None:
        """取り込んだ蔵書とユーザーデータを、取り込みの応答と同じ版で、読み込みの API で読める。"""
        imported_revision = _send_json(empty_api, "POST", "/api/import", import_body).json()["revision"]

        saved = _send(empty_api, "GET", "/api/library").json()
        assert saved == {
            "initialized": True,
            "revision": imported_revision,
            "library": import_body["library"],
            "userData": import_body["userData"],
        }

    def test_imported_known_kindle_book_ids_are_readable(
        self, empty_api: ServerAddress, import_body: dict[str, Any]
    ) -> None:
        """取り込んだ確かめ済みの ID を、読み込みの API で読める。"""
        _send_json(empty_api, "POST", "/api/import", import_body)

        saved = _send(empty_api, "GET", "/api/known-kindle-book-ids").json()
        assert saved == {"bookIds": ["K-2", "K-1"]}

    def test_second_import_without_replace_is_conflict(
        self, initialized_api: ServerAddress, import_body: dict[str, Any]
    ) -> None:
        """取り込み済みで replaceExisting が false なら、409 の already_initialized を返す。"""
        response = _send_json(initialized_api, "POST", "/api/import", import_body)

        _assert_failure(response, HTTPStatus.CONFLICT, "already_initialized")

    def test_second_import_with_replace_replaces_data(
        self, initialized_api: ServerAddress, import_body: dict[str, Any]
    ) -> None:
        """取り込み済みでも replaceExisting が true なら、200 で中身が置き換わる。"""
        import_body["replaceExisting"] = True
        import_body["library"] = {"books": [], "metadata": {"lastImportDate": None}}
        import_body["knownKindleBookIds"] = None

        response = _send_json(initialized_api, "POST", "/api/import", import_body)

        assert response.status == HTTPStatus.OK
        assert _send(initialized_api, "GET", "/api/library").json()["library"] == import_body["library"]
        assert _send(initialized_api, "GET", "/api/known-kindle-book-ids").json() == {"bookIds": None}

    def test_second_import_with_replace_returns_other_revision(
        self, initialized_api: ServerAddress, import_body: dict[str, Any]
    ) -> None:
        """置き換えの取り込みの応答の版は、取り込む前の版とは別の値で、その後に読める版と同じである。"""
        revision_before = _current_revision(initialized_api)
        import_body["replaceExisting"] = True

        imported_revision = _send_json(initialized_api, "POST", "/api/import", import_body).json()["revision"]

        assert imported_revision != revision_before
        assert _current_revision(initialized_api) == imported_revision


class TestKnownKindleBookIds:
    """GET・PUT /api/known-kindle-book-ids。"""

    def test_get_before_saving_returns_null(self, empty_api: ServerAddress) -> None:
        """まだ保存していなければ、200 で bookIds が null の本文を返す。"""
        response = _send(empty_api, "GET", "/api/known-kindle-book-ids")

        assert response.status == HTTPStatus.OK
        assert response.json() == {"bookIds": None}
        assert response.headers["Cache-Control"] == "no-store"

    def test_put_returns_no_content(self, empty_api: ServerAddress) -> None:
        """保存できたら、本文のない 204 を、キャッシュさせない指定で返す。"""
        response = _send_json(empty_api, "PUT", "/api/known-kindle-book-ids", {"bookIds": ["K-1"]})

        assert response.status == HTTPStatus.NO_CONTENT
        assert response.body == b""
        assert response.headers["Cache-Control"] == "no-store"

    def test_put_keeps_revision_of_library(self, initialized_api: ServerAddress) -> None:
        """確かめ済みの ID の保存では、蔵書とユーザーデータの版は変わらない。"""
        revision_before = _current_revision(initialized_api)

        _send_json(initialized_api, "PUT", "/api/known-kindle-book-ids", {"bookIds": ["K-9"]})

        assert _current_revision(initialized_api) == revision_before

    def test_put_then_get_returns_saved_ids(self, empty_api: ServerAddress) -> None:
        """保存した ID を、保存した順のまま読める。"""
        _send_json(empty_api, "PUT", "/api/known-kindle-book-ids", {"bookIds": ["K-3", "K-1"]})

        assert _send(empty_api, "GET", "/api/known-kindle-book-ids").json() == {"bookIds": ["K-3", "K-1"]}

    def test_put_empty_then_get_returns_empty_array(self, empty_api: ServerAddress) -> None:
        """空の配列を保存した後は、null ではなく空の配列を返す。"""
        _send_json(empty_api, "PUT", "/api/known-kindle-book-ids", {"bookIds": []})

        assert _send(empty_api, "GET", "/api/known-kindle-book-ids").json() == {"bookIds": []}


class TestKindleFetch:
    """POST /api/kindle-fetch。Kindle の本の一覧を、画面からの求めで取得する。"""

    @pytest.mark.parametrize("succeeded", [True, False], ids=["succeeded", "failed"])
    def test_runs_the_fetch_and_returns_whether_it_succeeded(
        self, start_kindle_fetch_server: StartKindleFetchServer, succeeded: bool
    ) -> None:
        """取得を 1 度動かし、終わってから、成功したかと、取得を始めた日時を 200 で返す（R-即時-1）。"""
        command = FakeKindleFetchCommand(succeeded)
        api = start_kindle_fetch_server(command)

        response = _send_json(api, "POST", KINDLE_FETCH_PATH, {})

        assert response.status == HTTPStatus.OK
        assert response.json() == {"succeeded": succeeded, "startedAt": KINDLE_FETCH_STARTED_AT_TEXT}
        assert response.headers["Cache-Control"] == "no-store"
        assert command.kinds == [KindleFetchKind.LIBRARY]

    def test_second_fetch_within_the_interval_is_rejected_without_running(
        self, start_kindle_fetch_server: StartKindleFetchServer
    ) -> None:
        """前の取得から間隔が空いていない求めは、429 の kindle_fetch_too_soon で断り、取得を動かさない（R-即時-4）。"""
        command = FakeKindleFetchCommand(succeeded=True)
        api = start_kindle_fetch_server(command)
        _send_json(api, "POST", KINDLE_FETCH_PATH, {})

        response = _send_json(api, "POST", KINDLE_FETCH_PATH, {})

        _assert_failure(response, HTTPStatus.TOO_MANY_REQUESTS, "kindle_fetch_too_soon")
        assert command.run_count == 1

    def test_fetch_during_another_fetch_is_rejected(self, start_kindle_fetch_server: StartKindleFetchServer) -> None:
        """取得の途中の求めは、409 の kindle_fetch_in_progress で断る。先の求めは、そのまま終わる（R-即時-4）。"""
        command = BlockingKindleFetchCommand()
        api = start_kindle_fetch_server(command)
        first_responses: list[HttpResponse] = []
        first_request = threading.Thread(
            target=lambda: first_responses.append(_send_json(api, "POST", KINDLE_FETCH_PATH, {}))
        )
        first_request.start()
        try:
            assert command.started.wait(timeout=WAIT_TIMEOUT_SECONDS)

            response = _send_json(api, "POST", KINDLE_FETCH_PATH, {})
        finally:
            command.release.set()
            first_request.join(timeout=WAIT_TIMEOUT_SECONDS)

        _assert_failure(response, HTTPStatus.CONFLICT, "kindle_fetch_in_progress")
        assert [first_response.status for first_response in first_responses] == [HTTPStatus.OK]

    def test_launch_failure_is_returned_with_its_reason(
        self, start_kindle_fetch_server: StartKindleFetchServer
    ) -> None:
        """取得のスクリプトを起動できなければ、500 の kindle_fetch_launch_error で、理由を返す（R-即時-3）。"""
        api = start_kindle_fetch_server(UnlaunchableKindleFetchCommand())

        response = _send_json(api, "POST", KINDLE_FETCH_PATH, {})

        _assert_failure(response, HTTPStatus.INTERNAL_SERVER_ERROR, "kindle_fetch_launch_error")
        assert response.json()["error"]["message"] == KINDLE_FETCH_LAUNCH_FAILURE_MESSAGE

    def test_fetch_rejected_by_another_fetch_outside_the_server_is_a_conflict(
        self, start_kindle_fetch_server: StartKindleFetchServer
    ) -> None:
        """ターミナルやタイマーからの取得の途中で、スクリプトが断られたら、409 の kindle_fetch_in_progress で、理由を返す。"""
        api = start_kindle_fetch_server(RejectedKindleFetchCommand(KindleFetchInProgressError("ほかの取得の途中です")))

        response = _send_json(api, "POST", KINDLE_FETCH_PATH, {})

        _assert_failure(response, HTTPStatus.CONFLICT, "kindle_fetch_in_progress")
        assert response.json()["error"]["message"] == "ほかの取得の途中です"

    def test_missing_lock_command_is_returned_with_how_to_fix(
        self, start_kindle_fetch_server: StartKindleFetchServer
    ) -> None:
        """flock コマンドがなくて取得を始められなければ、500 の kindle_fetch_lock_unavailable で、直し方を返す。"""
        api = start_kindle_fetch_server(
            RejectedKindleFetchCommand(KindleFetchLockUnavailableError("flock コマンドを入れてください"))
        )

        response = _send_json(api, "POST", KINDLE_FETCH_PATH, {})

        _assert_failure(response, HTTPStatus.INTERNAL_SERVER_ERROR, "kindle_fetch_lock_unavailable")
        assert response.json()["error"]["message"] == "flock コマンドを入れてください"

    def test_request_from_other_origin_is_forbidden_and_does_not_run(
        self, start_kindle_fetch_server: StartKindleFetchServer
    ) -> None:
        """ほかのサイトのページからの求めは、403 で断り、取得を動かさない（R-即時-5）。"""
        command = FakeKindleFetchCommand(succeeded=True)
        api = start_kindle_fetch_server(command)

        response = _send_json(api, "POST", KINDLE_FETCH_PATH, {}, {"Origin": "http://evil.example"})

        _assert_failure(response, HTTPStatus.FORBIDDEN, "forbidden_origin")
        assert command.run_count == 0

    @pytest.mark.parametrize(
        "headers",
        [{}, {"Content-Type": "text/plain"}, {"Content-Type": "application/x-www-form-urlencoded"}],
        ids=["no_content_type", "text_plain", "form"],
    )
    def test_request_without_json_content_type_is_rejected_and_does_not_run(
        self, start_kindle_fetch_server: StartKindleFetchServer, headers: dict[str, str]
    ) -> None:
        """ほかのサイトのページが確かめの要求なしに送れる種類の本文は、415 で断り、取得を動かさない（R-即時-5）。"""
        command = FakeKindleFetchCommand(succeeded=True)
        api = start_kindle_fetch_server(command)

        response = _send(api, "POST", KINDLE_FETCH_PATH, b"{}", headers)

        _assert_failure(response, HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "invalid_request")
        assert command.run_count == 0

    def test_request_from_another_device_is_forbidden_and_does_not_run(
        self,
        serve_handler_class: Callable[[type[BookLogRequestHandler]], ServerAddress],
        static_root: Path,
        store: SqliteLibraryStore,
    ) -> None:
        """この PC の外の端末からの求めは、403 の forbidden_remote_client で断り、取得を動かさない（R-即時-5）。"""
        command = FakeKindleFetchCommand(succeeded=True)
        services = _api_services(store, command, NO_INTERVAL)

        class RequestFromAnotherDevice(create_request_handler_class(services, static_root, ONLY_LOOPBACK_ADDRESS)):  # type: ignore[misc]
            """どの要求も、この PC の外の端末から届いたものとして扱う。"""

            def setup(self) -> None:
                super().setup()
                self.client_address = (ADDRESS_OUTSIDE_THIS_PC, self.client_address[1])

        api = serve_handler_class(RequestFromAnotherDevice)

        response = _send_json(api, "POST", KINDLE_FETCH_PATH, {})

        _assert_failure(response, HTTPStatus.FORBIDDEN, "forbidden_remote_client")
        assert command.run_count == 0

    @pytest.mark.parametrize("method", ["GET", "PUT"])
    def test_other_methods_are_not_allowed(
        self, start_kindle_fetch_server: StartKindleFetchServer, method: str
    ) -> None:
        """POST のほかの方法は、405 で断り、取得を動かさない。"""
        command = FakeKindleFetchCommand(succeeded=True)
        api = start_kindle_fetch_server(command)
        body = b"{}" if method != "GET" else None

        response = _send(api, method, KINDLE_FETCH_PATH, body, JSON_HEADERS if body is not None else None)

        _assert_failure(response, HTTPStatus.METHOD_NOT_ALLOWED, "method_not_allowed")
        assert command.run_count == 0


class TestReadingFetch:
    """POST /api/reading-fetch。読書の記録を、画面からの求めで取得する。"""

    @pytest.mark.parametrize("succeeded", [True, False], ids=["succeeded", "failed"])
    def test_runs_the_reading_fetch_and_returns_whether_it_succeeded(
        self, start_kindle_fetch_server: StartKindleFetchServer, succeeded: bool
    ) -> None:
        """読書の記録の取得を 1 度動かし、終わってから、本の一覧の取得と同じ形の答えを 200 で返す（R-即時-1）。"""
        command = FakeKindleFetchCommand(succeeded)
        api = start_kindle_fetch_server(command)

        response = _send_json(api, "POST", READING_FETCH_PATH, {})

        assert response.status == HTTPStatus.OK
        assert response.json() == {"succeeded": succeeded, "startedAt": KINDLE_FETCH_STARTED_AT_TEXT}
        assert response.headers["Cache-Control"] == "no-store"
        assert command.kinds == [KindleFetchKind.READING]

    @pytest.mark.parametrize(
        ("first_path", "second_path"),
        [
            (KINDLE_FETCH_PATH, READING_FETCH_PATH),
            (READING_FETCH_PATH, KINDLE_FETCH_PATH),
            (READING_FETCH_PATH, READING_FETCH_PATH),
        ],
        ids=["本の一覧の後に読書の記録", "読書の記録の後に本の一覧", "読書の記録を続けて"],
    )
    def test_fetch_within_the_interval_of_either_fetch_is_rejected_without_running(
        self, start_kindle_fetch_server: StartKindleFetchServer, first_path: str, second_path: str
    ) -> None:
        """間隔は 2 つの取得で合わせて数える。どちらかの取得から間隔が空いていない求めは、429 の kindle_fetch_too_soon で断る（R-即時-3）。"""
        command = FakeKindleFetchCommand(succeeded=True)
        api = start_kindle_fetch_server(command)
        _send_json(api, "POST", first_path, {})

        response = _send_json(api, "POST", second_path, {})

        _assert_failure(response, HTTPStatus.TOO_MANY_REQUESTS, "kindle_fetch_too_soon")
        assert command.run_count == 1

    @pytest.mark.parametrize(
        ("running_path", "rejected_path", "running_label"),
        [
            (KINDLE_FETCH_PATH, READING_FETCH_PATH, "Kindle の本の一覧"),
            (READING_FETCH_PATH, KINDLE_FETCH_PATH, "読書の記録"),
            (READING_FETCH_PATH, READING_FETCH_PATH, "読書の記録"),
        ],
        ids=["本の一覧の途中に読書の記録", "読書の記録の途中に本の一覧", "読書の記録の途中に読書の記録"],
    )
    def test_fetch_during_either_fetch_is_rejected_naming_the_running_one(
        self,
        start_kindle_fetch_server: StartKindleFetchServer,
        running_path: str,
        rejected_path: str,
        running_label: str,
    ) -> None:
        """2 つの取得は、合わせて 1 度に 1 つだけ動かす。途中の求めは、409 の kindle_fetch_in_progress で、どちらの取得の途中かを返す（R-即時-3）。"""
        command = BlockingKindleFetchCommand()
        api = start_kindle_fetch_server(command, NO_INTERVAL)
        first_responses: list[HttpResponse] = []
        first_request = threading.Thread(
            target=lambda: first_responses.append(_send_json(api, "POST", running_path, {}))
        )
        first_request.start()
        try:
            assert command.started.wait(timeout=WAIT_TIMEOUT_SECONDS)

            response = _send_json(api, "POST", rejected_path, {})
        finally:
            command.release.set()
            first_request.join(timeout=WAIT_TIMEOUT_SECONDS)

        _assert_failure(response, HTTPStatus.CONFLICT, "kindle_fetch_in_progress")
        assert response.json()["error"]["message"].startswith(f"{running_label}を取得している途中です")
        assert [first_response.status for first_response in first_responses] == [HTTPStatus.OK]

    @pytest.mark.parametrize(
        ("error", "status", "code"),
        [
            (KindleFetchLaunchError("起動できません"), HTTPStatus.INTERNAL_SERVER_ERROR, "kindle_fetch_launch_error"),
            (KindleFetchInProgressError("ほかの取得の途中です"), HTTPStatus.CONFLICT, "kindle_fetch_in_progress"),
            (
                KindleFetchLockUnavailableError("flock コマンドを入れてください"),
                HTTPStatus.INTERNAL_SERVER_ERROR,
                "kindle_fetch_lock_unavailable",
            ),
        ],
        ids=["起動できない", "サーバーを通さない取得の途中", "flock がない"],
    )
    def test_failure_to_start_is_returned_with_the_same_status_and_code_as_the_library_fetch(
        self, start_kindle_fetch_server: StartKindleFetchServer, error: Exception, status: HTTPStatus, code: str
    ) -> None:
        """取得を始められなかった理由は、本の一覧の取得と同じ状態の番号と code で、理由の文と一緒に返す（R-即時-1、R-即時-3）。"""
        api = start_kindle_fetch_server(RejectedKindleFetchCommand(error))

        response = _send_json(api, "POST", READING_FETCH_PATH, {})

        _assert_failure(response, status, code)
        assert response.json()["error"]["message"] == str(error)

    def test_request_from_other_origin_is_forbidden_and_does_not_run(
        self, start_kindle_fetch_server: StartKindleFetchServer
    ) -> None:
        """ほかのサイトのページからの求めは、403 で断り、取得を動かさない（R-即時-4）。"""
        command = FakeKindleFetchCommand(succeeded=True)
        api = start_kindle_fetch_server(command)

        response = _send_json(api, "POST", READING_FETCH_PATH, {}, {"Origin": "http://evil.example"})

        _assert_failure(response, HTTPStatus.FORBIDDEN, "forbidden_origin")
        assert command.run_count == 0

    def test_request_without_json_content_type_is_rejected_and_does_not_run(
        self, start_kindle_fetch_server: StartKindleFetchServer
    ) -> None:
        """ほかのサイトのページが確かめの要求なしに送れる種類の本文は、415 で断り、取得を動かさない（R-即時-4）。"""
        command = FakeKindleFetchCommand(succeeded=True)
        api = start_kindle_fetch_server(command)

        response = _send(api, "POST", READING_FETCH_PATH, b"{}", {"Content-Type": "text/plain"})

        _assert_failure(response, HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "invalid_request")
        assert command.run_count == 0

    @pytest.mark.parametrize(
        ("path", "label"),
        [(KINDLE_FETCH_PATH, "Kindle の本の一覧"), (READING_FETCH_PATH, "読書の記録")],
        ids=["本の一覧", "読書の記録"],
    )
    def test_request_from_another_device_is_forbidden_naming_the_rejected_fetch(
        self,
        serve_handler_class: Callable[[type[BookLogRequestHandler]], ServerAddress],
        static_root: Path,
        store: SqliteLibraryStore,
        path: str,
        label: str,
    ) -> None:
        """この PC の外の端末からの求めは、403 の forbidden_remote_client で、どちらの取得を断ったかを返し、取得を動かさない（R-即時-4）。"""
        command = FakeKindleFetchCommand(succeeded=True)
        services = _api_services(store, command, NO_INTERVAL)

        class RequestFromAnotherDevice(create_request_handler_class(services, static_root, ONLY_LOOPBACK_ADDRESS)):  # type: ignore[misc]
            """どの要求も、この PC の外の端末から届いたものとして扱う。"""

            def setup(self) -> None:
                super().setup()
                self.client_address = (ADDRESS_OUTSIDE_THIS_PC, self.client_address[1])

        api = serve_handler_class(RequestFromAnotherDevice)

        response = _send_json(api, "POST", path, {})

        _assert_failure(response, HTTPStatus.FORBIDDEN, "forbidden_remote_client")
        assert response.json()["error"]["message"].startswith(f"{label}の取得は、")
        assert command.run_count == 0

    @pytest.mark.parametrize("method", ["GET", "PUT"])
    def test_other_methods_are_not_allowed(
        self, start_kindle_fetch_server: StartKindleFetchServer, method: str
    ) -> None:
        """POST のほかの方法は、405 で断り、取得を動かさない。"""
        command = FakeKindleFetchCommand(succeeded=True)
        api = start_kindle_fetch_server(command)
        body = b"{}" if method != "GET" else None

        response = _send(api, method, READING_FETCH_PATH, body, JSON_HEADERS if body is not None else None)

        _assert_failure(response, HTTPStatus.METHOD_NOT_ALLOWED, "method_not_allowed")
        assert command.run_count == 0


class TestGetReadingLog:
    """GET /api/reading-log。この PC の中の控えのフォルダのファイルを、まとめて返す。"""

    def test_returns_log_files_in_name_order_with_their_text_as_is(
        self, start_reading_log_server: StartReadingLogServer, tmp_path: Path
    ) -> None:
        """名前が控えか取得の後の記録の形に合うファイルを、名前の順に、中身を読み解かずにそのまま返す（R-控え-6）。"""
        folder = tmp_path / "reading-log"
        folder.mkdir()
        (folder / SECOND_SNAPSHOT_NAME).write_bytes(b"JSON \xe3\x81\xa7\xe3\x81\xaa\xe3\x81\x84\r\n")
        (folder / FIRST_SNAPSHOT_NAME).write_bytes(b'{ "books": [],\n  "x": 1 }\n')
        (folder / FIRST_FOLLOWUP_NAME).write_bytes(b"")
        api = start_reading_log_server(FileSystemReadingLogFolder(folder))

        response = _send(api, "GET", READING_LOG_PATH)

        assert response.status == HTTPStatus.OK
        assert response.json() == {
            "files": [
                {"name": FIRST_FOLLOWUP_NAME, "text": ""},
                {"name": FIRST_SNAPSHOT_NAME, "text": '{ "books": [],\n  "x": 1 }\n'},
                {"name": SECOND_SNAPSHOT_NAME, "text": "JSON でない\r\n"},
            ],
            "otherNames": [],
        }
        assert response.headers["Cache-Control"] == "no-store"

    def test_other_names_are_listed_without_text_and_hidden_names_are_left_out(
        self, start_reading_log_server: StartReadingLogServer, tmp_path: Path
    ) -> None:
        """形に合わない名前のファイルと、フォルダの名前は、otherNames に入れる。`.` で始まる名前は、どちらにも入れない。"""
        folder = tmp_path / "reading-log"
        folder.mkdir()
        (folder / FIRST_SNAPSHOT_NAME).write_text("{}", encoding="utf-8")
        (folder / "notes.txt").write_text("控えではない", encoding="utf-8")
        (folder / "20261230T153002Z-3f9a1c2e.snapshot (conflict).json").write_text("{}", encoding="utf-8")
        (folder / "archive").mkdir()
        (folder / SECOND_SNAPSHOT_NAME).mkdir()
        (folder / f".{FIRST_FOLLOWUP_NAME}.tmp").write_text("{", encoding="utf-8")
        (folder / ".hidden-folder").mkdir()
        api = start_reading_log_server(FileSystemReadingLogFolder(folder))

        response = _send(api, "GET", READING_LOG_PATH)

        assert response.json() == {
            "files": [{"name": FIRST_SNAPSHOT_NAME, "text": "{}"}],
            "otherNames": [
                "20261230T153002Z-3f9a1c2e.snapshot (conflict).json",
                SECOND_SNAPSHOT_NAME,
                "archive",
                "notes.txt",
            ],
        }

    def test_empty_folder_returns_empty_lists(
        self, start_reading_log_server: StartReadingLogServer, tmp_path: Path
    ) -> None:
        """フォルダがあって空なら、空の配列を 200 で返す。"""
        folder = tmp_path / "reading-log"
        folder.mkdir()
        api = start_reading_log_server(FileSystemReadingLogFolder(folder))

        response = _send(api, "GET", READING_LOG_PATH)

        assert (response.status, response.json()) == (HTTPStatus.OK, {"files": [], "otherNames": []})

    def test_missing_folder_is_not_found(
        self, start_reading_log_server: StartReadingLogServer, tmp_path: Path
    ) -> None:
        """フォルダがなければ（1 度も取得していない）、404 の reading_log_not_found を返す。"""
        api = start_reading_log_server(FileSystemReadingLogFolder(tmp_path / "reading-log"))

        response = _send(api, "GET", READING_LOG_PATH)

        _assert_failure(response, HTTPStatus.NOT_FOUND, "reading_log_not_found")

    def test_log_file_that_is_not_utf8_fails_the_whole_request_naming_the_file(
        self, start_reading_log_server: StartReadingLogServer, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        """UTF-8 として読めない控えがあれば、読めたものだけを返さずに、500 の reading_log_error で、ファイルの名前を返す。"""
        folder = tmp_path / "reading-log"
        folder.mkdir()
        (folder / FIRST_SNAPSHOT_NAME).write_text("{}", encoding="utf-8")
        (folder / SECOND_SNAPSHOT_NAME).write_bytes(b"\xff\xfe")
        api = start_reading_log_server(FileSystemReadingLogFolder(folder))

        response = _send(api, "GET", READING_LOG_PATH)

        _assert_failure(response, HTTPStatus.INTERNAL_SERVER_ERROR, "reading_log_error")
        assert SECOND_SNAPSHOT_NAME in response.json()["error"]["message"]
        assert TRACEBACK_HEADER in capsys.readouterr().err

    def test_folder_that_cannot_be_read_is_a_server_error(
        self, start_reading_log_server: StartReadingLogServer, tmp_path: Path
    ) -> None:
        """フォルダの場所にあるものがフォルダでなければ、500 の reading_log_error で、場所を返す。"""
        not_a_folder = tmp_path / "reading-log"
        not_a_folder.write_text("フォルダではない", encoding="utf-8")
        api = start_reading_log_server(FileSystemReadingLogFolder(not_a_folder))

        response = _send(api, "GET", READING_LOG_PATH)

        _assert_failure(response, HTTPStatus.INTERNAL_SERVER_ERROR, "reading_log_error")
        assert str(not_a_folder) in response.json()["error"]["message"]

    def test_request_from_other_origin_is_forbidden(self, start_reading_log_server: StartReadingLogServer) -> None:
        """ほかのサイトのページからの求めは、ほかの読み込みの API と同じく、403 で断る。"""
        api = start_reading_log_server(EmptyReadingLogFolder())

        response = _send(api, "GET", READING_LOG_PATH, headers={"Origin": "http://evil.example"})

        _assert_failure(response, HTTPStatus.FORBIDDEN, "forbidden_origin")

    def test_request_with_forbidden_host_is_rejected(self, start_reading_log_server: StartReadingLogServer) -> None:
        """許していない名前で開かれた求めは、ほかの読み込みの API と同じく、403 の forbidden_host で断る。"""
        api = start_reading_log_server(EmptyReadingLogFolder())

        response = _send_raw(api, "GET", READING_LOG_PATH, host=FORBIDDEN_HOST_NAME)

        _assert_failure(response, HTTPStatus.FORBIDDEN, "forbidden_host")

    @pytest.mark.parametrize("method", ["POST", "PUT", "DELETE"])
    def test_other_methods_are_not_allowed(
        self, start_reading_log_server: StartReadingLogServer, method: str
    ) -> None:
        """GET のほかの方法は、405 で断る。"""
        api = start_reading_log_server(EmptyReadingLogFolder())

        response = _send(api, method, READING_LOG_PATH, b"{}", JSON_HEADERS)

        _assert_failure(response, HTTPStatus.METHOD_NOT_ALLOWED, "method_not_allowed")


class TestIsLocalClient:
    """要求が、この PC の中から届いたかの見分け（R-即時-5）。"""

    @pytest.mark.parametrize("client_address", ["127.0.0.1", "::1"])
    def test_loopback_client_is_local(self, client_address: str) -> None:
        """接続元が、この PC 自身を指すアドレスなら、True を返す。"""
        assert is_local_client(client_address, "127.0.0.1") is True

    def test_client_with_the_address_that_accepted_the_connection_is_local(self) -> None:
        """この PC のページを LAN のアドレスで開いたとき（接続元が、接続を受けたアドレスと同じ）は、True を返す。"""
        assert is_local_client(LAN_ADDRESS_OF_THIS_PC, LAN_ADDRESS_OF_THIS_PC) is True

    def test_client_with_another_address_is_not_local(self) -> None:
        """接続元が、接続を受けたアドレスと違う、ほかの端末のアドレスなら、False を返す。"""
        assert is_local_client(ADDRESS_OUTSIDE_THIS_PC, LAN_ADDRESS_OF_THIS_PC) is False


class TestIsLoopbackAddress:
    """アドレスが、この PC 自身を指すかの見分け。"""

    @pytest.mark.parametrize("address", ["127.0.0.1", "127.0.0.2", "::1", "::ffff:127.0.0.1"])
    def test_addresses_of_this_pc_are_loopback(self, address: str) -> None:
        """この PC 自身を指すアドレスは、IPv6 の形で書いた IPv4 も含めて、True を返す。"""
        assert is_loopback_address(address) is True

    @pytest.mark.parametrize("address", ["192.168.1.10", "0.0.0.0", "2001:db8::1", "::ffff:192.168.1.10"])
    def test_addresses_of_other_devices_are_not_loopback(self, address: str) -> None:
        """ほかの端末のアドレスは、False を返す。"""
        assert is_loopback_address(address) is False


class TestInvalidRequest:
    """本文や要求の形が違うときの応答（R-サーバー-5）。"""

    @pytest.mark.parametrize(
        "body",
        [
            b"{not json",
            b"",
            b"\xff\xfe\x00",
            b'{"library": NaN}',
            b'{"library": 1e999}',
            b'{"library": ' + b"1" * TOO_MANY_DIGITS + b"}",
            b'{"library": "x\\ud83d"}',
            b'{"library": "\\ude00x"}',
        ],
        ids=[
            "broken_json",
            "empty_body",
            "not_utf8",
            "nan_constant",
            "number_out_of_range",
            "integer_with_too_many_digits",
            "unpaired_high_surrogate",
            "unpaired_low_surrogate",
        ],
    )
    def test_unreadable_body_is_bad_request(self, initialized_api: ServerAddress, body: bytes) -> None:
        """本文を JSON として読めないと、400 の invalid_request を返す。"""
        response = _send(initialized_api, "PUT", "/api/library", body, JSON_HEADERS)

        _assert_failure(response, HTTPStatus.BAD_REQUEST, "invalid_request")

    @pytest.mark.parametrize(
        ("method", "path", "body"),
        [
            ("PUT", "/api/library", {"baseRevision": UNISSUED_REVISION}),
            ("PUT", "/api/library", {"baseRevision": UNISSUED_REVISION, "library": {"books": []}}),
            (
                "PUT",
                "/api/library",
                {
                    "baseRevision": UNISSUED_REVISION,
                    "library": {"books": [], "metadata": {"lastImportDate": None}},
                    "extra": 1,
                },
            ),
            (
                "PUT",
                "/api/library",
                {
                    "baseRevision": UNISSUED_REVISION,
                    "library": {
                        "books": [{"bookId": "B-1"}, {"bookId": "B-1"}],
                        "metadata": {"lastImportDate": None},
                    },
                },
            ),
            ("PUT", "/api/library", {"library": {"books": [], "metadata": {"lastImportDate": None}}}),
            (
                "PUT",
                "/api/library",
                {"baseRevision": "", "library": {"books": [], "metadata": {"lastImportDate": None}}},
            ),
            (
                "PUT",
                "/api/library",
                {"baseRevision": None, "library": {"books": [], "metadata": {"lastImportDate": None}}},
            ),
            (
                "PUT",
                "/api/library",
                {"baseRevision": 1, "library": {"books": [], "metadata": {"lastImportDate": None}}},
            ),
            ("POST", "/api/import", {"library": {"books": [], "metadata": {"lastImportDate": None}}}),
            ("PUT", "/api/known-kindle-book-ids", {"bookIds": ["K-1", "K-1"]}),
            ("PUT", "/api/known-kindle-book-ids", {"bookIds": None}),
        ],
        ids=[
            "put_library_without_changes",
            "put_library_missing_metadata",
            "put_library_unknown_field",
            "put_library_duplicated_book_id",
            "put_library_without_base_revision",
            "put_library_empty_base_revision",
            "put_library_null_base_revision",
            "put_library_number_base_revision",
            "post_import_missing_fields",
            "put_known_ids_duplicated",
            "put_known_ids_null",
        ],
    )
    def test_wrong_shape_is_bad_request(
        self, initialized_api: ServerAddress, method: str, path: str, body: Any
    ) -> None:
        """本文の形が違う、本の ID が重なる、baseRevision がないか空でない文字列でない、などは、400 の invalid_request を返す。"""
        response = _send_json(initialized_api, method, path, body)

        _assert_failure(response, HTTPStatus.BAD_REQUEST, "invalid_request")

    def test_rejected_body_changes_nothing(
        self, initialized_api: ServerAddress, library_json: dict[str, Any], user_data_json: dict[str, Any]
    ) -> None:
        """断った本文は、保存されている内容を変えない。"""
        library_json["books"].append({"bookId": "B-zeta"})
        revision_before = _current_revision(initialized_api)

        _send_json(
            initialized_api,
            "PUT",
            "/api/library",
            {"baseRevision": revision_before, "library": library_json, "userData": user_data_json},
        )

        saved = _send(initialized_api, "GET", "/api/library").json()
        assert [book["bookId"] for book in saved["library"]["books"]] == ["B-zeta", "B-alpha", "B-mid"]
        assert saved["revision"] == revision_before

    def test_save_without_base_revision_changes_nothing(
        self, initialized_api: ServerAddress, initialized_store: SqliteLibraryStore, sample_import: SnapshotImport
    ) -> None:
        """baseRevision のない保存は、400 で断り、照らし合わせずに保存することはしない。"""
        response = _send_json(
            initialized_api, "PUT", "/api/library", {"library": _single_book_library_json("B-unchecked")}
        )

        _assert_failure(response, HTTPStatus.BAD_REQUEST, "invalid_request")
        assert _load_snapshot(initialized_store) == sample_import.snapshot

    @pytest.mark.parametrize(
        "headers",
        [{}, {"Content-Type": "text/plain"}, {"Content-Type": "application/x-www-form-urlencoded"}],
        ids=["no_content_type", "text_plain", "form"],
    )
    def test_non_json_content_type_is_unsupported_media_type(
        self, initialized_api: ServerAddress, library_json: dict[str, Any], headers: dict[str, str]
    ) -> None:
        """Content-Type が application/json でない書き込みは、415 の invalid_request を返す（R-サーバー-3）。"""
        body = json.dumps({"library": library_json}).encode("utf-8")

        response = _send_raw(initialized_api, "PUT", "/api/library", headers, body)

        _assert_failure(response, HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "invalid_request")

    @pytest.mark.parametrize(
        "headers",
        [JSON_HEADERS, {**JSON_HEADERS, "Content-Length": "many"}, {**JSON_HEADERS, "Content-Length": "-1"}],
        ids=["missing", "not_a_number", "negative"],
    )
    def test_missing_content_length_is_length_required(
        self, initialized_api: ServerAddress, headers: dict[str, str]
    ) -> None:
        """本文の長さがない（数として読めない）と、411 の invalid_request を返す。"""
        response = _send_raw(initialized_api, "PUT", "/api/library", headers)

        _assert_failure(response, HTTPStatus.LENGTH_REQUIRED, "invalid_request")

    def test_too_large_content_length_is_payload_too_large(self, initialized_api: ServerAddress) -> None:
        """Content-Length が上限を超えていると、本文を読まずに、413 の invalid_request を返す。"""
        headers = {**JSON_HEADERS, "Content-Length": str(MAX_REQUEST_BODY_BYTES + 1)}

        response = _send_raw(initialized_api, "PUT", "/api/library", headers)

        _assert_failure(response, HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "invalid_request")


class TestUnstorableText:
    """絵文字の途中で切れた文字列（対になっていないサロゲート）を含む本文。データベースに書けないので、読む時点で断る。"""

    UNSTORABLE_BODY_CASES = pytest.mark.parametrize(
        ("method", "path", "make_body"),
        [
            (
                "PUT",
                "/api/library",
                lambda revision: {
                    "baseRevision": revision,
                    "library": {
                        "books": [{"bookId": "B-1", "title": UNPAIRED_SURROGATE_TEXT}],
                        "metadata": {"lastImportDate": None},
                    },
                },
            ),
            (
                "PUT",
                "/api/library",
                lambda revision: {
                    "baseRevision": revision,
                    "userData": {
                        "bookshelves": [],
                        "notes": {"B-zeta": {"memo": UNPAIRED_SURROGATE_TEXT}},
                        "seriesOverrides": {},
                    },
                },
            ),
            (
                "PUT",
                "/api/library",
                lambda revision: {
                    "baseRevision": revision,
                    "userData": {
                        "bookshelves": [],
                        "notes": {},
                        "seriesOverrides": {},
                        UNPAIRED_SURROGATE_TEXT: 1,
                    },
                },
            ),
            (
                "POST",
                "/api/import",
                lambda revision: {
                    "library": {
                        "books": [{"bookId": "B-1", "title": UNPAIRED_SURROGATE_TEXT}],
                        "metadata": {"lastImportDate": None},
                    },
                    "userData": {"bookshelves": [], "notes": {}, "seriesOverrides": {}},
                    "knownKindleBookIds": None,
                    "replaceExisting": True,
                },
            ),
            ("PUT", "/api/known-kindle-book-ids", lambda revision: {"bookIds": [UNPAIRED_SURROGATE_TEXT]}),
        ],
        ids=[
            "put_library_book_title",
            "put_library_note",
            "put_library_field_name",
            "post_import_book_title",
            "put_known_ids",
        ],
    )

    @UNSTORABLE_BODY_CASES
    def test_unpaired_surrogate_is_bad_request(
        self, initialized_api: ServerAddress, method: str, path: str, make_body: Callable[[str], Any]
    ) -> None:
        """対になっていないサロゲートを含む文字列がある本文は、400 の invalid_request を返す。"""
        body = make_body(_current_revision(initialized_api))

        response = _send_ascii_json(initialized_api, method, path, body)

        _assert_failure(response, HTTPStatus.BAD_REQUEST, "invalid_request")

    @UNSTORABLE_BODY_CASES
    def test_unpaired_surrogate_changes_nothing(
        self,
        initialized_api: ServerAddress,
        initialized_store: SqliteLibraryStore,
        sample_import: SnapshotImport,
        method: str,
        path: str,
        make_body: Callable[[str], Any],
    ) -> None:
        """断った本文は、蔵書・ユーザーデータ・確かめ済みの ID・版を変えない。"""
        revision_before = _current_revision(initialized_api)

        _send_ascii_json(initialized_api, method, path, make_body(revision_before))

        assert _load_snapshot(initialized_store) == sample_import.snapshot
        assert initialized_store.load_known_kindle_book_ids_or_none() == sample_import.known_kindle_book_ids
        assert _current_revision(initialized_api) == revision_before

    def test_server_keeps_saving_after_unpaired_surrogate(self, initialized_api: ServerAddress) -> None:
        """断った後も、同じ版を baseRevision にして、読める本文を保存できる。"""
        base_revision = _current_revision(initialized_api)
        _send_ascii_json(
            initialized_api,
            "PUT",
            "/api/library",
            {"baseRevision": base_revision, "library": _single_book_library_json(UNPAIRED_SURROGATE_TEXT)},
        )

        response = _send_json(
            initialized_api,
            "PUT",
            "/api/library",
            {"baseRevision": base_revision, "library": _single_book_library_json("B-readable")},
        )

        assert response.status == HTTPStatus.OK

    def test_paired_surrogates_are_saved_as_one_character(self, initialized_api: ServerAddress) -> None:
        """対になっているサロゲート（絵文字）は通り、1 つの文字として保存される。"""
        library = {"books": [{"bookId": "B-1", "title": EMOJI}], "metadata": {"lastImportDate": None}}

        response = _send_ascii_json(
            initialized_api,
            "PUT",
            "/api/library",
            {"baseRevision": _current_revision(initialized_api), "library": library},
        )

        assert response.status == HTTPStatus.OK
        assert _send(initialized_api, "GET", "/api/library").json()["library"] == library

    def test_integer_with_too_many_digits_changes_nothing(
        self, initialized_api: ServerAddress, initialized_store: SqliteLibraryStore, sample_import: SnapshotImport
    ) -> None:
        """桁が多すぎて読めない整数を含む本文は、400 で断り、保存されている内容を変えない。"""
        body = json.dumps(
            {
                "baseRevision": _current_revision(initialized_api),
                "library": {"books": [{"bookId": "B-1", "pages": 0}], "metadata": {"lastImportDate": None}},
            }
        ).replace('"pages": 0', '"pages": ' + "1" * TOO_MANY_DIGITS)

        response = _send(initialized_api, "PUT", "/api/library", body.encode("utf-8"), JSON_HEADERS)

        _assert_failure(response, HTTPStatus.BAD_REQUEST, "invalid_request")
        assert _load_snapshot(initialized_store) == sample_import.snapshot


class TestOrigin:
    """ほかのサイトのページからの要求を断ること（R-サーバー-3）。"""

    @pytest.mark.parametrize(
        "origin",
        ["http://evil.example", "http://127.0.0.1:1", "http://localhost.evil.example", "null"],
        ids=["other_host", "other_port", "lookalike_host", "opaque_origin"],
    )
    def test_get_with_other_origin_is_forbidden(self, initialized_api: ServerAddress, origin: str) -> None:
        """Origin が Host と違う読み込みは、403 の forbidden_origin を返す。"""
        response = _send(initialized_api, "GET", "/api/library", headers={"Origin": origin})

        _assert_failure(response, HTTPStatus.FORBIDDEN, "forbidden_origin")

    def test_write_with_other_origin_is_forbidden_and_not_saved(self, empty_api: ServerAddress) -> None:
        """Origin が Host と違う書き込みは、403 で断り、保存しない。"""
        response = _send_json(
            empty_api,
            "PUT",
            "/api/known-kindle-book-ids",
            {"bookIds": ["K-evil"]},
            {"Origin": "http://evil.example"},
        )

        _assert_failure(response, HTTPStatus.FORBIDDEN, "forbidden_origin")
        assert _send(empty_api, "GET", "/api/known-kindle-book-ids").json() == {"bookIds": None}

    def test_same_origin_is_accepted(self, empty_api: ServerAddress) -> None:
        """Origin が Host と同じなら通る。"""
        response = _send(empty_api, "GET", "/api/library", headers={"Origin": f"http://{empty_api.authority}"})

        assert response.status == HTTPStatus.OK

    def test_same_origin_write_is_accepted(self, empty_api: ServerAddress) -> None:
        """Origin が Host と同じ書き込みは通る（ブラウザは、同じサイトへの書き込みにも Origin を付ける）。"""
        response = _send_json(
            empty_api,
            "PUT",
            "/api/known-kindle-book-ids",
            {"bookIds": ["K-1"]},
            {"Origin": f"http://{empty_api.authority}"},
        )

        assert response.status == HTTPStatus.NO_CONTENT


class TestHost:
    """許していない名前で開かれた要求を断ること。"""

    @pytest.fixture
    def loopback_names_api(self, start_server: StartServer, store: SqliteLibraryStore) -> ServerAddress:
        """この PC の中からの名前（127.0.0.1、localhost、::1）を許した、まだ何も取り込んでいないサーバー。"""
        return start_server(store, LOOPBACK_HOST_NAMES)

    @pytest.fixture
    def initialized_loopback_names_api(
        self, start_server: StartServer, initialized_store: SqliteLibraryStore
    ) -> ServerAddress:
        """この PC の中からの名前を許した、取り込み済みのサーバー。"""
        return start_server(initialized_store, LOOPBACK_HOST_NAMES)

    ALLOWED_HOST_CASES = pytest.mark.parametrize(
        "host_template",
        ["127.0.0.1:{port}", "localhost:{port}", "[::1]:{port}", "LOCALHOST:{port}"],
        ids=["ipv4_address", "name", "ipv6_address", "upper_case_name"],
    )
    REJECTED_HOST_CASES = pytest.mark.parametrize(
        "host_template",
        [
            "evil.example:{port}",
            "localhost.evil.example:{port}",
            "127.0.0.1:1",
            "127.0.0.1",
            "localhost",
            "127.0.0.1:abc",
            "",
        ],
        ids=[
            "other_name",
            "lookalike_name",
            "other_port",
            "address_without_port",
            "name_without_port",
            "broken_port",
            "empty",
        ],
    )

    @ALLOWED_HOST_CASES
    def test_api_with_allowed_host_is_accepted(self, loopback_names_api: ServerAddress, host_template: str) -> None:
        """許した名前とポートの Host なら、API は今までどおり答える。"""
        host = host_template.format(port=loopback_names_api.port)

        response = _send_raw(loopback_names_api, "GET", "/api/library", host=host)

        assert response.status == HTTPStatus.OK
        assert response.json() == {"initialized": False}

    @ALLOWED_HOST_CASES
    def test_static_file_with_allowed_host_is_served(
        self, loopback_names_api: ServerAddress, host_template: str
    ) -> None:
        """許した名前とポートの Host なら、ファイルは今までどおり配る。"""
        host = host_template.format(port=loopback_names_api.port)

        response = _send_raw(loopback_names_api, "GET", "/index.html", host=host)

        assert response.status == HTTPStatus.OK
        assert response.body.decode("utf-8") == STATIC_FILE_CONTENT

    def test_head_with_allowed_host_is_accepted(self, loopback_names_api: ServerAddress) -> None:
        """許した名前の Host なら、ファイルへの HEAD は今までどおり通る。"""
        response = _send_raw(loopback_names_api, "HEAD", "/index.html", host=f"localhost:{loopback_names_api.port}")

        assert response.status == HTTPStatus.OK

    def test_same_origin_write_with_allowed_name_is_accepted(
        self, loopback_names_api: ServerAddress, store: SqliteLibraryStore
    ) -> None:
        """許した名前で開いたページからの書き込み（Origin が Host と同じ）は通り、保存される。"""
        host = f"localhost:{loopback_names_api.port}"

        response = _send_raw(
            loopback_names_api,
            "PUT",
            "/api/known-kindle-book-ids",
            {**JSON_HEADERS, "Origin": f"http://{host}"},
            json.dumps({"bookIds": ["K-1"]}).encode("utf-8"),
            host=host,
        )

        assert response.status == HTTPStatus.NO_CONTENT
        assert store.load_known_kindle_book_ids_or_none() == ("K-1",)

    @REJECTED_HOST_CASES
    def test_api_with_rejected_host_is_forbidden(
        self, initialized_loopback_names_api: ServerAddress, host_template: str
    ) -> None:
        """名前かポートが違う Host、形の壊れた Host の API の要求は、403 の forbidden_host を返す。"""
        host = host_template.format(port=initialized_loopback_names_api.port)

        response = _send_raw(initialized_loopback_names_api, "GET", "/api/library", host=host)

        _assert_failure(response, HTTPStatus.FORBIDDEN, "forbidden_host")

    @REJECTED_HOST_CASES
    def test_static_file_with_rejected_host_is_forbidden(
        self, loopback_names_api: ServerAddress, host_template: str
    ) -> None:
        """名前かポートが違う Host、形の壊れた Host には、ファイルを配らずに 403 を返す。"""
        host = host_template.format(port=loopback_names_api.port)

        response = _send_raw(loopback_names_api, "GET", "/index.html", host=host)

        assert response.status == HTTPStatus.FORBIDDEN
        assert STATIC_FILE_CONTENT not in response.body.decode("utf-8")

    @REJECTED_HOST_CASES
    def test_head_with_rejected_host_is_forbidden(self, loopback_names_api: ServerAddress, host_template: str) -> None:
        """名前かポートが違う Host、形の壊れた Host のファイルへの HEAD は、403 を返す。"""
        host = host_template.format(port=loopback_names_api.port)

        response = _send_raw(loopback_names_api, "HEAD", "/index.html", host=host)

        assert response.status == HTTPStatus.FORBIDDEN

    def test_name_not_passed_as_allowed_is_forbidden(self, empty_api: ServerAddress) -> None:
        """この PC を指す名前でも、サーバーに許す名前として渡していなければ断る。"""
        response = _send_raw(empty_api, "GET", "/api/library", host=f"localhost:{empty_api.port}")

        _assert_failure(response, HTTPStatus.FORBIDDEN, "forbidden_host")

    def test_api_failure_message_names_setting_that_allows_other_names(self, empty_api: ServerAddress) -> None:
        """API が Host を断るときの文は、ほかの名前で開けるようにする設定の名前を含む。"""
        response = _send_raw(empty_api, "GET", "/api/library", host=f"localhost:{empty_api.port}")

        assert ALLOWED_HOSTS_SETTING_NAME in response.json()["error"]["message"]

    def test_static_file_rejection_page_tells_name_and_setting_in_japanese(
        self, loopback_names_api: ServerAddress
    ) -> None:
        """許していない名前でページを開くと、断った名前と、足す設定の名前を書いた、日本語のページを返す。"""
        host = f"{FORBIDDEN_HOST_NAME}:{loopback_names_api.port}"

        response = _send_raw(loopback_names_api, "GET", "/", host=host)

        assert response.status == HTTPStatus.FORBIDDEN
        assert response.headers["Content-Type"] == "text/html; charset=utf-8"
        assert response.headers.get_all("Cache-Control") == ["no-store"]
        page = response.body.decode("utf-8")
        assert host in page
        assert ALLOWED_HOSTS_SETTING_NAME in page
        assert "起動し直して" in page

    def test_static_file_rejection_page_tells_port_mismatch(self, loopback_names_api: ServerAddress) -> None:
        """名前が合っていてポートが違うときのページは、ポートが違うことを伝え、名前を足すようには言わない。"""
        other_port = loopback_names_api.port + 1

        response = _send_raw(loopback_names_api, "GET", "/", host=f"localhost:{other_port}")

        assert response.status == HTTPStatus.FORBIDDEN
        page = response.body.decode("utf-8")
        assert "ポートが違います" in page
        assert f"ポート {loopback_names_api.port} " in page
        assert f"ポート {other_port} " in page
        assert ALLOWED_HOSTS_SETTING_NAME not in page

    def test_head_rejection_tells_page_type_and_length(self, loopback_names_api: ServerAddress) -> None:
        """断った HEAD の応答は、GET と同じページの種類と長さを伝える。"""
        host = f"{FORBIDDEN_HOST_NAME}:{loopback_names_api.port}"
        page_length = len(_send_raw(loopback_names_api, "GET", "/", host=host).body)

        response = _send_raw(loopback_names_api, "HEAD", "/", host=host)

        assert response.status == HTTPStatus.FORBIDDEN
        assert response.headers["Content-Type"] == "text/html; charset=utf-8"
        assert response.headers["Content-Length"] == str(page_length)
        assert response.headers.get_all("Cache-Control") == ["no-store"]

    def test_head_rejection_sends_no_body(self, loopback_names_api: ServerAddress) -> None:
        """断った HEAD の応答は、ヘッダーだけを送り、ページの本文は送らない。"""
        host = f"{FORBIDDEN_HOST_NAME}:{loopback_names_api.port}"

        received = _receive_raw_head_response(loopback_names_api, "/", host)

        headers, separator, body = received.partition(b"\r\n\r\n")
        assert headers.startswith(b"HTTP/1.0 403")
        assert separator != b""
        assert body == b""

    def test_html_in_host_is_not_interpreted_in_rejection_page(self, loopback_names_api: ServerAddress) -> None:
        """Host に HTML を入れても、断ったときのページでは、タグとしてではなく、%XX の形の文字として出る。"""
        host = f"<script>alert(1)</script>:{loopback_names_api.port}"

        response = _send_raw(loopback_names_api, "GET", "/", host=host)

        assert response.status == HTTPStatus.FORBIDDEN
        page = response.body.decode("utf-8")
        assert "<script>" not in page
        assert "%3Cscript%3Ealert%281%29%3C%2Fscript%3E" in page

    @pytest.mark.parametrize(
        ("method", "path"),
        [("GET", "/"), ("HEAD", "/"), ("GET", "/api/library")],
        ids=["page", "page_head", "api"],
    )
    def test_rejected_host_is_logged(
        self, loopback_names_api: ServerAddress, capsys: pytest.CaptureFixture[str], method: str, path: str
    ) -> None:
        """ページでも API でも、断ったときは、どの名前とポートで呼ばれたかを記録に残す。"""
        host = f"{FORBIDDEN_HOST_NAME}:{loopback_names_api.port}"

        response = _send_raw(loopback_names_api, method, path, host=host)

        assert response.status == HTTPStatus.FORBIDDEN
        assert f"Host={host}" in capsys.readouterr().err

    def test_allowed_host_is_not_logged_as_rejected(
        self, loopback_names_api: ServerAddress, capsys: pytest.CaptureFixture[str]
    ) -> None:
        """受け付けた要求では、断ったという記録を残さない。"""
        response = _send_raw(loopback_names_api, "GET", "/", host=f"localhost:{loopback_names_api.port}")

        assert response.status == HTTPStatus.OK
        assert "Host=" not in capsys.readouterr().err

    @pytest.mark.parametrize("path", ["/", "/api/library"], ids=["page", "api"])
    def test_control_characters_in_host_do_not_forge_log(
        self, loopback_names_api: ServerAddress, capsys: pytest.CaptureFixture[str], path: str
    ) -> None:
        """Host に、行の継ぎ足しの改行や端末への指示を入れても、記録に行を足せず、制御文字も残らない。"""
        host = f"{FORBIDDEN_HOST_NAME}{ESCAPE_CHARACTER}[2J:{loopback_names_api.port}\r\n\t{FORGED_LOG_LINE}"

        response = _send_raw(loopback_names_api, "GET", path, host=host)

        assert response.status == HTTPStatus.FORBIDDEN
        standard_error = capsys.readouterr().err
        assert f"Host={FORBIDDEN_HOST_NAME}%1B" in standard_error
        assert ESCAPE_CHARACTER not in standard_error
        assert all(not line.strip().startswith(FORGED_LOG_LINE) for line in standard_error.splitlines())

    def test_control_characters_in_host_do_not_break_rejection_page(self, loopback_names_api: ServerAddress) -> None:
        """Host に制御文字を入れても、断ったときのページは、制御文字のない、日本語のページのまま返る。"""
        host = f"{FORBIDDEN_HOST_NAME}{ESCAPE_CHARACTER}\x00:{loopback_names_api.port}"

        response = _send_raw(loopback_names_api, "GET", "/", host=host)

        assert response.status == HTTPStatus.FORBIDDEN
        assert response.headers["Content-Type"] == "text/html; charset=utf-8"
        page = response.body.decode("utf-8")
        assert ESCAPE_CHARACTER not in page
        assert "\x00" not in page
        assert f"{FORBIDDEN_HOST_NAME}%1B%00:{loopback_names_api.port}" in page
        assert page.rstrip().endswith("</html>")

    def test_api_failure_message_tells_port_mismatch(self, loopback_names_api: ServerAddress) -> None:
        """名前が合っていてポートが違うときの API の文は、両方のポートを伝え、名前を足すようには言わない。"""
        other_port = loopback_names_api.port + 1

        response = _send_raw(loopback_names_api, "GET", "/api/library", host=f"localhost:{other_port}")

        _assert_failure(response, HTTPStatus.FORBIDDEN, "forbidden_host")
        message = response.json()["error"]["message"]
        assert str(loopback_names_api.port) in message
        assert str(other_port) in message
        assert ALLOWED_HOSTS_SETTING_NAME not in message

    def test_api_without_host_header_is_forbidden(self, loopback_names_api: ServerAddress) -> None:
        """Host ヘッダーのない API の要求は、403 の forbidden_host を返す。"""
        response = _send_without_host(loopback_names_api, "GET", "/api/library")

        _assert_failure(response, HTTPStatus.FORBIDDEN, "forbidden_host")

    @pytest.mark.parametrize("method", ["GET", "HEAD"])
    def test_static_file_without_host_header_is_forbidden(self, loopback_names_api: ServerAddress, method: str) -> None:
        """Host ヘッダーのない要求には、ファイルを配らずに 403 を返す。"""
        response = _send_without_host(loopback_names_api, method, "/index.html")

        assert response.status == HTTPStatus.FORBIDDEN
        assert STATIC_FILE_CONTENT not in response.body.decode("utf-8")

    def test_origin_matching_forbidden_host_is_still_forbidden(
        self, initialized_loopback_names_api: ServerAddress
    ) -> None:
        """許していない名前のページからの要求は、Origin が Host と同じでも断る。"""
        host = f"{FORBIDDEN_HOST_NAME}:{initialized_loopback_names_api.port}"

        response = _send_raw(
            initialized_loopback_names_api, "GET", "/api/library", {"Origin": f"http://{host}"}, host=host
        )

        _assert_failure(response, HTTPStatus.FORBIDDEN, "forbidden_host")

    def test_save_with_forbidden_host_is_rejected_and_not_saved(
        self,
        initialized_loopback_names_api: ServerAddress,
        initialized_store: SqliteLibraryStore,
        sample_import: SnapshotImport,
    ) -> None:
        """許していない名前の Host からの保存は、403 で断り、データベースを変えない。"""
        host = f"{FORBIDDEN_HOST_NAME}:{initialized_loopback_names_api.port}"
        loaded = initialized_store.load_or_none()
        assert loaded is not None
        body = json.dumps(
            {"baseRevision": loaded.revision, "library": {"books": [], "metadata": {"lastImportDate": None}}}
        ).encode("utf-8")

        response = _send_raw(
            initialized_loopback_names_api,
            "PUT",
            "/api/library",
            {**JSON_HEADERS, "Origin": f"http://{host}"},
            body,
            host=host,
        )

        _assert_failure(response, HTTPStatus.FORBIDDEN, "forbidden_host")
        assert _load_snapshot(initialized_store) == sample_import.snapshot

    def test_import_with_forbidden_host_is_rejected_and_not_imported(
        self, loopback_names_api: ServerAddress, store: SqliteLibraryStore, import_body: dict[str, Any]
    ) -> None:
        """許していない名前の Host からの取り込みは、403 で断り、データベースは取り込み前のままになる。"""
        host = f"{FORBIDDEN_HOST_NAME}:{loopback_names_api.port}"

        response = _send_raw(
            loopback_names_api,
            "POST",
            "/api/import",
            {**JSON_HEADERS, "Origin": f"http://{host}"},
            json.dumps(import_body).encode("utf-8"),
            host=host,
        )

        _assert_failure(response, HTTPStatus.FORBIDDEN, "forbidden_host")
        assert store.load_or_none() is None


class TestRouting:
    """場所と方法の振り分け。"""

    @pytest.mark.parametrize(
        ("method", "path"),
        [("GET", "/api/unknown"), ("GET", "/api/"), ("GET", "/api/library/extra"), ("PUT", "/api/unknown")],
        ids=["get_unknown", "get_api_root", "get_below_known_path", "put_unknown"],
    )
    def test_unknown_api_path_is_not_found(self, empty_api: ServerAddress, method: str, path: str) -> None:
        """/api/ 以下の知らない場所は、404 の unknown_endpoint を JSON で返す。"""
        body = b"{}" if method != "GET" else None

        response = _send(empty_api, method, path, body, JSON_HEADERS if body is not None else None)

        _assert_failure(response, HTTPStatus.NOT_FOUND, "unknown_endpoint")

    @pytest.mark.parametrize(
        ("method", "path"),
        [
            ("POST", "/api/library"),
            ("GET", "/api/import"),
            ("PUT", "/api/import"),
            ("POST", "/api/known-kindle-book-ids"),
            ("GET", "/api/reading-fetch"),
            ("POST", "/api/reading-log"),
            ("DELETE", "/api/library"),
            ("PATCH", "/api/library"),
        ],
        ids=[
            "post_library",
            "get_import",
            "put_import",
            "post_known_ids",
            "get_reading_fetch",
            "post_reading_log",
            "delete_library",
            "patch_library",
        ],
    )
    def test_unsupported_method_is_method_not_allowed(
        self, empty_api: ServerAddress, method: str, path: str
    ) -> None:
        """その場所で受け付けていない方法は、405 の method_not_allowed を返す。"""
        body = b"{}" if method != "GET" else None

        response = _send(empty_api, method, path, body, JSON_HEADERS if body is not None else None)

        _assert_failure(response, HTTPStatus.METHOD_NOT_ALLOWED, "method_not_allowed")


class TestStoreFailure:
    """保存先が失敗したときの応答（R-サーバー-5）。"""

    @pytest.mark.parametrize(
        ("method", "path", "body"),
        [
            ("GET", "/api/library", None),
            (
                "PUT",
                "/api/library",
                {"baseRevision": UNISSUED_REVISION, "library": {"books": [], "metadata": {"lastImportDate": None}}},
            ),
            (
                "POST",
                "/api/import",
                {
                    "library": {"books": [], "metadata": {"lastImportDate": None}},
                    "userData": {"bookshelves": [], "notes": {}, "seriesOverrides": {}},
                    "knownKindleBookIds": None,
                    "replaceExisting": False,
                },
            ),
            ("GET", "/api/known-kindle-book-ids", None),
            ("PUT", "/api/known-kindle-book-ids", {"bookIds": []}),
        ],
        ids=["get_library", "put_library", "post_import", "get_known_ids", "put_known_ids"],
    )
    def test_database_failure_is_database_error(
        self, start_server: Callable[[LibraryStore], ServerAddress], method: str, path: str, body: Any
    ) -> None:
        """保存先がデータベースの失敗を投げると、500 の database_error を返す。"""
        failing_store: LibraryStore = RaisingLibraryStore(DatabaseAccessError("データベースを読み書きできません"))
        address = start_server(failing_store)

        response = _send(address, method, path) if body is None else _send_json(address, method, path, body)

        _assert_failure(response, HTTPStatus.INTERNAL_SERVER_ERROR, "database_error")

    @pytest.mark.parametrize(
        ("error", "status", "code"),
        [
            (InvalidStoredDataError("保存できない内容です"), HTTPStatus.BAD_REQUEST, "invalid_request"),
            (StoreNotInitializedError("まだ取り込んでいません"), HTTPStatus.CONFLICT, "not_initialized"),
            (StoreAlreadyInitializedError("取り込み済みです"), HTTPStatus.CONFLICT, "already_initialized"),
            (StoreConflictError("ほかから書き換えられています"), HTTPStatus.CONFLICT, "conflict"),
        ],
        ids=["invalid_stored_data", "not_initialized", "already_initialized", "conflict"],
    )
    def test_rejection_by_store_is_client_error(
        self,
        start_server: Callable[[LibraryStore], ServerAddress],
        error: Exception,
        status: HTTPStatus,
        code: str,
    ) -> None:
        """保存先が、要求を断る例外を投げると、その理由に応じた 400 か 409 を返す。"""
        rejecting_store: LibraryStore = RaisingLibraryStore(error)
        address = start_server(rejecting_store)

        response = _send(address, "GET", "/api/library")

        _assert_failure(response, status, code)

    @pytest.mark.parametrize(
        ("error", "detail"),
        [
            (DatabaseAccessError(DATABASE_FAILURE_DETAIL), DATABASE_FAILURE_DETAIL),
            (RuntimeError(INTERNAL_FAILURE_DETAIL), INTERNAL_FAILURE_DETAIL),
        ],
        ids=["database_error", "unexpected_error"],
    )
    def test_server_side_failure_is_written_to_stderr_with_traceback(
        self,
        start_server: Callable[[LibraryStore], ServerAddress],
        capsys: pytest.CaptureFixture[str],
        error: Exception,
        detail: str,
    ) -> None:
        """サーバーの側の失敗（500）は、画面を閉じた後でも原因を追えるように、例外の経路を標準エラーに出す。"""
        failing_store: LibraryStore = RaisingLibraryStore(error)
        address = start_server(failing_store)

        response = _send(address, "GET", "/api/library")

        standard_error = capsys.readouterr().err
        assert response.status == HTTPStatus.INTERNAL_SERVER_ERROR
        assert TRACEBACK_HEADER in standard_error
        assert type(error).__name__ in standard_error
        assert detail in standard_error

    @pytest.mark.parametrize(
        "error",
        [
            InvalidStoredDataError("保存できない内容です"),
            StoreNotInitializedError("まだ取り込んでいません"),
            StoreAlreadyInitializedError("取り込み済みです"),
            StoreConflictError("ほかから書き換えられています"),
        ],
        ids=["invalid_stored_data", "not_initialized", "already_initialized", "conflict"],
    )
    def test_rejection_by_store_writes_no_traceback(
        self,
        start_server: Callable[[LibraryStore], ServerAddress],
        capsys: pytest.CaptureFixture[str],
        error: Exception,
    ) -> None:
        """保存先が要求を断っただけ（400、409）のときは、例外の経路を標準エラーに出さない。"""
        rejecting_store: LibraryStore = RaisingLibraryStore(error)
        address = start_server(rejecting_store)

        _send(address, "GET", "/api/library")

        assert TRACEBACK_HEADER not in capsys.readouterr().err

    @pytest.mark.parametrize(
        ("method", "path", "body"),
        [
            ("PUT", "/api/library", {"library": {"books": [], "metadata": {"lastImportDate": None}}}),
            (
                "PUT",
                "/api/library",
                {"baseRevision": UNISSUED_REVISION, "library": {"books": [], "metadata": {"lastImportDate": None}}},
            ),
            ("POST", "/api/library", {}),
            ("PUT", "/api/unknown", {}),
        ],
        ids=["bad_request", "conflict", "method_not_allowed", "unknown_endpoint"],
    )
    def test_rejected_request_to_real_store_writes_no_traceback(
        self,
        initialized_api: ServerAddress,
        capsys: pytest.CaptureFixture[str],
        method: str,
        path: str,
        body: Any,
    ) -> None:
        """実際の保存先で、要求を断ったとき（4xx）も、例外の経路を標準エラーに出さない。"""
        response = _send_json(initialized_api, method, path, body)

        assert HTTPStatus.BAD_REQUEST <= response.status < HTTPStatus.INTERNAL_SERVER_ERROR
        assert TRACEBACK_HEADER not in capsys.readouterr().err

    def test_unexpected_failure_is_internal_error(self, start_server: Callable[[LibraryStore], ServerAddress]) -> None:
        """保存先が想定していない例外を投げると、500 の internal_error を返す。"""
        failing_store: LibraryStore = RaisingLibraryStore(RuntimeError(INTERNAL_FAILURE_DETAIL))
        address = start_server(failing_store)

        response = _send(address, "GET", "/api/library")

        _assert_failure(response, HTTPStatus.INTERNAL_SERVER_ERROR, "internal_error")

    def test_unexpected_failure_does_not_leak_internal_message(
        self, start_server: Callable[[LibraryStore], ServerAddress]
    ) -> None:
        """想定していない例外のメッセージは、応答に出さない。"""
        failing_store: LibraryStore = RaisingLibraryStore(RuntimeError(INTERNAL_FAILURE_DETAIL))
        address = start_server(failing_store)

        response = _send(address, "GET", "/api/library")

        assert INTERNAL_FAILURE_DETAIL not in response.body.decode("utf-8")

    def test_server_keeps_serving_after_unexpected_failure(
        self, start_server: Callable[[LibraryStore], ServerAddress]
    ) -> None:
        """想定していない失敗の後も、次の要求に答える。"""
        failing_store: LibraryStore = RaisingLibraryStore(RuntimeError(INTERNAL_FAILURE_DETAIL))
        address = start_server(failing_store)
        _send(address, "GET", "/api/library")

        response = _send(address, "GET", "/index.html")

        assert response.status == HTTPStatus.OK


class TestStaticFiles:
    """ファイルの配信。"""

    @pytest.mark.parametrize(
        ("path", "expected_content"),
        [("/index.html", STATIC_FILE_CONTENT), ("/", STATIC_FILE_CONTENT), ("/js/app.js", "export {};")],
        ids=["file", "folder_index", "file_in_subfolder"],
    )
    def test_file_under_static_root_is_served(
        self, empty_api: ServerAddress, path: str, expected_content: str
    ) -> None:
        """static_root の下のファイルを配る。"""
        response = _send(empty_api, "GET", path)

        assert response.status == HTTPStatus.OK
        assert response.body.decode("utf-8") == expected_content

    @pytest.mark.parametrize("method", ["GET", "HEAD"])
    def test_served_file_must_be_revalidated_before_reuse(self, empty_api: ServerAddress, method: str) -> None:
        """配るファイルには、ブラウザが使う前に毎回問い合わせるよう、`Cache-Control: no-cache` を付ける。"""
        response = _send(empty_api, method, "/js/app.js")

        assert response.status == HTTPStatus.OK
        assert response.headers["Cache-Control"] == "no-cache"

    def test_unchanged_file_is_not_sent_again(self, empty_api: ServerAddress) -> None:
        """前に受け取ったときから変わっていないファイルは、中身を送り直さずに 304 を返し、次も問い合わせさせる。"""
        last_modified = _send(empty_api, "GET", "/js/app.js").headers["Last-Modified"]

        response = _send(empty_api, "GET", "/js/app.js", headers={"If-Modified-Since": last_modified})

        assert response.status == HTTPStatus.NOT_MODIFIED
        assert response.body == b""
        assert response.headers["Cache-Control"] == "no-cache"

    def test_missing_file_response_must_be_revalidated(self, empty_api: ServerAddress) -> None:
        """ないファイルの 404 にも `Cache-Control: no-cache` を付け、後でファイルを置いたときに気づけるようにする。"""
        response = _send(empty_api, "GET", "/missing.html")

        assert response.status == HTTPStatus.NOT_FOUND
        assert response.headers.get_all("Cache-Control") == ["no-cache"]

    def test_api_response_is_only_not_stored(self, empty_api: ServerAddress) -> None:
        """API の応答の Cache-Control は、ファイル用の値を足さず、`no-store` だけにする。"""
        response = _send(empty_api, "GET", "/api/library")

        assert response.headers.get_all("Cache-Control") == ["no-store"]

    def test_missing_file_is_not_found(self, empty_api: ServerAddress) -> None:
        """ないファイルは 404 を返す。"""
        response = _send(empty_api, "GET", "/missing.html")

        assert response.status == HTTPStatus.NOT_FOUND

    @pytest.mark.parametrize(
        "path",
        ["/../secret.txt", "/%2e%2e/secret.txt", "/js/../../secret.txt", "/..%2fsecret.txt"],
        ids=["dot_dot", "encoded_dots", "from_subfolder", "encoded_slash"],
    )
    def test_file_above_static_root_is_not_served(self, empty_api: ServerAddress, path: str) -> None:
        """static_root より上のファイルは、場所をどう書いても配らない。"""
        response = _send_raw(empty_api, "GET", path)

        assert response.status == HTTPStatus.NOT_FOUND
        assert FILE_ABOVE_STATIC_ROOT_CONTENT not in response.body.decode("utf-8")

    @pytest.mark.parametrize("method", ["GET", "HEAD"])
    @pytest.mark.parametrize(
        "path",
        ["/.env", "/%2Eenv", "/.git/config", "/js/.hidden.js"],
        ids=["dot_file", "encoded_dot", "file_in_dot_folder", "dot_file_in_subfolder"],
    )
    def test_file_with_name_starting_with_dot_is_not_served(
        self, empty_api: ServerAddress, static_root: Path, method: str, path: str
    ) -> None:
        """`.` で始まる名前のファイル（秘密の値が入る `.env` など）は、あっても配らず、ないファイルと同じ 404 を返す。"""
        (static_root / ".env").write_text(HIDDEN_FILE_CONTENT, encoding="utf-8")
        (static_root / ".git").mkdir()
        (static_root / ".git" / "config").write_text(HIDDEN_FILE_CONTENT, encoding="utf-8")
        (static_root / "js" / ".hidden.js").write_text(HIDDEN_FILE_CONTENT, encoding="utf-8")

        response = _send_raw(empty_api, method, path)

        assert response.status == HTTPStatus.NOT_FOUND
        assert HIDDEN_FILE_CONTENT not in response.body.decode("utf-8")
        assert response.headers.get_all("Cache-Control") == ["no-cache"]

    def test_write_to_static_path_is_rejected_as_unknown_endpoint(
        self, empty_api: ServerAddress, static_root: Path
    ) -> None:
        """ファイルの場所への書き込みは、404 で断り、ファイルを書き換えない。"""
        response = _send_json(empty_api, "PUT", "/index.html", {"overwrite": True})

        _assert_failure(response, HTTPStatus.NOT_FOUND, "unknown_endpoint")
        assert (static_root / "index.html").read_text(encoding="utf-8") == STATIC_FILE_CONTENT
