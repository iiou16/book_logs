"""データベースに保存するデータの型。

本・本棚・メモなどの中の項目は、画面の側が決める。サーバーは、ID で引けるまとまりに分けるだけで、
中の項目は JSON の値のまま持つ。
"""

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from typing import Any, TypeAlias

from server.domain.errors import InvalidStoredDataError

JsonObject: TypeAlias = Mapping[str, Any]
"""JSON のオブジェクト。値は JSON の値（オブジェクト、配列、文字列、数、真偽、null）。"""

LastImportDate: TypeAlias = int | float | str | None
"""最後に取り込んだ日時。画面の側が、1970 年からのミリ秒か、ISO 8601 の文字列で持つ。取り込んだことがなければ None。"""


def _find_duplicates(values: Iterable[str]) -> list[str]:
    """2 回以上出てくる値を、最初に重なった順で返す。"""
    seen: set[str] = set()
    duplicates: list[str] = []
    for value in values:
        if value in seen and value not in duplicates:
            duplicates.append(value)
        seen.add(value)
    return duplicates


@dataclass(frozen=True)
class StoredBook:
    """本 1 冊。

    Attributes:
        book_id: 本を見分ける ID。空でない文字列。
        record: 本の項目すべて（bookId を含む）。
    """

    book_id: str
    record: JsonObject


@dataclass(frozen=True)
class StoredLibrary:
    """蔵書。

    Attributes:
        books: 蔵書の本。画面に出す順。
        last_import_date: 最後に取り込んだ日時。

    Raises:
        InvalidStoredDataError: 同じ ID の本が 2 冊以上あるとき。
    """

    books: tuple[StoredBook, ...]
    last_import_date: LastImportDate

    def __post_init__(self) -> None:
        duplicates = _find_duplicates(book.book_id for book in self.books)
        if duplicates:
            raise InvalidStoredDataError(f"蔵書に、同じ ID の本が 2 冊以上あります: {', '.join(duplicates)}")


@dataclass(frozen=True)
class StoredBookshelf:
    """本棚 1 つ。

    Attributes:
        bookshelf_id: 本棚を見分ける ID。空でない文字列。
        attributes: 本棚の項目すべて（id と、中の本の ID の並びを含む）。
    """

    bookshelf_id: str
    attributes: JsonObject


@dataclass(frozen=True)
class StoredUserData:
    """ユーザーデータ（本棚・メモ・シリーズ設定と、そのほかの項目）。

    Attributes:
        bookshelves: 本棚。画面に出す順。
        notes: 本の ID をキーにしたメモ。蔵書にない本の ID を含んでよい。
        series_overrides: 本の ID をキーにした、手動のシリーズ設定。蔵書にない本の ID を含んでよい。
        other_fields: 上のどれでもない項目（表示の設定、並び順、作った日時など）。項目名をキーにする。

    Raises:
        InvalidStoredDataError: 同じ ID の本棚が 2 つ以上あるとき。
    """

    bookshelves: tuple[StoredBookshelf, ...]
    notes: JsonObject
    series_overrides: JsonObject
    other_fields: JsonObject

    def __post_init__(self) -> None:
        duplicates = _find_duplicates(bookshelf.bookshelf_id for bookshelf in self.bookshelves)
        if duplicates:
            raise InvalidStoredDataError(f"同じ ID の本棚が 2 つ以上あります: {', '.join(duplicates)}")


@dataclass(frozen=True)
class StoredSnapshot:
    """蔵書とユーザーデータの組。"""

    library: StoredLibrary
    user_data: StoredUserData


@dataclass(frozen=True)
class LoadedSnapshot:
    """保存先から読んだ、蔵書とユーザーデータ。

    Attributes:
        snapshot: 読んだ内容。
        revision: 読んだ時点の、蔵書とユーザーデータの版。蔵書かユーザーデータが書き換わるたびに変わる。
            保存するときに添えて、読んだ後にほかから書き換えられていないことを確かめるのに使う。
    """

    snapshot: StoredSnapshot
    revision: str


@dataclass(frozen=True)
class SnapshotChanges:
    """保存する変更。変わったほうだけを持つ。

    Attributes:
        library: 新しい蔵書。変わっていなければ None。
        user_data: 新しいユーザーデータ。変わっていなければ None。
        base_revision: この変更の元にした内容の版。読んだとき、または前に保存したときに受け取った値。

    Raises:
        InvalidStoredDataError: library と user_data が両方とも None のとき。
    """

    library: StoredLibrary | None
    user_data: StoredUserData | None
    base_revision: str

    def __post_init__(self) -> None:
        if self.library is None and self.user_data is None:
            raise InvalidStoredDataError("保存する蔵書もユーザーデータもありません")


@dataclass(frozen=True)
class SnapshotImport:
    """データベースへ取り込むデータ。

    Attributes:
        snapshot: 取り込む蔵書とユーザーデータ。
        known_kindle_book_ids: 自動の取り込みで確かめ済みの、Kindle の本の ID。重なりのない並び。
            取り込み元が 1 つも保存していなければ None（空の並びとは別で、次の自動の取り込みが「初めて」の扱いになる）。
        replace_existing: 取り込み済みのデータベースの中身を、置き換えてよいか。

    Raises:
        InvalidStoredDataError: 確かめ済みの ID に、同じ ID が 2 回以上あるとき。
    """

    snapshot: StoredSnapshot
    known_kindle_book_ids: tuple[str, ...] | None
    replace_existing: bool

    def __post_init__(self) -> None:
        assert_unique_known_kindle_book_ids(self.known_kindle_book_ids or ())


def assert_unique_known_kindle_book_ids(book_ids: Iterable[str]) -> None:
    """確かめ済みの Kindle の本の ID に、重なりがないことを確かめる。

    Args:
        book_ids: 確かめ済みの本の ID。

    Raises:
        InvalidStoredDataError: 同じ ID が 2 回以上あるとき。
    """
    duplicates = _find_duplicates(book_ids)
    if duplicates:
        raise InvalidStoredDataError(
            f"確かめ済みの Kindle の本の ID に、同じ ID が 2 回以上あります: {', '.join(duplicates)}"
        )
