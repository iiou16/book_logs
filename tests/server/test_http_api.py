"""HTTP の API とファイルの配信のテスト。空いているポートでサーバーを立てて、実際に要求を送る。"""

import http.client
import json
import socket
import threading
import urllib.error
import urllib.request
from collections.abc import Callable, Iterator, Mapping, Set
from dataclasses import dataclass
from http import HTTPStatus
from http.server import ThreadingHTTPServer
from pathlib import Path
from typing import Any, Protocol

import pytest

from server.adapters.sqlite_library_store import SqliteLibraryStore
from server.domain.errors import DatabaseAccessError
from server.domain.stored_data import SnapshotChanges, SnapshotImport, StoredSnapshot
from server.usecases.ports import LibraryStore
from server.web.http_handler import MAX_REQUEST_BODY_BYTES, create_request_handler_class

LOOPBACK_HOST = "127.0.0.1"
REQUEST_TIMEOUT_SECONDS = 10
SERVER_STOP_TIMEOUT_SECONDS = 10
SHUTDOWN_POLL_INTERVAL_SECONDS = 0.01
"""サーバーが、止める合図を見に行く間隔。既定の間隔のままだと、テストごとの後始末に時間がかかる。"""
JSON_HEADERS = {"Content-Type": "application/json"}
STATIC_FILE_CONTENT = "<!doctype html><title>本棚</title>"
FILE_ABOVE_STATIC_ROOT_CONTENT = "配ってはいけない中身"
INTERNAL_FAILURE_DETAIL = "internal-detail-that-must-not-leak"
ONLY_LOOPBACK_ADDRESS = frozenset({LOOPBACK_HOST})
LOOPBACK_HOST_NAMES = frozenset({LOOPBACK_HOST, "localhost", "::1"})
"""この PC の中から開くときの名前とアドレス。Host の確かめのテストで、サーバーに許す。"""
FORBIDDEN_HOST_NAME = "evil.example"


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

    def load_or_none(self) -> StoredSnapshot | None:
        raise self._error

    def save(self, changes: SnapshotChanges) -> None:
        raise self._error

    def import_snapshot(self, snapshot_import: SnapshotImport) -> None:
        raise self._error

    def load_known_kindle_book_ids_or_none(self) -> tuple[str, ...] | None:
        raise self._error

    def save_known_kindle_book_ids(self, book_ids: tuple[str, ...]) -> None:
        raise self._error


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
        """別スレッドでサーバーを立てる。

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
def start_server(static_root: Path) -> Iterator[StartServer]:
    """保存先を渡すと、別スレッドでサーバーを立てて待ち受け先を返す関数。テストの後で止める。"""
    running: list[tuple[ThreadingHTTPServer, threading.Thread]] = []

    def start(library_store: LibraryStore, allowed_host_names: Set[str] = ONLY_LOOPBACK_ADDRESS) -> ServerAddress:
        http_server = ThreadingHTTPServer(
            (LOOPBACK_HOST, 0), create_request_handler_class(library_store, static_root, allowed_host_names)
        )
        thread = threading.Thread(
            target=http_server.serve_forever, kwargs={"poll_interval": SHUTDOWN_POLL_INTERVAL_SECONDS}, daemon=True
        )
        thread.start()
        running.append((http_server, thread))
        return ServerAddress(host=LOOPBACK_HOST, port=http_server.server_address[1])

    yield start

    for http_server, thread in running:
        http_server.shutdown()
        http_server.server_close()
        thread.join(timeout=SERVER_STOP_TIMEOUT_SECONDS)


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

    def test_after_import_returns_library_and_user_data(
        self, initialized_api: ServerAddress, library_json: dict[str, Any], user_data_json: dict[str, Any]
    ) -> None:
        """取り込み後は、200 で、取り込んだ library と userData を返す。"""
        response = _send(initialized_api, "GET", "/api/library")

        assert response.status == HTTPStatus.OK
        assert response.json() == {"initialized": True, "library": library_json, "userData": user_data_json}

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

    def test_returns_no_content(self, initialized_api: ServerAddress, library_json: dict[str, Any]) -> None:
        """保存できたら、本文のない 204 を、キャッシュさせない指定で返す。"""
        response = _send_json(initialized_api, "PUT", "/api/library", {"library": library_json})

        assert response.status == HTTPStatus.NO_CONTENT
        assert response.body == b""
        assert response.headers["Cache-Control"] == "no-store"

    def test_library_only_is_saved_and_user_data_kept(
        self, initialized_api: ServerAddress, user_data_json: dict[str, Any]
    ) -> None:
        """library だけを送ると、蔵書が変わり、ユーザーデータは残る。"""
        new_library = {"books": [{"bookId": "B-only", "title": "1 冊だけ"}], "metadata": {"lastImportDate": None}}

        _send_json(initialized_api, "PUT", "/api/library", {"library": new_library})

        saved = _send(initialized_api, "GET", "/api/library").json()
        assert saved["library"] == new_library
        assert saved["userData"] == user_data_json

    def test_user_data_only_is_saved_and_library_kept(
        self, initialized_api: ServerAddress, library_json: dict[str, Any]
    ) -> None:
        """userData だけを送ると、ユーザーデータが変わり、蔵書は残る。"""
        new_user_data = {"bookshelves": [], "notes": {"B-zeta": {"memo": "書き換えた"}}, "seriesOverrides": {}}

        _send_json(initialized_api, "PUT", "/api/library", {"userData": new_user_data})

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
            {"library": library_json},
            {"Content-Type": "application/json; charset=utf-8"},
        )

        assert response.status == HTTPStatus.NO_CONTENT

    def test_before_import_is_conflict(self, empty_api: ServerAddress, library_json: dict[str, Any]) -> None:
        """取り込み前に呼ぶと、409 の not_initialized を返す。"""
        response = _send_json(empty_api, "PUT", "/api/library", {"library": library_json})

        _assert_failure(response, HTTPStatus.CONFLICT, "not_initialized")


class TestPostImport:
    """POST /api/import。"""

    def test_returns_no_content(self, empty_api: ServerAddress, import_body: dict[str, Any]) -> None:
        """取り込めたら、本文のない 204 を、キャッシュさせない指定で返す。"""
        response = _send_json(empty_api, "POST", "/api/import", import_body)

        assert response.status == HTTPStatus.NO_CONTENT
        assert response.body == b""
        assert response.headers["Cache-Control"] == "no-store"

    def test_imported_data_is_readable(self, empty_api: ServerAddress, import_body: dict[str, Any]) -> None:
        """取り込んだ蔵書とユーザーデータを、読み込みの API で読める。"""
        _send_json(empty_api, "POST", "/api/import", import_body)

        saved = _send(empty_api, "GET", "/api/library").json()
        assert saved == {
            "initialized": True,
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
        """取り込み済みでも replaceExisting が true なら、204 で中身が置き換わる。"""
        import_body["replaceExisting"] = True
        import_body["library"] = {"books": [], "metadata": {"lastImportDate": None}}
        import_body["knownKindleBookIds"] = None

        response = _send_json(initialized_api, "POST", "/api/import", import_body)

        assert response.status == HTTPStatus.NO_CONTENT
        assert _send(initialized_api, "GET", "/api/library").json()["library"] == import_body["library"]
        assert _send(initialized_api, "GET", "/api/known-kindle-book-ids").json() == {"bookIds": None}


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

    def test_put_then_get_returns_saved_ids(self, empty_api: ServerAddress) -> None:
        """保存した ID を、保存した順のまま読める。"""
        _send_json(empty_api, "PUT", "/api/known-kindle-book-ids", {"bookIds": ["K-3", "K-1"]})

        assert _send(empty_api, "GET", "/api/known-kindle-book-ids").json() == {"bookIds": ["K-3", "K-1"]}

    def test_put_empty_then_get_returns_empty_array(self, empty_api: ServerAddress) -> None:
        """空の配列を保存した後は、null ではなく空の配列を返す。"""
        _send_json(empty_api, "PUT", "/api/known-kindle-book-ids", {"bookIds": []})

        assert _send(empty_api, "GET", "/api/known-kindle-book-ids").json() == {"bookIds": []}


class TestInvalidRequest:
    """本文や要求の形が違うときの応答（R-サーバー-5）。"""

    @pytest.mark.parametrize(
        "body",
        [b"{not json", b"", b"\xff\xfe\x00", b'{"library": NaN}', b'{"library": 1e999}'],
        ids=["broken_json", "empty_body", "not_utf8", "nan_constant", "number_out_of_range"],
    )
    def test_unreadable_body_is_bad_request(self, initialized_api: ServerAddress, body: bytes) -> None:
        """本文を JSON として読めないと、400 の invalid_request を返す。"""
        response = _send(initialized_api, "PUT", "/api/library", body, JSON_HEADERS)

        _assert_failure(response, HTTPStatus.BAD_REQUEST, "invalid_request")

    @pytest.mark.parametrize(
        ("method", "path", "body"),
        [
            ("PUT", "/api/library", {}),
            ("PUT", "/api/library", {"library": {"books": []}}),
            ("PUT", "/api/library", {"library": {"books": [], "metadata": {"lastImportDate": None}}, "extra": 1}),
            (
                "PUT",
                "/api/library",
                {"library": {"books": [{"bookId": "B-1"}, {"bookId": "B-1"}], "metadata": {"lastImportDate": None}}},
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
            "post_import_missing_fields",
            "put_known_ids_duplicated",
            "put_known_ids_null",
        ],
    )
    def test_wrong_shape_is_bad_request(
        self, initialized_api: ServerAddress, method: str, path: str, body: Any
    ) -> None:
        """本文の形が違う、本の ID が重なる、などは、400 の invalid_request を返す。"""
        response = _send_json(initialized_api, method, path, body)

        _assert_failure(response, HTTPStatus.BAD_REQUEST, "invalid_request")

    def test_rejected_body_changes_nothing(
        self, initialized_api: ServerAddress, library_json: dict[str, Any], user_data_json: dict[str, Any]
    ) -> None:
        """断った本文は、保存されている内容を変えない。"""
        library_json["books"].append({"bookId": "B-zeta"})

        _send_json(initialized_api, "PUT", "/api/library", {"library": library_json, "userData": user_data_json})

        saved_book_ids = [
            book["bookId"] for book in _send(initialized_api, "GET", "/api/library").json()["library"]["books"]
        ]
        assert saved_book_ids == ["B-zeta", "B-alpha", "B-mid"]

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
        body = json.dumps({"library": {"books": [], "metadata": {"lastImportDate": None}}}).encode("utf-8")

        response = _send_raw(
            initialized_loopback_names_api,
            "PUT",
            "/api/library",
            {**JSON_HEADERS, "Origin": f"http://{host}"},
            body,
            host=host,
        )

        _assert_failure(response, HTTPStatus.FORBIDDEN, "forbidden_host")
        assert initialized_store.load_or_none() == sample_import.snapshot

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
            ("DELETE", "/api/library"),
            ("PATCH", "/api/library"),
        ],
        ids=["post_library", "get_import", "put_import", "post_known_ids", "delete_library", "patch_library"],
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
            ("PUT", "/api/library", {"library": {"books": [], "metadata": {"lastImportDate": None}}}),
            ("GET", "/api/known-kindle-book-ids", None),
            ("PUT", "/api/known-kindle-book-ids", {"bookIds": []}),
        ],
        ids=["get_library", "put_library", "get_known_ids", "put_known_ids"],
    )
    def test_database_failure_is_database_error(
        self, start_server: Callable[[LibraryStore], ServerAddress], method: str, path: str, body: Any
    ) -> None:
        """保存先がデータベースの失敗を投げると、500 の database_error を返す。"""
        failing_store: LibraryStore = RaisingLibraryStore(DatabaseAccessError("データベースを読み書きできません"))
        address = start_server(failing_store)

        response = _send(address, method, path) if body is None else _send_json(address, method, path, body)

        _assert_failure(response, HTTPStatus.INTERNAL_SERVER_ERROR, "database_error")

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

    def test_write_to_static_path_is_rejected_as_unknown_endpoint(
        self, empty_api: ServerAddress, static_root: Path
    ) -> None:
        """ファイルの場所への書き込みは、404 で断り、ファイルを書き換えない。"""
        response = _send_json(empty_api, "PUT", "/index.html", {"overwrite": True})

        _assert_failure(response, HTTPStatus.NOT_FOUND, "unknown_endpoint")
        assert (static_root / "index.html").read_text(encoding="utf-8") == STATIC_FILE_CONTENT
