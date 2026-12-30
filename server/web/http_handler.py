"""HTTP の要求を受け付ける。/api/ 以下は保存と、Kindle からの取得と、読んだ位置の控えの API、それ以外はファイルの配信。"""

import ipaddress
import sys
import traceback
from collections.abc import Callable, Set
from dataclasses import dataclass
from datetime import datetime
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlsplit

from server.adapters.json_payload import (
    kindle_fetch_result_to_json,
    known_kindle_book_ids_to_json,
    loaded_snapshot_to_json,
    parse_known_kindle_book_ids_body,
    parse_snapshot_changes,
    parse_snapshot_import,
    reading_log_files_to_json,
    revision_to_json,
)
from server.adapters.json_text import JsonTextError, parse_json_text, to_json_text
from server.domain.errors import (
    DatabaseAccessError,
    InvalidStoredDataError,
    KindleFetchInProgressError,
    KindleFetchLaunchError,
    KindleFetchLockUnavailableError,
    KindleFetchTooSoonError,
    ReadingLogAccessError,
    ReadingLogFolderNotFoundError,
    StoreAlreadyInitializedError,
    StoreConflictError,
    StoreNotInitializedError,
)
from server.domain.kindle_fetch_kind import KindleFetchKind
from server.usecases.kindle_fetch import KindleFetchService
from server.usecases.ports import LibraryStore
from server.usecases.reading_log import ReadingLogService
from server.web.host_check import (
    HostCheck,
    check_host,
    forbidden_host_api_message,
    forbidden_host_log_text,
    forbidden_host_page,
)

API_PATH_PREFIX = "/api/"
HIDDEN_NAME_PREFIX = "."
"""配らないファイルとフォルダの、名前の始まり（`.env`、`.git` など）。"""
LIBRARY_PATH = "/api/library"
IMPORT_PATH = "/api/import"
KNOWN_KINDLE_BOOK_IDS_PATH = "/api/known-kindle-book-ids"
KINDLE_FETCH_PATH = "/api/kindle-fetch"
READING_FETCH_PATH = "/api/reading-fetch"
READING_LOG_PATH = "/api/reading-log"

JSON_CONTENT_TYPE = "application/json"
HTML_CONTENT_TYPE = "text/html"
STATIC_FILE_CACHE_CONTROL = "no-cache"
"""配るファイルに付ける Cache-Control。

何も付けないと、ブラウザは、長く変わっていないファイルを、問い合わせずに使い回す。
ファイルを更新した後も、古い画面のままになる。no-cache なら、使う前に毎回、変わっていないかを問い合わせる。
変わっていなければ中身は送り直さないので、no-store のように毎回すべてを読み込むことにはならない。
"""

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


@dataclass(frozen=True)
class ApiServices:
    """API が使う処理。

    Attributes:
        store: 蔵書・ユーザーデータ・確かめ済みの Kindle の本の ID の保存先。
        kindle_fetch: Kindle の本の一覧と、読書の記録の取得。
        reading_log: 読んだ位置の控えのフォルダの読み取り。
        get_now: 今の日時を、タイムゾーンつきで返す関数。取得を始めた日時を、画面に伝えるのに使う。
    """

    store: LibraryStore
    kindle_fetch: KindleFetchService
    reading_log: ReadingLogService
    get_now: Callable[[], datetime]


def is_loopback_address(address: str) -> bool:
    """アドレスが、この PC 自身を指すかを返す。

    Args:
        address: IPv4 か IPv6 のアドレス。IPv6 の形で書いた IPv4（`::ffff:127.0.0.1`）も受け付ける。

    Returns:
        この PC 自身を指すアドレス（`127.0.0.1`、`::1` など）なら True。

    Raises:
        ValueError: アドレスとして読めないとき。
    """
    parsed = ipaddress.ip_address(address)
    if isinstance(parsed, ipaddress.IPv6Address) and parsed.ipv4_mapped is not None:
        return parsed.ipv4_mapped.is_loopback
    return parsed.is_loopback


def is_local_client(client_address: str, server_side_address: str) -> bool:
    """要求が、この PC の中から届いたかを返す。

    Args:
        client_address: 接続元のアドレス。
        server_side_address: その接続を受けた、この PC の側のアドレス。

    Returns:
        接続元が、この PC 自身を指すアドレスか、接続を受けたアドレスと同じなら True。
        この PC のページを LAN のアドレスで開くと、接続元は、接続を受けたのと同じ LAN のアドレスになる。

    Raises:
        ValueError: 接続元が、アドレスとして読めないとき。
    """
    return client_address == server_side_address or is_loopback_address(client_address)


def _require_local_client(client_address: str, server_side_address: str, kind: KindleFetchKind) -> None:
    """取得の求めが、この PC の中から届いたことを確かめる。

    Args:
        client_address: 接続元のアドレス。
        server_side_address: その接続を受けた、この PC の側のアドレス。
        kind: 求められた取得。断る理由の文に使う。

    Raises:
        ApiFailure: 要求が、この PC の外の端末から届いたとき。
    """
    if not is_local_client(client_address, server_side_address):
        raise ApiFailure(
            HTTPStatus.FORBIDDEN,
            "forbidden_remote_client",
            f"{kind.label}の取得は、サーバーを動かしている PC で開いたページからだけ始められます",
        )


def _to_api_failure(error: Exception) -> ApiFailure | None:
    """API の処理が投げた例外を、応答の内容に変える。想定していない例外なら None。"""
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
    if isinstance(error, KindleFetchInProgressError):
        return ApiFailure(HTTPStatus.CONFLICT, "kindle_fetch_in_progress", str(error))
    if isinstance(error, KindleFetchTooSoonError):
        return ApiFailure(HTTPStatus.TOO_MANY_REQUESTS, "kindle_fetch_too_soon", str(error))
    if isinstance(error, KindleFetchLaunchError):
        return ApiFailure(HTTPStatus.INTERNAL_SERVER_ERROR, "kindle_fetch_launch_error", str(error))
    if isinstance(error, KindleFetchLockUnavailableError):
        return ApiFailure(HTTPStatus.INTERNAL_SERVER_ERROR, "kindle_fetch_lock_unavailable", str(error))
    if isinstance(error, ReadingLogFolderNotFoundError):
        return ApiFailure(HTTPStatus.NOT_FOUND, "reading_log_not_found", str(error))
    if isinstance(error, ReadingLogAccessError):
        return ApiFailure(HTTPStatus.INTERNAL_SERVER_ERROR, "reading_log_error", str(error))
    return None


class BookLogRequestHandler(SimpleHTTPRequestHandler):
    """ファイルの配信に、API を足した要求の受け付け。

    `create_request_handler_class` が作る子クラスを使うこと。このクラスは、API が使う処理を持たない。
    """

    services: ApiServices
    allowed_host_names: Set[str]
    _is_serving_static_file: bool = False

    def end_headers(self) -> None:
        """ヘッダーを送り終える。ファイルの配信の応答には、使う前に問い合わせさせる Cache-Control を足す。

        ファイルの配信では、親クラスがヘッダーの組み立てから送り終えるまでを行うので、足せる場所はここになる。
        """
        if self._is_serving_static_file:
            self.send_header("Cache-Control", STATIC_FILE_CACHE_CONTROL)
        super().end_headers()

    def do_GET(self) -> None:  # noqa: N802 - 親クラスが決めている名前
        """GET の要求を受ける。/api/ 以下は API、それ以外はファイルを返す。"""
        if self._is_api_request():
            self._handle_api("GET")
            return
        host_check = self._check_host_and_log_rejection()
        if host_check.is_allowed:
            self._serve_static_file(self._hidden_file_not_found if self._is_hidden_file_request() else super().do_GET)
        else:
            self._send_forbidden_host_page(host_check, include_body=True)

    def do_HEAD(self) -> None:  # noqa: N802 - 親クラスが決めている名前
        """HEAD の要求を受ける。ファイルの配信だけが受け付ける。"""
        host_check = self._check_host_and_log_rejection()
        if host_check.is_allowed:
            self._serve_static_file(self._hidden_file_not_found if self._is_hidden_file_request() else super().do_HEAD)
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

    def _serve_static_file(self, serve: Callable[[], None]) -> None:
        """ファイルの配信の処理を呼び、その応答（304 と、ファイルがないときの 404 も）に Cache-Control を付ける。

        Args:
            serve: 応答を返す処理。親クラスの `do_GET` か `do_HEAD`、または `_hidden_file_not_found`。
        """
        self._is_serving_static_file = True
        try:
            serve()
        finally:
            self._is_serving_static_file = False

    def _request_path(self) -> str:
        return urlsplit(self.path).path

    def _is_hidden_file_request(self) -> bool:
        """求められた場所に、`.` で始まる名前（`.env`、`.git` など）が含まれるかを返す。

        配る元のフォルダには、設定のファイル（秘密の値が入る）や、Git の管理の情報がある。アプリは、それらを読まないので、配らない。
        """
        return any(part.startswith(HIDDEN_NAME_PREFIX) for part in unquote(self._request_path()).split("/"))

    def _hidden_file_not_found(self) -> None:
        """`.` で始まる名前のファイルは、あるかどうかも教えずに、ないファイルと同じ 404 を返す。"""
        self.send_error(HTTPStatus.NOT_FOUND, "File not found")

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
            raise ApiFailure(HTTPStatus.FORBIDDEN, "forbidden_host", forbidden_host_api_message(host_check))
        self._assert_same_origin()
        handlers: dict[str, dict[str, Callable[[], dict[str, Any] | None]]] = {
            LIBRARY_PATH: {"GET": self._get_library, "PUT": self._put_library},
            IMPORT_PATH: {"POST": self._post_import},
            KNOWN_KINDLE_BOOK_IDS_PATH: {
                "GET": self._get_known_kindle_book_ids,
                "PUT": self._put_known_kindle_book_ids,
            },
            KINDLE_FETCH_PATH: {"POST": self._post_kindle_fetch},
            READING_FETCH_PATH: {"POST": self._post_reading_fetch},
            READING_LOG_PATH: {"GET": self._get_reading_log},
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
        return loaded_snapshot_to_json(self.services.store.load_or_none())

    def _put_library(self) -> dict[str, Any]:
        return revision_to_json(self.services.store.save(parse_snapshot_changes(self._read_json_body())))

    def _post_import(self) -> dict[str, Any]:
        return revision_to_json(self.services.store.import_snapshot(parse_snapshot_import(self._read_json_body())))

    def _get_known_kindle_book_ids(self) -> dict[str, Any]:
        return known_kindle_book_ids_to_json(self.services.store.load_known_kindle_book_ids_or_none())

    def _put_known_kindle_book_ids(self) -> None:
        self.services.store.save_known_kindle_book_ids(parse_known_kindle_book_ids_body(self._read_json_body()))

    def _post_kindle_fetch(self) -> dict[str, Any]:
        return self._fetch_from_kindle(KindleFetchKind.LIBRARY)

    def _post_reading_fetch(self) -> dict[str, Any]:
        return self._fetch_from_kindle(KindleFetchKind.READING)

    def _fetch_from_kindle(self, kind: KindleFetchKind) -> dict[str, Any]:
        """Kindle の本の一覧か、読書の記録を取得し、終わってから結果を返す。取得を始めないときは、理由を表す例外を投げる。"""
        # ほかの端末から開けるように待ち受けていても、この PC の利用者の Amazon のサインインを使う取得は、ほかの端末に起動させない
        _require_local_client(self.client_address[0], self.connection.getsockname()[0], kind)
        # 本文の中身は使わない。ほかのサイトのページが、確かめの要求（preflight）なしには送れない形の要求だけを受け付けるために読む
        self._read_json_body()
        started_at = self.services.get_now()
        return kindle_fetch_result_to_json(self.services.kindle_fetch.fetch_now(kind), started_at)

    def _get_reading_log(self) -> dict[str, Any]:
        return reading_log_files_to_json(self.services.reading_log.load())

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
    services: ApiServices, static_root: Path, allowed_host_names: Set[str]
) -> type[BookLogRequestHandler]:
    """API が使う処理と、配るファイルの置き場所を決めた、要求の受け付けのクラスを作る。

    Args:
        services: API が使う処理。
        static_root: 配るファイルの置き場所。このフォルダより上のファイルは配らない。
        allowed_host_names: このサーバーを開くときに使ってよい名前とアドレス（小文字。IPv6 は角かっこなし）。
            要求の Host がこれ以外の名前なら断る。

    Returns:
        `http.server` のサーバーに渡すクラス。
    """

    class ConfiguredRequestHandler(BookLogRequestHandler):
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            super().__init__(*args, directory=str(static_root), **kwargs)

    ConfiguredRequestHandler.services = services
    ConfiguredRequestHandler.allowed_host_names = allowed_host_names
    return ConfiguredRequestHandler
