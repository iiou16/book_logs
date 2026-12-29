"""HTTP の要求を受け付ける。/api/ 以下は保存の API、それ以外はファイルの配信。"""

import sys
import traceback
from collections.abc import Callable, Set
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from server.adapters.json_payload import (
    known_kindle_book_ids_to_json,
    loaded_snapshot_to_json,
    parse_known_kindle_book_ids_body,
    parse_snapshot_changes,
    parse_snapshot_import,
    revision_to_json,
)
from server.adapters.json_text import JsonTextError, parse_json_text, to_json_text
from server.domain.errors import (
    DatabaseAccessError,
    InvalidStoredDataError,
    StoreAlreadyInitializedError,
    StoreConflictError,
    StoreNotInitializedError,
)
from server.usecases.ports import LibraryStore
from server.web.host_check import (
    ALLOWED_HOSTS_SETTING_NAME,
    HostCheck,
    check_host,
    forbidden_host_log_text,
    forbidden_host_page,
)

API_PATH_PREFIX = "/api/"
LIBRARY_PATH = "/api/library"
IMPORT_PATH = "/api/import"
KNOWN_KINDLE_BOOK_IDS_PATH = "/api/known-kindle-book-ids"

JSON_CONTENT_TYPE = "application/json"
HTML_CONTENT_TYPE = "text/html"

MAX_REQUEST_BODY_BYTES = 64 * 1024 * 1024
"""受け付ける本文の大きさの上限。数万冊の蔵書でも数 MiB なので、それより十分に大きくしてある。"""

INVALID_REQUEST = "invalid_request"


class ApiFailure(Exception):
    """API の要求を断ることを表す。応答の状態コードと、本文に入れる内容を持つ。

    Attributes:
        status: 応答の状態コード。
        code: 失敗の種類を表す、決まった文字列。
        message: 利用者に見せられる、失敗の理由。
    """

    def __init__(self, status: HTTPStatus, code: str, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def _to_api_failure(error: Exception) -> ApiFailure | None:
    """保存の処理が投げた例外を、応答の内容に変える。想定していない例外なら None。"""
    if isinstance(error, InvalidStoredDataError):
        return ApiFailure(HTTPStatus.BAD_REQUEST, INVALID_REQUEST, str(error))
    if isinstance(error, StoreNotInitializedError):
        return ApiFailure(HTTPStatus.CONFLICT, "not_initialized", str(error))
    if isinstance(error, StoreAlreadyInitializedError):
        return ApiFailure(HTTPStatus.CONFLICT, "already_initialized", str(error))
    if isinstance(error, StoreConflictError):
        return ApiFailure(HTTPStatus.CONFLICT, "conflict", str(error))
    if isinstance(error, DatabaseAccessError):
        return ApiFailure(HTTPStatus.INTERNAL_SERVER_ERROR, "database_error", str(error))
    return None


class BookLogRequestHandler(SimpleHTTPRequestHandler):
    """ファイルの配信に、保存の API を足した要求の受け付け。

    `create_request_handler_class` が作る子クラスを使うこと。このクラスは保存先を持たない。
    """

    store: LibraryStore
    allowed_host_names: Set[str]

    def do_GET(self) -> None:  # noqa: N802 - 親クラスが決めている名前
        """GET の要求を受ける。/api/ 以下は API、それ以外はファイルを返す。"""
        if self._is_api_request():
            self._handle_api("GET")
            return
        host_check = self._check_host_and_log_rejection()
        if host_check.is_allowed:
            super().do_GET()
        else:
            self._send_forbidden_host_page(host_check, include_body=True)

    def do_HEAD(self) -> None:  # noqa: N802 - 親クラスが決めている名前
        """HEAD の要求を受ける。ファイルの配信だけが受け付ける。"""
        host_check = self._check_host_and_log_rejection()
        if host_check.is_allowed:
            super().do_HEAD()
        else:
            self._send_forbidden_host_page(host_check, include_body=False)

    def do_PUT(self) -> None:  # noqa: N802 - 親クラスが決めている名前
        """PUT の要求を受ける。API だけが受け付ける。"""
        self._handle_api("PUT")

    def do_POST(self) -> None:  # noqa: N802 - 親クラスが決めている名前
        """POST の要求を受ける。API だけが受け付ける。"""
        self._handle_api("POST")

    def do_DELETE(self) -> None:  # noqa: N802 - 親クラスが決めている名前
        """DELETE の要求を受ける。受け付けている場所はないので、JSON の失敗を返す。"""
        self._handle_api("DELETE")

    def do_PATCH(self) -> None:  # noqa: N802 - 親クラスが決めている名前
        """PATCH の要求を受ける。受け付けている場所はないので、JSON の失敗を返す。"""
        self._handle_api("PATCH")

    def _request_path(self) -> str:
        return urlsplit(self.path).path

    def _is_api_request(self) -> bool:
        return self._request_path().startswith(API_PATH_PREFIX)

    def _handle_api(self, method: str) -> None:
        """API の要求を処理し、結果か失敗を JSON で返す。"""
        try:
            response_body = self._dispatch_api(method)
        except ApiFailure as failure:
            self._send_failure(failure)
            return
        except Exception as error:  # noqa: BLE001 - 要求ごとの最外層。どの失敗も、応答にして返す
            failure = _to_api_failure(error)
            if failure is None or failure.status >= HTTPStatus.INTERNAL_SERVER_ERROR:
                # サーバーの側の失敗は、画面を閉じた後でも原因を追えるように、端末へ出す
                traceback.print_exc(file=sys.stderr)
            if failure is None:
                # 想定していない失敗は、利用者には内部の事情を見せない
                failure = ApiFailure(
                    HTTPStatus.INTERNAL_SERVER_ERROR, "internal_error", "サーバーの中で、想定していない失敗が起きました"
                )
            self._send_failure(failure)
            return
        if response_body is None:
            self._send_empty(HTTPStatus.NO_CONTENT)
        else:
            self._send_json(HTTPStatus.OK, response_body)

    def _dispatch_api(self, method: str) -> dict[str, Any] | None:
        """要求の場所と方法から処理を選び、実行する。

        Returns:
            応答の本文にする値。本文のない応答なら None。

        Raises:
            ApiFailure: 要求を断るとき。
        """
        host_check = self._check_host_and_log_rejection()
        if not host_check.is_allowed:
            raise ApiFailure(
                HTTPStatus.FORBIDDEN,
                "forbidden_host",
                "このサーバーを開くときの名前ではない名前で呼ばれました。"
                f"ほかの名前で開くなら、.env の {ALLOWED_HOSTS_SETTING_NAME} にその名前を書いてください",
            )
        self._assert_same_origin()
        handlers: dict[str, dict[str, Callable[[], dict[str, Any] | None]]] = {
            LIBRARY_PATH: {"GET": self._get_library, "PUT": self._put_library},
            IMPORT_PATH: {"POST": self._post_import},
            KNOWN_KINDLE_BOOK_IDS_PATH: {
                "GET": self._get_known_kindle_book_ids,
                "PUT": self._put_known_kindle_book_ids,
            },
        }
        path = self._request_path()
        if path not in handlers:
            raise ApiFailure(HTTPStatus.NOT_FOUND, "unknown_endpoint", f"この場所に API はありません: {path}")
        if method not in handlers[path]:
            raise ApiFailure(
                HTTPStatus.METHOD_NOT_ALLOWED, "method_not_allowed", f"{path} は {method} を受け付けていません"
            )
        return handlers[path][method]()

    def _get_library(self) -> dict[str, Any]:
        return loaded_snapshot_to_json(self.store.load_or_none())

    def _put_library(self) -> dict[str, Any]:
        return revision_to_json(self.store.save(parse_snapshot_changes(self._read_json_body())))

    def _post_import(self) -> dict[str, Any]:
        return revision_to_json(self.store.import_snapshot(parse_snapshot_import(self._read_json_body())))

    def _get_known_kindle_book_ids(self) -> dict[str, Any]:
        return known_kindle_book_ids_to_json(self.store.load_known_kindle_book_ids_or_none())

    def _put_known_kindle_book_ids(self) -> None:
        self.store.save_known_kindle_book_ids(parse_known_kindle_book_ids_body(self._read_json_body()))

    def _check_host_and_log_rejection(self) -> HostCheck:
        """要求の Host を確かめる。受け付けない Host なら、サーバーの記録に残す。

        記録を読めば、どの名前を許せばよいかが分かるように、API でもファイルの配信でも、ここで残す。

        Returns:
            確かめた結果。受け付けない結果のときは、呼び出し元が要求を断ること。
        """
        host_check = check_host(self.headers["Host"], self.allowed_host_names, self.server.server_address[1])
        if not host_check.is_allowed:
            self.log_message(
                "許していない名前かポートで開かれたので、断りました: Host=%s", forbidden_host_log_text(host_check)
            )
        return host_check

    def _send_forbidden_host_page(self, host_check: HostCheck, *, include_body: bool) -> None:
        """Host を断った理由と直し方のページを、403 で返す。

        Args:
            host_check: 断った Host を確かめた結果。
            include_body: 本文を送るか。HEAD の応答なら False。
        """
        encoded = forbidden_host_page(host_check).encode("utf-8")
        self.send_response(HTTPStatus.FORBIDDEN)
        self.send_header("Content-Type", f"{HTML_CONTENT_TYPE}; charset=utf-8")
        self.send_header("Content-Length", str(len(encoded)))
        # 設定を直した後に開き直したとき、断ったときのページが残らないようにする
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if include_body:
            self.wfile.write(encoded)

    def _assert_same_origin(self) -> None:
        """ほかのサイトのページからの要求を断る。

        ブラウザは、ページが別のサイトへ送る要求に、ページの出どころを Origin として付ける。
        このサーバーのページからの要求なら、Origin は要求の Host と同じになる。

        Raises:
            ApiFailure: Origin があり、要求の Host と違うとき。
        """
        origin = self.headers["Origin"]
        if origin is None:
            return
        if urlsplit(origin).netloc != self.headers["Host"]:
            raise ApiFailure(HTTPStatus.FORBIDDEN, "forbidden_origin", "ほかのサイトからの要求は受け付けません")

    def _read_json_body(self) -> Any:
        """要求の本文を JSON として読む。

        Raises:
            ApiFailure: Content-Type が JSON でないとき、長さがないか大きすぎるとき、JSON として読めないとき。
        """
        # ほかのサイトのページが、確かめの要求（preflight）なしに送れる本文の種類を受け付けないために確かめる
        if self.headers.get_content_type() != JSON_CONTENT_TYPE:
            raise ApiFailure(
                HTTPStatus.UNSUPPORTED_MEDIA_TYPE, INVALID_REQUEST, f"Content-Type を {JSON_CONTENT_TYPE} にしてください"
            )
        length_text = self.headers["Content-Length"]
        if length_text is None or not length_text.isdecimal():
            raise ApiFailure(HTTPStatus.LENGTH_REQUIRED, INVALID_REQUEST, "Content-Length がありません")
        length = int(length_text)
        if length > MAX_REQUEST_BODY_BYTES:
            raise ApiFailure(
                HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
                INVALID_REQUEST,
                f"本文が大きすぎます（{length} バイト。上限は {MAX_REQUEST_BODY_BYTES} バイト）",
            )
        try:
            return parse_json_text(self.rfile.read(length).decode("utf-8"))
        except (UnicodeDecodeError, JsonTextError) as error:
            # どちらも「本文を JSON として読めない」という同じ失敗として返す
            raise ApiFailure(
                HTTPStatus.BAD_REQUEST, INVALID_REQUEST, f"本文を JSON として読めません: {error}"
            ) from error

    def _send_failure(self, failure: ApiFailure) -> None:
        self._send_json(failure.status, {"error": {"code": failure.code, "message": failure.message}})

    def _send_json(self, status: HTTPStatus, body: dict[str, Any]) -> None:
        encoded = to_json_text(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", f"{JSON_CONTENT_TYPE}; charset=utf-8")
        self.send_header("Content-Length", str(len(encoded)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(encoded)

    def _send_empty(self, status: HTTPStatus) -> None:
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()


def create_request_handler_class(
    store: LibraryStore, static_root: Path, allowed_host_names: Set[str]
) -> type[BookLogRequestHandler]:
    """保存先と、配るファイルの置き場所を決めた、要求の受け付けのクラスを作る。

    Args:
        store: API が読み書きする保存先。
        static_root: 配るファイルの置き場所。このフォルダより上のファイルは配らない。
        allowed_host_names: このサーバーを開くときに使ってよい名前とアドレス（小文字。IPv6 は角かっこなし）。
            要求の Host がこれ以外の名前なら断る。

    Returns:
        `http.server` のサーバーに渡すクラス。
    """

    class ConfiguredRequestHandler(BookLogRequestHandler):
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            super().__init__(*args, directory=str(static_root), **kwargs)

    ConfiguredRequestHandler.store = store
    ConfiguredRequestHandler.allowed_host_names = allowed_host_names
    return ConfiguredRequestHandler
