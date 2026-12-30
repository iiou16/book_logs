"""API の本文（JSON の値）と、保存するデータの型の相互変換。形の確かめは、ここで行う。"""

from datetime import datetime
from typing import Any

from server.domain.errors import InvalidStoredDataError
from server.domain.reading_log import ReadingLogFiles
from server.domain.stored_data import (
    LoadedSnapshot,
    SnapshotChanges,
    SnapshotImport,
    StoredBook,
    StoredBookshelf,
    StoredLibrary,
    StoredSnapshot,
    StoredUserData,
    assert_unique_known_kindle_book_ids,
)

BASE_REVISION_FIELD = "baseRevision"
BOOKSHELVES_FIELD = "bookshelves"
NOTES_FIELD = "notes"
SERIES_OVERRIDES_FIELD = "seriesOverrides"
SEPARATELY_STORED_USER_DATA_FIELDS = frozenset({BOOKSHELVES_FIELD, NOTES_FIELD, SERIES_OVERRIDES_FIELD})
"""ユーザーデータの項目のうち、1 件を 1 行に分けて保存するもの。"""


def _require_object(value: Any, label: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise InvalidStoredDataError(f"{label}がオブジェクトではありません")
    return value


def _require_list(value: Any, label: str) -> list[Any]:
    if not isinstance(value, list):
        raise InvalidStoredDataError(f"{label}が配列ではありません")
    return value


def _require_field(container: dict[str, Any], name: str, label: str) -> Any:
    if name not in container:
        raise InvalidStoredDataError(f"{label.rstrip()}に {name} がありません")
    return container[name]


def _require_id(container: dict[str, Any], name: str, label: str) -> str:
    value = _require_field(container, name, label)
    if not isinstance(value, str) or value == "":
        raise InvalidStoredDataError(f"{label}の {name} が、空でない文字列ではありません")
    return value


def _require_only_fields(container: dict[str, Any], allowed: frozenset[str], label: str) -> None:
    unknown = sorted(set(container) - allowed)
    if unknown:
        raise InvalidStoredDataError(f"{label}に、知らない項目があります: {', '.join(unknown)}")


def parse_library(value: Any) -> StoredLibrary:
    """本文の library を読む。

    Args:
        value: `{"books": [...], "metadata": {"lastImportDate": ...}}` の形の値。
            books の各要素は、空でない文字列の bookId を持つオブジェクト。
            lastImportDate は、数か文字列か null。metadata のほかの項目は、books から数え直せるので読まない。

    Returns:
        蔵書。

    Raises:
        InvalidStoredDataError: 形が違うとき、同じ ID の本が 2 冊以上あるとき。
    """
    library = _require_object(value, "library ")
    books = _require_list(_require_field(library, "books", "library "), "library の books ")
    metadata = _require_object(_require_field(library, "metadata", "library "), "library の metadata ")
    last_import_date = _require_field(metadata, "lastImportDate", "library の metadata ")
    # bool は int の一種なので、先に除く
    if isinstance(last_import_date, bool) or not isinstance(last_import_date, int | float | str | None):
        raise InvalidStoredDataError("library の metadata の lastImportDate が、数でも文字列でも null でもありません")

    stored_books = []
    for index, book in enumerate(books):
        label = f"library の books の {index + 1} 番目"
        record = _require_object(book, label)
        stored_books.append(StoredBook(book_id=_require_id(record, "bookId", label), record=record))
    return StoredLibrary(books=tuple(stored_books), last_import_date=last_import_date)


def parse_user_data(value: Any) -> StoredUserData:
    """本文の userData を読む。

    Args:
        value: bookshelves（配列）、notes（オブジェクト）、seriesOverrides（オブジェクト）を持つオブジェクト。
            本棚は、空でない文字列の id を持つオブジェクト。ほかの項目は、名前も値も確かめずにそのまま保存する。

    Returns:
        ユーザーデータ。

    Raises:
        InvalidStoredDataError: 形が違うとき、同じ ID の本棚が 2 つ以上あるとき。
    """
    user_data = _require_object(value, "userData ")
    bookshelves = _require_list(_require_field(user_data, BOOKSHELVES_FIELD, "userData "), "userData の bookshelves ")
    notes = _require_object(_require_field(user_data, NOTES_FIELD, "userData "), "userData の notes ")
    series_overrides = _require_object(
        _require_field(user_data, SERIES_OVERRIDES_FIELD, "userData "), "userData の seriesOverrides "
    )

    stored_bookshelves = []
    for index, bookshelf in enumerate(bookshelves):
        label = f"userData の bookshelves の {index + 1} 番目"
        attributes = _require_object(bookshelf, label)
        stored_bookshelves.append(
            StoredBookshelf(bookshelf_id=_require_id(attributes, "id", label), attributes=attributes)
        )
    other_fields = {
        name: field for name, field in user_data.items() if name not in SEPARATELY_STORED_USER_DATA_FIELDS
    }
    return StoredUserData(
        bookshelves=tuple(stored_bookshelves),
        notes=notes,
        series_overrides=series_overrides,
        other_fields=other_fields,
    )


def parse_snapshot_changes(body: Any) -> SnapshotChanges:
    """変更を保存する要求の本文を読む。

    Args:
        body: `{"baseRevision": "...", "library": ..., "userData": ...}` の形の値。baseRevision は、
            読み込みか前の保存の応答で受け取った版で、省けない。library と userData は、変わっていないほうを項目ごと省く。

    Returns:
        保存する変更。

    Raises:
        InvalidStoredDataError: 形が違うとき、知らない項目があるとき、baseRevision がないとき、
            library も userData もないとき、本か本棚の ID が重なるとき。
    """
    changes = _require_object(body, "本文")
    _require_only_fields(changes, frozenset({BASE_REVISION_FIELD, "library", "userData"}), "本文")
    base_revision = _require_field(changes, BASE_REVISION_FIELD, "本文")
    if not isinstance(base_revision, str) or base_revision == "":
        raise InvalidStoredDataError(f"{BASE_REVISION_FIELD} が、空でない文字列ではありません")
    return SnapshotChanges(
        library=parse_library(changes["library"]) if "library" in changes else None,
        user_data=parse_user_data(changes["userData"]) if "userData" in changes else None,
        base_revision=base_revision,
    )


def parse_known_kindle_book_ids(value: Any, label: str) -> tuple[str, ...]:
    """確かめ済みの Kindle の本の ID の並びを読む。

    Args:
        value: 空でない文字列の配列。同じ ID は 1 度だけ。
        label: メッセージに出す、値の呼び名。

    Returns:
        確かめ済みの本の ID。

    Raises:
        InvalidStoredDataError: 形が違うとき、同じ ID が 2 回以上あるとき。
    """
    book_ids = _require_list(value, label)
    if not all(isinstance(book_id, str) and book_id != "" for book_id in book_ids):
        raise InvalidStoredDataError(f"{label}に、空でない文字列でない値があります")
    assert_unique_known_kindle_book_ids(book_ids)
    return tuple(book_ids)


def parse_known_kindle_book_ids_body(body: Any) -> tuple[str, ...]:
    """確かめ済みの ID を保存する要求の本文を読む。

    Args:
        body: `{"bookIds": [...]}` の形の値。

    Returns:
        確かめ済みの本の ID。

    Raises:
        InvalidStoredDataError: 形が違うとき、知らない項目があるとき、同じ ID が 2 回以上あるとき。
    """
    container = _require_object(body, "本文")
    _require_only_fields(container, frozenset({"bookIds"}), "本文")
    return parse_known_kindle_book_ids(_require_field(container, "bookIds", "本文"), "bookIds ")


def parse_snapshot_import(body: Any) -> SnapshotImport:
    """取り込みの要求の本文を読む。

    Args:
        body: `{"library": ..., "userData": ..., "knownKindleBookIds": [...] か null, "replaceExisting": 真偽}` の形の値。
            4 つの項目は、どれも省けない。

    Returns:
        取り込むデータ。

    Raises:
        InvalidStoredDataError: 形が違うとき、知らない項目があるとき、本・本棚・確かめ済みの ID が重なるとき。
    """
    container = _require_object(body, "本文")
    _require_only_fields(
        container, frozenset({"library", "userData", "knownKindleBookIds", "replaceExisting"}), "本文"
    )
    known_kindle_book_ids = _require_field(container, "knownKindleBookIds", "本文")
    replace_existing = _require_field(container, "replaceExisting", "本文")
    if not isinstance(replace_existing, bool):
        raise InvalidStoredDataError("replaceExisting が真偽の値ではありません")
    return SnapshotImport(
        snapshot=StoredSnapshot(
            library=parse_library(_require_field(container, "library", "本文")),
            user_data=parse_user_data(_require_field(container, "userData", "本文")),
        ),
        known_kindle_book_ids=(
            None
            if known_kindle_book_ids is None
            else parse_known_kindle_book_ids(known_kindle_book_ids, "knownKindleBookIds ")
        ),
        replace_existing=replace_existing,
    )


def library_to_json(library: StoredLibrary) -> dict[str, Any]:
    """蔵書を、応答の library の形にする。

    Args:
        library: 蔵書。

    Returns:
        `{"books": [...], "metadata": {"lastImportDate": ...}}`。冊数の集計は入れない。
    """
    return {
        "books": [book.record for book in library.books],
        "metadata": {"lastImportDate": library.last_import_date},
    }


def user_data_to_json(user_data: StoredUserData) -> dict[str, Any]:
    """ユーザーデータを、応答の userData の形にする。

    Args:
        user_data: ユーザーデータ。

    Returns:
        保存したときの項目をすべて持つオブジェクト。
    """
    return {
        **user_data.other_fields,
        BOOKSHELVES_FIELD: [bookshelf.attributes for bookshelf in user_data.bookshelves],
        NOTES_FIELD: user_data.notes,
        SERIES_OVERRIDES_FIELD: user_data.series_overrides,
    }


def loaded_snapshot_to_json(loaded: LoadedSnapshot | None) -> dict[str, Any]:
    """保存されている内容を、読み込みの応答の形にする。

    Args:
        loaded: 保存されている内容と、その版。まだ何も取り込んでいなければ None。

    Returns:
        取り込み前は `{"initialized": false}`。取り込み後は、initialized・revision・library・userData を持つオブジェクト。
    """
    if loaded is None:
        return {"initialized": False}
    return {
        "initialized": True,
        **revision_to_json(loaded.revision),
        "library": library_to_json(loaded.snapshot.library),
        "userData": user_data_to_json(loaded.snapshot.user_data),
    }


def revision_to_json(revision: str) -> dict[str, Any]:
    """蔵書とユーザーデータの版を、保存と取り込みの応答の形にする。

    Args:
        revision: 保存した後、取り込んだ後の版。

    Returns:
        `{"revision": "..."}`。
    """
    return {"revision": revision}


def known_kindle_book_ids_to_json(book_ids: tuple[str, ...] | None) -> dict[str, Any]:
    """確かめ済みの ID を、読み込みの応答の形にする。

    Args:
        book_ids: 確かめ済みの本の ID。1 度も保存していなければ None。

    Returns:
        `{"bookIds": [...]}`。1 度も保存していなければ `{"bookIds": null}`。
    """
    return {"bookIds": None if book_ids is None else list(book_ids)}


def kindle_fetch_result_to_json(succeeded: bool, started_at: datetime) -> dict[str, Any]:
    """Kindle の本の一覧か、読書の記録の取得の結果を、応答の形にする。

    Args:
        succeeded: 取得に成功したか。
        started_at: 取得を始めた日時。タイムゾーンつきであること。

    Returns:
        `{"succeeded": 真偽, "startedAt": ISO 8601 の日時（ミリ秒まで）}`。
    """
    return {"succeeded": succeeded, "startedAt": started_at.isoformat(timespec="milliseconds")}


def reading_log_files_to_json(reading_log_files: ReadingLogFiles) -> dict[str, Any]:
    """読んだ位置の控えのフォルダの中身を、応答の形にする。

    Args:
        reading_log_files: 名前の形で分けた、フォルダの中身。

    Returns:
        `{"files": [{"name": 名前, "text": 中身}, …], "otherNames": [名前, …]}`。並びの順は、渡されたまま。
    """
    return {
        "files": [{"name": file.name, "text": file.text} for file in reading_log_files.files],
        "otherNames": list(reading_log_files.other_names),
    }
