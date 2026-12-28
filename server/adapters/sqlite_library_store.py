"""蔵書・ユーザーデータ・確かめ済みの Kindle の本の ID を、SQLite のデータベースに読み書きする。"""

import secrets
import sqlite3
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from server.adapters.json_text import JsonTextError, parse_json_text, to_json_text
from server.domain.errors import (
    DatabaseAccessError,
    StoreAlreadyInitializedError,
    StoreConflictError,
    StoreNotInitializedError,
    UnsupportedDatabaseVersionError,
)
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

SCHEMA_VERSION = 1
"""表の形の版。表の形を変えたら上げ、古い版から移す処理を足す。"""

NEW_DATABASE_VERSION = 0
"""まだ表を作っていないデータベースが返す版。"""

REVISION_TOKEN_BYTES = 16
"""書き込みごとに付け替える印の長さ。別々の書き込みの印が重ならない長さにしてある。"""

BUSY_TIMEOUT_SECONDS = 10
"""ほかの書き込みが終わるのを待つ秒数。過ぎたら、書き込みを失敗にする。"""

_SCHEMA_STATEMENTS = (
    """
    CREATE TABLE store_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        initialized INTEGER NOT NULL CHECK (initialized IN (0, 1)),
        change_count INTEGER NOT NULL,
        revision TEXT NOT NULL,
        snapshot_revision TEXT NOT NULL,
        last_import_date_json TEXT NOT NULL,
        known_kindle_book_ids_saved INTEGER NOT NULL CHECK (known_kindle_book_ids_saved IN (0, 1))
    )
    """,
    "INSERT INTO store_state VALUES (1, 0, 0, '', '', 'null', 0)",
    "CREATE TABLE books (book_id TEXT PRIMARY KEY, position INTEGER NOT NULL UNIQUE, record_json TEXT NOT NULL)",
    "CREATE TABLE book_notes (book_id TEXT PRIMARY KEY, position INTEGER NOT NULL UNIQUE, note_json TEXT NOT NULL)",
    """
    CREATE TABLE series_overrides (
        book_id TEXT PRIMARY KEY, position INTEGER NOT NULL UNIQUE, override_json TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE bookshelves (
        bookshelf_id TEXT PRIMARY KEY, position INTEGER NOT NULL UNIQUE, bookshelf_json TEXT NOT NULL
    )
    """,
    "CREATE TABLE user_data_fields (name TEXT PRIMARY KEY, position INTEGER NOT NULL UNIQUE, value_json TEXT NOT NULL)",
    "CREATE TABLE known_kindle_book_ids (book_id TEXT PRIMARY KEY, position INTEGER NOT NULL UNIQUE)",
)


def _replace_keyed_rows(connection: sqlite3.Connection, table: str, values_by_key: Mapping[str, Any]) -> None:
    """キーと JSON の値の表（主キー、position、JSON の 3 列）の中身を、まるごと入れ替える。

    table は、このモジュールの中の決まった名前だけを渡すこと（SQL に埋め込むため）。
    """
    connection.execute(f"DELETE FROM {table}")
    connection.executemany(
        f"INSERT INTO {table} VALUES (?, ?, ?)",
        [(key, position, to_json_text(value)) for position, (key, value) in enumerate(values_by_key.items())],
    )


def _read_keyed_rows(connection: sqlite3.Connection, table: str) -> dict[str, Any]:
    """キーと JSON の値の表を、保存した順のまま読む。table は、このモジュールの中の決まった名前だけを渡すこと。"""
    rows = connection.execute(f"SELECT * FROM {table} ORDER BY position").fetchall()
    return {key: parse_json_text(json_text) for key, _position, json_text in rows}


def _write_library(connection: sqlite3.Connection, library: StoredLibrary) -> None:
    _replace_keyed_rows(connection, "books", {book.book_id: book.record for book in library.books})
    connection.execute(
        "UPDATE store_state SET last_import_date_json = ?", (to_json_text(library.last_import_date),)
    )


def _write_user_data(connection: sqlite3.Connection, user_data: StoredUserData) -> None:
    _replace_keyed_rows(
        connection,
        "bookshelves",
        {bookshelf.bookshelf_id: bookshelf.attributes for bookshelf in user_data.bookshelves},
    )
    _replace_keyed_rows(connection, "book_notes", user_data.notes)
    _replace_keyed_rows(connection, "series_overrides", user_data.series_overrides)
    _replace_keyed_rows(connection, "user_data_fields", user_data.other_fields)


def _write_known_kindle_book_ids(connection: sqlite3.Connection, book_ids: tuple[str, ...] | None) -> None:
    connection.execute("DELETE FROM known_kindle_book_ids")
    connection.executemany(
        "INSERT INTO known_kindle_book_ids VALUES (?, ?)",
        [(book_id, position) for position, book_id in enumerate(book_ids or ())],
    )
    connection.execute("UPDATE store_state SET known_kindle_book_ids_saved = ?", (int(book_ids is not None),))


def _read_snapshot(connection: sqlite3.Connection) -> StoredSnapshot:
    (last_import_date_json,) = connection.execute("SELECT last_import_date_json FROM store_state").fetchone()
    books = _read_keyed_rows(connection, "books")
    bookshelves = _read_keyed_rows(connection, "bookshelves")
    return StoredSnapshot(
        library=StoredLibrary(
            books=tuple(StoredBook(book_id=book_id, record=record) for book_id, record in books.items()),
            last_import_date=parse_json_text(last_import_date_json),
        ),
        user_data=StoredUserData(
            bookshelves=tuple(
                StoredBookshelf(bookshelf_id=bookshelf_id, attributes=attributes)
                for bookshelf_id, attributes in bookshelves.items()
            ),
            notes=_read_keyed_rows(connection, "book_notes"),
            series_overrides=_read_keyed_rows(connection, "series_overrides"),
            other_fields=_read_keyed_rows(connection, "user_data_fields"),
        ),
    )


def _is_initialized(connection: sqlite3.Connection) -> bool:
    (initialized,) = connection.execute("SELECT initialized FROM store_state").fetchone()
    return bool(initialized)


def _count_change(connection: sqlite3.Connection) -> None:
    """書き込んだことを記録する。

    回数だけでは、写しから戻した後や、作り直した後に、中身の違うデータベースが同じ値になる。
    バックアップが「前の写しと同じ中身か」を取り違えないように、書き込みごとに重ならない印も付け替える。
    """
    connection.execute(
        "UPDATE store_state SET change_count = change_count + 1, revision = ?",
        (secrets.token_hex(REVISION_TOKEN_BYTES),),
    )


def _renew_snapshot_revision(connection: sqlite3.Connection) -> str:
    """蔵書とユーザーデータの版を、新しい値に付け替えて返す。

    確かめ済みの ID の保存では付け替えない。付け替えると、画面が持っている版が古くなり、
    次の蔵書やユーザーデータの保存が、ほかから書き換えられたものとして断られてしまう。
    """
    snapshot_revision = secrets.token_hex(REVISION_TOKEN_BYTES)
    connection.execute("UPDATE store_state SET snapshot_revision = ?", (snapshot_revision,))
    return snapshot_revision


class SqliteLibraryStore:
    """SQLite のデータベースを保存先にする `LibraryStore`。

    操作のたびにデータベースを開いて閉じるので、複数のスレッドから同時に呼んでよい。
    使う前に、1 度だけ `prepare` を呼ぶこと。
    """

    def __init__(self, database_path: Path) -> None:
        """
        Args:
            database_path: データベースのファイル。なければ `prepare` が作る。
        """
        self._database_path = database_path

    def prepare(self) -> None:
        """データベースを使える状態にする。ファイルと、置き場所のフォルダがなければ作り、表がなければ作る。

        Raises:
            UnsupportedDatabaseVersionError: 表の形の版が、このサーバーの扱える版でないとき。
            DatabaseAccessError: フォルダを作れないとき、データベースを開けないとき。
        """
        try:
            self._database_path.parent.mkdir(parents=True, exist_ok=True)
        except OSError as error:
            raise DatabaseAccessError(
                f"データベースを置くフォルダを作れません（{self._database_path.parent}）: {error}"
            ) from error
        with self._transaction() as connection:
            (version,) = connection.execute("PRAGMA user_version").fetchone()
            if version == NEW_DATABASE_VERSION:
                for statement in _SCHEMA_STATEMENTS:
                    connection.execute(statement)
                connection.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
            elif version != SCHEMA_VERSION:
                raise UnsupportedDatabaseVersionError(
                    f"データベース（{self._database_path}）の版は {version} ですが、"
                    f"このサーバーが扱えるのは {SCHEMA_VERSION} です。新しい版のアプリで作ったデータベースの可能性があります"
                )

    def load_or_none(self) -> LoadedSnapshot | None:
        """保存されている蔵書とユーザーデータを読む。

        Returns:
            保存されている内容と、その版。項目の有無・値の型・並び順は、保存したときのままである。
            まだ何も取り込んでいなければ None。

        Raises:
            DatabaseAccessError: データベースを読めないとき、中の JSON を読めないとき。
        """
        with self._transaction() as connection:
            if not _is_initialized(connection):
                return None
            (snapshot_revision,) = connection.execute("SELECT snapshot_revision FROM store_state").fetchone()
            try:
                return LoadedSnapshot(snapshot=_read_snapshot(connection), revision=snapshot_revision)
            except JsonTextError as error:
                raise DatabaseAccessError(
                    f"データベース（{self._database_path}）に、JSON として読めない値があります: {error}"
                ) from error

    def save(self, changes: SnapshotChanges) -> str:
        """変わった蔵書・ユーザーデータを保存する。両方あるときは、両方が保存されるか、どちらも保存されない。

        Args:
            changes: 保存する変更。

        Returns:
            保存した後の版。

        Raises:
            StoreNotInitializedError: まだ何も取り込んでいないとき。
            StoreConflictError: 変更の元にした版が、データベースの今の版と違うとき。データベースは変えない。
            DatabaseAccessError: データベースに書けないとき。データベースは呼ぶ前の内容のままである。
            ValueError: JSON に書けない値（NaN、Infinity）を含むとき。データベースは呼ぶ前の内容のままである。
        """
        with self._transaction() as connection:
            if not _is_initialized(connection):
                raise StoreNotInitializedError(
                    "データベースには、まだ何も取り込んでいません。先に取り込みを行ってください"
                )
            (snapshot_revision,) = connection.execute("SELECT snapshot_revision FROM store_state").fetchone()
            if changes.base_revision != snapshot_revision:
                raise StoreConflictError(
                    "ほかのタブやブラウザで、データが書き換えられています。"
                    "今の変更は保存していません。ページを再読み込みしてから、もう一度操作してください"
                )
            if changes.library is not None:
                _write_library(connection, changes.library)
            if changes.user_data is not None:
                _write_user_data(connection, changes.user_data)
            _count_change(connection)
            return _renew_snapshot_revision(connection)

    def import_snapshot(self, snapshot_import: SnapshotImport) -> str:
        """蔵書・ユーザーデータ・確かめ済みの ID を、まとめて取り込む。すべてが入るか、何も入らない。

        Args:
            snapshot_import: 取り込むデータ。

        Returns:
            取り込んだ後の版。

        Raises:
            StoreAlreadyInitializedError: 取り込み済みで、置き換えを指定していないとき。
            DatabaseAccessError: データベースに書けないとき。データベースは呼ぶ前の内容のままである。
            ValueError: JSON に書けない値（NaN、Infinity）を含むとき。データベースは呼ぶ前の内容のままである。
        """
        with self._transaction() as connection:
            if _is_initialized(connection) and not snapshot_import.replace_existing:
                raise StoreAlreadyInitializedError(
                    "データベースには、すでにデータを取り込んでいます。ページを再読み込みしてください"
                )
            _write_library(connection, snapshot_import.snapshot.library)
            _write_user_data(connection, snapshot_import.snapshot.user_data)
            _write_known_kindle_book_ids(connection, snapshot_import.known_kindle_book_ids)
            connection.execute("UPDATE store_state SET initialized = 1")
            _count_change(connection)
            return _renew_snapshot_revision(connection)

    def load_known_kindle_book_ids_or_none(self) -> tuple[str, ...] | None:
        """確かめ済みの Kindle の本の ID を読む。

        Returns:
            保存した順の ID。1 度も保存していなければ None。

        Raises:
            DatabaseAccessError: データベースを読めないとき。
        """
        with self._transaction() as connection:
            (saved,) = connection.execute("SELECT known_kindle_book_ids_saved FROM store_state").fetchone()
            if not saved:
                return None
            rows = connection.execute("SELECT book_id FROM known_kindle_book_ids ORDER BY position").fetchall()
            return tuple(book_id for (book_id,) in rows)

    def save_known_kindle_book_ids(self, book_ids: tuple[str, ...]) -> None:
        """確かめ済みの Kindle の本の ID を保存する。前に保存していた ID は置き換える。

        Args:
            book_ids: 確かめ済みの本の ID。重なりのない並び。

        Raises:
            InvalidStoredDataError: 同じ ID が 2 回以上あるとき。
            DatabaseAccessError: データベースに書けないとき。
        """
        assert_unique_known_kindle_book_ids(book_ids)
        with self._transaction() as connection:
            _write_known_kindle_book_ids(connection, book_ids)
            _count_change(connection)

    @contextmanager
    def _transaction(self) -> Iterator[sqlite3.Connection]:
        """データベースを開き、1 つのトランザクションの中で使わせる。

        正常に抜けたら確定し、例外で抜けたら取り消す。`sqlite3` の例外は `DatabaseAccessError` に変える。
        読むだけの操作も書き込みと同じ始め方にそろえ、操作を 1 つずつ順に実行させる。
        """
        try:
            # 既定では、トランザクションの始まりと終わりを sqlite3 が決める。自分で決めるために None を渡す
            connection = sqlite3.connect(self._database_path, timeout=BUSY_TIMEOUT_SECONDS, isolation_level=None)
        except sqlite3.Error as error:
            raise DatabaseAccessError(f"データベースを開けません（{self._database_path}）: {error}") from error
        try:
            connection.execute("BEGIN IMMEDIATE")
            yield connection
            connection.execute("COMMIT")
        except sqlite3.Error as error:
            _rollback(connection)
            raise DatabaseAccessError(
                f"データベースを読み書きできません（{self._database_path}）: {error}"
            ) from error
        except BaseException:
            _rollback(connection)
            raise
        finally:
            connection.close()


def _rollback(connection: sqlite3.Connection) -> None:
    """始まっているトランザクションを取り消す。始まる前に失敗していたら、何もしない。"""
    if connection.in_transaction:
        connection.execute("ROLLBACK")
