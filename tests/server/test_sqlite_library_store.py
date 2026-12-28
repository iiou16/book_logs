"""SQLite への読み書きのテスト。一時フォルダのデータベースで確かめる。"""

import json
import sqlite3
from collections.abc import Callable
from contextlib import closing
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest

from server.adapters.json_payload import parse_library, parse_snapshot_import, parse_user_data
from server.adapters.sqlite_library_store import SqliteLibraryStore
from server.domain.errors import (
    DatabaseAccessError,
    InvalidStoredDataError,
    StoreAlreadyInitializedError,
    StoreConflictError,
    StoreNotInitializedError,
    UnsupportedDatabaseVersionError,
)
from server.domain.stored_data import (
    SnapshotChanges,
    SnapshotImport,
    StoredLibrary,
    StoredSnapshot,
    StoredUserData,
)

UNKNOWN_SCHEMA_VERSION = 99
NOT_A_NUMBER = float("nan")
UNISSUED_REVISION = "revision-never-issued"
"""保存先が 1 度も返していない版。"""


def _ordered_text(value: Any) -> str:
    """値を、キーの並び順と数の型（1 と 1.0）の違いまで比べられる文字列にする。"""
    return json.dumps(value, ensure_ascii=False)


def _read_revision(database_path: Path) -> str:
    """データベースに付いている、最後の書き込みの印を読む。"""
    with closing(sqlite3.connect(database_path)) as connection:
        (revision,) = connection.execute("SELECT revision FROM store_state").fetchone()
    return revision


def _read_snapshot_revision(database_path: Path) -> str:
    """データベースに付いている、蔵書とユーザーデータの版を読む。"""
    with closing(sqlite3.connect(database_path)) as connection:
        (snapshot_revision,) = connection.execute("SELECT snapshot_revision FROM store_state").fetchone()
    return snapshot_revision


def _load(store: SqliteLibraryStore) -> StoredSnapshot:
    """保存されている蔵書とユーザーデータを読む。取り込み前なら失敗にする。"""
    loaded = store.load_or_none()
    assert loaded is not None
    return loaded.snapshot


def _current_revision(store: SqliteLibraryStore) -> str:
    """蔵書とユーザーデータの、今の版を読む。取り込み前なら失敗にする。"""
    loaded = store.load_or_none()
    assert loaded is not None
    return loaded.revision


def _changes_from_current(
    store: SqliteLibraryStore, *, library: StoredLibrary | None = None, user_data: StoredUserData | None = None
) -> SnapshotChanges:
    """保存先の今の版を元にした変更を作る。"""
    return SnapshotChanges(library=library, user_data=user_data, base_revision=_current_revision(store))


def _single_book_library(book_id: str) -> StoredLibrary:
    """渡した ID の本を 1 冊だけ持つ蔵書。"""
    return parse_library({"books": [{"bookId": book_id}], "metadata": {"lastImportDate": None}})


@pytest.fixture
def replacement_import() -> SnapshotImport:
    """sample_import とは、本も本棚もメモも確かめ済みの ID も重ならない、置き換えを指定した取り込むデータ。"""
    return parse_snapshot_import(
        {
            "library": {
                "books": [{"bookId": "B-new", "title": "置き換えた後の本"}],
                "metadata": {"lastImportDate": "2027-01-01T00:00:00.000Z"},
            },
            "userData": {
                "bookshelves": [{"id": "shelf-new", "name": "新しい本棚", "books": ["B-new"]}],
                "notes": {"B-new": {"memo": "新しいメモ"}},
                "seriesOverrides": {},
                "settings": {"viewMode": "list"},
            },
            "knownKindleBookIds": ["K-new"],
            "replaceExisting": True,
        }
    )


class TestBeforeImport:
    """まだ何も取り込んでいないデータベース。"""

    def test_load_returns_none(self, store: SqliteLibraryStore) -> None:
        """取り込み前は、読んでも None になる。"""
        assert store.load_or_none() is None

    def test_known_kindle_book_ids_are_none(self, store: SqliteLibraryStore) -> None:
        """取り込み前は、確かめ済みの ID も「保存していない」（None）になる。"""
        assert store.load_known_kindle_book_ids_or_none() is None

    def test_save_is_rejected(self, store: SqliteLibraryStore, sample_import: SnapshotImport) -> None:
        """取り込み前の save は断る。"""
        changes = SnapshotChanges(
            library=sample_import.snapshot.library, user_data=None, base_revision=UNISSUED_REVISION
        )

        with pytest.raises(StoreNotInitializedError):
            store.save(changes)

    def test_rejected_save_leaves_store_uninitialized(
        self, store: SqliteLibraryStore, sample_import: SnapshotImport
    ) -> None:
        """断った save は、データベースを取り込み前のままにする。"""
        changes = SnapshotChanges(
            library=sample_import.snapshot.library, user_data=None, base_revision=UNISSUED_REVISION
        )

        with pytest.raises(StoreNotInitializedError):
            store.save(changes)

        assert store.load_or_none() is None


class TestRoundTrip:
    """取り込んで読み直したときに、同じ内容が返ること（R-保存-6）。"""

    def test_loaded_snapshot_equals_imported_one(
        self, initialized_store: SqliteLibraryStore, sample_import: SnapshotImport
    ) -> None:
        """読み直した蔵書とユーザーデータは、取り込んだものと等しい（項目の有無と、蔵書にない本のメモも同じ）。"""
        assert _load(initialized_store) == sample_import.snapshot

    def test_data_survives_new_store_instance(
        self, initialized_store: SqliteLibraryStore, database_path: Path, sample_import: SnapshotImport
    ) -> None:
        """同じファイルを開き直した別の保存先からも、同じ内容を読める。"""
        reopened_store = SqliteLibraryStore(database_path)
        reopened_store.prepare()

        assert _load(reopened_store) == sample_import.snapshot

    @pytest.mark.parametrize(
        "value",
        [
            3,
            3.0,
            0.1,
            1700000000000,
            None,
            True,
            False,
            "",
            "日本語の題名🐈",
            [],
            {},
            {"outer": {"inner": [1, 1.0, None, {"deep": False}]}},
        ],
        ids=[
            "integer",
            "float_with_integer_value",
            "fraction",
            "large_integer",
            "null",
            "true",
            "false",
            "empty_string",
            "japanese",
            "empty_array",
            "empty_object",
            "nested",
        ],
    )
    def test_value_type_is_preserved(self, store: SqliteLibraryStore, import_body: dict[str, Any], value: Any) -> None:
        """本の項目の値は、型を変えずに読み直せる（整数と小数、null、真偽、入れ子、日本語）。"""
        import_body["library"]["books"] = [{"bookId": "B-1", "value": value}]
        store.import_snapshot(parse_snapshot_import(import_body))

        loaded_value = _load(store).library.books[0].record["value"]

        assert type(loaded_value) is type(value)
        assert _ordered_text(loaded_value) == _ordered_text(value)

    def test_absent_field_and_null_field_stay_distinct(
        self, store: SqliteLibraryStore, import_body: dict[str, Any]
    ) -> None:
        """項目がない本と、項目が null の本は、読み直しても区別できる。"""
        import_body["library"]["books"] = [{"bookId": "B-absent"}, {"bookId": "B-null", "memo": None}]
        store.import_snapshot(parse_snapshot_import(import_body))

        absent_record, null_record = (book.record for book in _load(store).library.books)

        assert "memo" not in absent_record
        assert "memo" in null_record
        assert null_record["memo"] is None

    @pytest.mark.parametrize(
        "last_import_date",
        [1700000000000, 1700000000000.5, "2026-12-28T00:00:00.000Z", None],
        ids=["integer", "float", "string", "null"],
    )
    def test_last_import_date_type_is_preserved(
        self, store: SqliteLibraryStore, import_body: dict[str, Any], last_import_date: Any
    ) -> None:
        """最後に取り込んだ日時は、数・文字列・null の型のまま読み直せる。"""
        import_body["library"]["metadata"]["lastImportDate"] = last_import_date
        store.import_snapshot(parse_snapshot_import(import_body))

        loaded = _load(store).library.last_import_date

        assert type(loaded) is type(last_import_date)
        assert _ordered_text(loaded) == _ordered_text(last_import_date)

    @pytest.mark.parametrize(
        "select",
        [
            lambda snapshot: [book.book_id for book in snapshot.library.books],
            lambda snapshot: [book.record for book in snapshot.library.books],
            lambda snapshot: [bookshelf.bookshelf_id for bookshelf in snapshot.user_data.bookshelves],
            lambda snapshot: [bookshelf.attributes for bookshelf in snapshot.user_data.bookshelves],
            lambda snapshot: snapshot.user_data.notes,
            lambda snapshot: snapshot.user_data.series_overrides,
            lambda snapshot: snapshot.user_data.other_fields,
        ],
        ids=[
            "books",
            "book_record_keys",
            "bookshelves",
            "bookshelf_attribute_keys",
            "note_keys",
            "series_override_keys",
            "other_field_keys",
        ],
    )
    def test_order_is_preserved(
        self,
        initialized_store: SqliteLibraryStore,
        sample_import: SnapshotImport,
        select: Callable[[StoredSnapshot], Any],
    ) -> None:
        """本・本棚の並び順と、本の項目・メモ・シリーズ設定・そのほかの項目のキーの並び順は、取り込んだときのままである。"""
        loaded = _load(initialized_store)

        assert _ordered_text(select(loaded)) == _ordered_text(select(sample_import.snapshot))


class TestSave:
    """取り込み済みのデータベースへの、変更の保存。"""

    def test_library_only_save_replaces_library(
        self, initialized_store: SqliteLibraryStore, replacement_import: SnapshotImport
    ) -> None:
        """library だけの save で、蔵書が新しい内容になる。"""
        new_library = replacement_import.snapshot.library

        initialized_store.save(_changes_from_current(initialized_store, library=new_library))

        assert _load(initialized_store).library == new_library

    def test_library_only_save_keeps_user_data(
        self,
        initialized_store: SqliteLibraryStore,
        sample_import: SnapshotImport,
        replacement_import: SnapshotImport,
    ) -> None:
        """library だけの save では、ユーザーデータは変わらない。"""
        initialized_store.save(
            _changes_from_current(initialized_store, library=replacement_import.snapshot.library)
        )

        assert _load(initialized_store).user_data == sample_import.snapshot.user_data

    def test_user_data_only_save_replaces_user_data(
        self, initialized_store: SqliteLibraryStore, replacement_import: SnapshotImport
    ) -> None:
        """userData だけの save で、ユーザーデータが新しい内容になる（前にあった本棚・メモ・項目は残らない）。"""
        new_user_data = replacement_import.snapshot.user_data

        initialized_store.save(_changes_from_current(initialized_store, user_data=new_user_data))

        assert _load(initialized_store).user_data == new_user_data

    def test_user_data_only_save_keeps_library(
        self,
        initialized_store: SqliteLibraryStore,
        sample_import: SnapshotImport,
        replacement_import: SnapshotImport,
    ) -> None:
        """userData だけの save では、蔵書は変わらない。"""
        initialized_store.save(
            _changes_from_current(initialized_store, user_data=replacement_import.snapshot.user_data)
        )

        assert _load(initialized_store).library == sample_import.snapshot.library

    def test_save_of_both_replaces_both(
        self, initialized_store: SqliteLibraryStore, replacement_import: SnapshotImport
    ) -> None:
        """両方を渡した save で、蔵書もユーザーデータも新しい内容になる。"""
        new_snapshot = replacement_import.snapshot

        initialized_store.save(
            _changes_from_current(
                initialized_store, library=new_snapshot.library, user_data=new_snapshot.user_data
            )
        )

        assert _load(initialized_store) == new_snapshot

    def test_save_keeps_known_kindle_book_ids(
        self, initialized_store: SqliteLibraryStore, replacement_import: SnapshotImport
    ) -> None:
        """save は、確かめ済みの ID を変えない。"""
        initialized_store.save(
            _changes_from_current(initialized_store, library=replacement_import.snapshot.library)
        )

        assert initialized_store.load_known_kindle_book_ids_or_none() == ("K-2", "K-1")

    def test_failed_save_changes_nothing(
        self,
        initialized_store: SqliteLibraryStore,
        sample_import: SnapshotImport,
        replacement_import: SnapshotImport,
        user_data_json: dict[str, Any],
    ) -> None:
        """蔵書を書いた後、ユーザーデータの途中で失敗したら、蔵書も元のままである（R-保存-3）。"""
        # NaN は JSON にできないので、ユーザーデータのいちばん最後に書く「そのほかの項目」で失敗する
        user_data_json["stats"] = {"averageRating": NOT_A_NUMBER}
        changes = _changes_from_current(
            initialized_store,
            library=replacement_import.snapshot.library,
            user_data=parse_user_data(user_data_json),
        )

        with pytest.raises(ValueError):
            initialized_store.save(changes)

        assert _load(initialized_store) == sample_import.snapshot


class TestImport:
    """取り込み。"""

    def test_import_saves_known_kindle_book_ids_in_order(self, initialized_store: SqliteLibraryStore) -> None:
        """取り込みで、確かめ済みの ID も、渡した順のまま保存される（R-保存-5）。"""
        assert initialized_store.load_known_kindle_book_ids_or_none() == ("K-2", "K-1")

    def test_second_import_without_replace_is_rejected(
        self, initialized_store: SqliteLibraryStore, replacement_import: SnapshotImport
    ) -> None:
        """取り込み済みへの、置き換えを指定しない取り込みは断る。"""
        with pytest.raises(StoreAlreadyInitializedError):
            initialized_store.import_snapshot(replace(replacement_import, replace_existing=False))

    def test_rejected_import_changes_nothing(
        self,
        initialized_store: SqliteLibraryStore,
        sample_import: SnapshotImport,
        replacement_import: SnapshotImport,
    ) -> None:
        """断った取り込みは、蔵書・ユーザーデータ・確かめ済みの ID を変えない。"""
        with pytest.raises(StoreAlreadyInitializedError):
            initialized_store.import_snapshot(replace(replacement_import, replace_existing=False))

        assert _load(initialized_store) == sample_import.snapshot
        assert initialized_store.load_known_kindle_book_ids_or_none() == sample_import.known_kindle_book_ids

    def test_import_with_replace_replaces_snapshot(
        self, initialized_store: SqliteLibraryStore, replacement_import: SnapshotImport
    ) -> None:
        """置き換えを指定した取り込みで、蔵書とユーザーデータが置き換わる（前の本・本棚・メモは残らない）。"""
        initialized_store.import_snapshot(replacement_import)

        assert _load(initialized_store) == replacement_import.snapshot

    def test_import_with_replace_replaces_known_kindle_book_ids(
        self, initialized_store: SqliteLibraryStore, replacement_import: SnapshotImport
    ) -> None:
        """置き換えを指定した取り込みで、確かめ済みの ID も置き換わる。"""
        initialized_store.import_snapshot(replacement_import)

        assert initialized_store.load_known_kindle_book_ids_or_none() == ("K-new",)

    def test_import_with_replace_and_none_resets_known_kindle_book_ids(
        self, initialized_store: SqliteLibraryStore, replacement_import: SnapshotImport
    ) -> None:
        """確かめ済みの ID に None を渡して置き換えると、「保存していない」に戻る。"""
        initialized_store.import_snapshot(replace(replacement_import, known_kindle_book_ids=None))

        assert initialized_store.load_known_kindle_book_ids_or_none() is None

    def test_import_with_none_known_kindle_book_ids_is_never_saved(
        self, store: SqliteLibraryStore, sample_import: SnapshotImport
    ) -> None:
        """確かめ済みの ID が None の取り込みの後は、「保存していない」（None）と読める。"""
        store.import_snapshot(replace(sample_import, known_kindle_book_ids=None))

        assert store.load_known_kindle_book_ids_or_none() is None

    def test_import_with_empty_known_kindle_book_ids_is_saved_as_empty(
        self, store: SqliteLibraryStore, sample_import: SnapshotImport
    ) -> None:
        """確かめ済みの ID が空の並びの取り込みの後は、None ではなく空の並びと読める。"""
        store.import_snapshot(replace(sample_import, known_kindle_book_ids=()))

        assert store.load_known_kindle_book_ids_or_none() == ()

    def test_failed_first_import_leaves_store_uninitialized(
        self, store: SqliteLibraryStore, import_body: dict[str, Any]
    ) -> None:
        """取り込みの途中で失敗したら、取り込み前のままで、蔵書だけが入った状態にならない（R-移行-2）。"""
        import_body["userData"]["stats"] = {"averageRating": NOT_A_NUMBER}

        with pytest.raises(ValueError):
            store.import_snapshot(parse_snapshot_import(import_body))

        assert store.load_or_none() is None
        assert store.load_known_kindle_book_ids_or_none() is None

    def test_failed_replacing_import_changes_nothing(
        self,
        initialized_store: SqliteLibraryStore,
        sample_import: SnapshotImport,
        replacement_import: SnapshotImport,
        user_data_json: dict[str, Any],
    ) -> None:
        """置き換えの取り込みの途中で失敗したら、蔵書・ユーザーデータ・確かめ済みの ID は元のままである（R-移行-2）。"""
        user_data_json["stats"] = {"averageRating": NOT_A_NUMBER}
        broken_import = replace(
            replacement_import,
            snapshot=StoredSnapshot(
                library=replacement_import.snapshot.library, user_data=parse_user_data(user_data_json)
            ),
        )

        with pytest.raises(ValueError):
            initialized_store.import_snapshot(broken_import)

        assert _load(initialized_store) == sample_import.snapshot
        assert initialized_store.load_known_kindle_book_ids_or_none() == sample_import.known_kindle_book_ids


class TestKnownKindleBookIds:
    """確かめ済みの Kindle の本の ID の読み書き。"""

    def test_saved_ids_are_loaded_in_order(self, store: SqliteLibraryStore) -> None:
        """保存した ID を、保存した順のまま読める。"""
        store.save_known_kindle_book_ids(("K-3", "K-1", "K-2"))

        assert store.load_known_kindle_book_ids_or_none() == ("K-3", "K-1", "K-2")

    def test_saving_replaces_previous_ids(self, initialized_store: SqliteLibraryStore) -> None:
        """保存すると、前に保存していた ID は置き換わる。"""
        initialized_store.save_known_kindle_book_ids(("K-9",))

        assert initialized_store.load_known_kindle_book_ids_or_none() == ("K-9",)

    def test_saved_empty_ids_differ_from_never_saved(self, store: SqliteLibraryStore) -> None:
        """空の並びを保存した後は、「保存していない」（None）ではなく空の並びと読める。"""
        store.save_known_kindle_book_ids(())

        assert store.load_known_kindle_book_ids_or_none() == ()

    def test_duplicated_ids_are_rejected(self, initialized_store: SqliteLibraryStore) -> None:
        """同じ ID が 2 回ある並びは断り、前に保存していた ID を変えない。"""
        with pytest.raises(InvalidStoredDataError):
            initialized_store.save_known_kindle_book_ids(("K-9", "K-9"))

        assert initialized_store.load_known_kindle_book_ids_or_none() == ("K-2", "K-1")

    def test_saving_ids_keeps_snapshot(
        self, initialized_store: SqliteLibraryStore, sample_import: SnapshotImport
    ) -> None:
        """確かめ済みの ID の保存は、蔵書とユーザーデータを変えない。"""
        initialized_store.save_known_kindle_book_ids(("K-9",))

        assert _load(initialized_store) == sample_import.snapshot


class TestRevision:
    """書き込みの印。バックアップが、前の写しと同じ中身かを決めるのに使う。"""

    @pytest.mark.parametrize(
        "write",
        [
            lambda store, replacement: store.import_snapshot(replacement),
            lambda store, replacement: store.save(
                _changes_from_current(store, library=replacement.snapshot.library)
            ),
            lambda store, replacement: store.save(
                _changes_from_current(store, user_data=replacement.snapshot.user_data)
            ),
            lambda store, replacement: store.save_known_kindle_book_ids(("K-9",)),
        ],
        ids=["import", "save_library", "save_user_data", "save_known_kindle_book_ids"],
    )
    def test_each_kind_of_write_changes_revision(
        self,
        initialized_store: SqliteLibraryStore,
        database_path: Path,
        replacement_import: SnapshotImport,
        write: Callable[[SqliteLibraryStore, SnapshotImport], object],
    ) -> None:
        """取り込み、保存、確かめ済みの ID の保存のどれでも、印が別の値になる。"""
        revision_before = _read_revision(database_path)

        write(initialized_store, replacement_import)

        assert _read_revision(database_path) != revision_before

    def test_first_import_changes_revision(
        self, store: SqliteLibraryStore, database_path: Path, sample_import: SnapshotImport
    ) -> None:
        """初めての取り込みで、印が、表を作っただけのときとは別の値になる。"""
        revision_before = _read_revision(database_path)

        store.import_snapshot(sample_import)

        assert _read_revision(database_path) != revision_before

    def test_repeated_writes_of_same_content_get_distinct_revisions(
        self, initialized_store: SqliteLibraryStore, database_path: Path
    ) -> None:
        """同じ内容を続けて書き込んでも、書き込みのたびに、それまでのどれとも違う印になる。"""
        revisions = [_read_revision(database_path)]

        for _ in range(3):
            initialized_store.save_known_kindle_book_ids(("K-9",))
            revisions.append(_read_revision(database_path))

        assert len(set(revisions)) == len(revisions)

    def test_same_writes_on_two_databases_get_distinct_revisions(
        self, tmp_path: Path, sample_import: SnapshotImport
    ) -> None:
        """別々のデータベースに同じ回数だけ同じ内容を書き込んでも、印は重ならない。"""
        revisions = []
        for name in ("first.sqlite3", "second.sqlite3"):
            other_store = SqliteLibraryStore(tmp_path / name)
            other_store.prepare()
            other_store.import_snapshot(sample_import)
            revisions.append(_read_revision(tmp_path / name))

        assert revisions[0] != revisions[1]

    def test_rejected_write_keeps_revision(self, initialized_store: SqliteLibraryStore, database_path: Path) -> None:
        """断った書き込みでは、中身が変わらないので、印も変わらない。"""
        revision_before = _read_revision(database_path)

        with pytest.raises(InvalidStoredDataError):
            initialized_store.save_known_kindle_book_ids(("K-9", "K-9"))

        assert _read_revision(database_path) == revision_before

    def test_reading_keeps_revision(self, initialized_store: SqliteLibraryStore, database_path: Path) -> None:
        """読むだけでは、印は変わらない。"""
        revision_before = _read_revision(database_path)

        initialized_store.load_or_none()
        initialized_store.load_known_kindle_book_ids_or_none()

        assert _read_revision(database_path) == revision_before


class TestSnapshotRevision:
    """蔵書とユーザーデータの版。読んだ後にほかから書き換えられた内容を、上書きしないために使う。"""

    def test_import_returns_revision_that_load_returns(
        self, store: SqliteLibraryStore, sample_import: SnapshotImport
    ) -> None:
        """取り込みが返す版は、空でない文字列で、その後に読んだ版と同じである。"""
        revision = store.import_snapshot(sample_import)

        assert isinstance(revision, str)
        assert revision != ""
        assert _current_revision(store) == revision

    def test_save_returns_revision_that_load_returns(self, initialized_store: SqliteLibraryStore) -> None:
        """保存が返す版は、空でない文字列で、その後に読んだ版と同じである。"""
        revision = initialized_store.save(
            _changes_from_current(initialized_store, library=_single_book_library("B-first"))
        )

        assert isinstance(revision, str)
        assert revision != ""
        assert _current_revision(initialized_store) == revision

    @pytest.mark.parametrize(
        "write",
        [
            lambda store, replacement: store.import_snapshot(replacement),
            lambda store, replacement: store.save(
                _changes_from_current(store, library=replacement.snapshot.library)
            ),
            lambda store, replacement: store.save(
                _changes_from_current(store, user_data=replacement.snapshot.user_data)
            ),
        ],
        ids=["import", "save_library", "save_user_data"],
    )
    def test_write_of_snapshot_changes_revision(
        self,
        initialized_store: SqliteLibraryStore,
        replacement_import: SnapshotImport,
        write: Callable[[SqliteLibraryStore, SnapshotImport], object],
    ) -> None:
        """取り込みと、蔵書・ユーザーデータの保存のどれでも、版が別の値になる。"""
        revision_before = _current_revision(initialized_store)

        write(initialized_store, replacement_import)

        assert _current_revision(initialized_store) != revision_before

    def test_repeated_saves_of_same_content_get_distinct_revisions(
        self, initialized_store: SqliteLibraryStore
    ) -> None:
        """同じ内容を続けて保存しても、保存のたびに、それまでのどれとも違う版になる。"""
        revisions = [_current_revision(initialized_store)]

        for _ in range(3):
            revisions.append(
                initialized_store.save(
                    _changes_from_current(initialized_store, library=_single_book_library("B-same"))
                )
            )

        assert len(set(revisions)) == len(revisions)

    def test_saving_known_kindle_book_ids_keeps_revision(self, initialized_store: SqliteLibraryStore) -> None:
        """確かめ済みの ID の保存では、蔵書とユーザーデータの版は変わらない。"""
        revision_before = _current_revision(initialized_store)

        initialized_store.save_known_kindle_book_ids(("K-9",))

        assert _current_revision(initialized_store) == revision_before

    def test_reading_keeps_revision(self, initialized_store: SqliteLibraryStore) -> None:
        """読むだけでは、版は変わらない。"""
        revision_before = _current_revision(initialized_store)

        initialized_store.load_or_none()
        initialized_store.load_known_kindle_book_ids_or_none()

        assert _current_revision(initialized_store) == revision_before

    def test_revision_survives_new_store_instance(
        self, initialized_store: SqliteLibraryStore, database_path: Path
    ) -> None:
        """同じファイルを開き直した別の保存先からも、同じ版を読める。"""
        revision = _current_revision(initialized_store)
        reopened_store = SqliteLibraryStore(database_path)
        reopened_store.prepare()

        assert _current_revision(reopened_store) == revision

    def test_second_save_from_same_revision_is_rejected(self, initialized_store: SqliteLibraryStore) -> None:
        """同じ版を元にした 2 つの保存のうち、2 つ目は断る。"""
        base_revision = _current_revision(initialized_store)
        initialized_store.save(
            SnapshotChanges(library=_single_book_library("B-first"), user_data=None, base_revision=base_revision)
        )

        with pytest.raises(StoreConflictError):
            initialized_store.save(
                SnapshotChanges(library=_single_book_library("B-second"), user_data=None, base_revision=base_revision)
            )

    def test_rejected_save_keeps_content_of_first_save(
        self,
        initialized_store: SqliteLibraryStore,
        sample_import: SnapshotImport,
        replacement_import: SnapshotImport,
    ) -> None:
        """断った 2 つ目の保存は、蔵書もユーザーデータも変えず、1 つ目の保存の内容が残る。"""
        base_revision = _current_revision(initialized_store)
        first_library = _single_book_library("B-first")
        initialized_store.save(SnapshotChanges(library=first_library, user_data=None, base_revision=base_revision))

        with pytest.raises(StoreConflictError):
            initialized_store.save(
                SnapshotChanges(
                    library=_single_book_library("B-second"),
                    user_data=replacement_import.snapshot.user_data,
                    base_revision=base_revision,
                )
            )

        assert _load(initialized_store) == StoredSnapshot(
            library=first_library, user_data=sample_import.snapshot.user_data
        )

    def test_rejected_save_keeps_revisions(self, initialized_store: SqliteLibraryStore, database_path: Path) -> None:
        """断った保存では、中身が変わらないので、版も、バックアップ用の書き込みの印も変わらない。"""
        snapshot_revision_before = _current_revision(initialized_store)
        revision_before = _read_revision(database_path)

        with pytest.raises(StoreConflictError):
            initialized_store.save(
                SnapshotChanges(
                    library=_single_book_library("B-second"), user_data=None, base_revision=UNISSUED_REVISION
                )
            )

        assert _current_revision(initialized_store) == snapshot_revision_before
        assert _read_revision(database_path) == revision_before

    @pytest.mark.parametrize("base_revision", ["", UNISSUED_REVISION], ids=["empty", "never_issued"])
    def test_save_from_revision_never_issued_is_rejected(
        self, initialized_store: SqliteLibraryStore, base_revision: str
    ) -> None:
        """保存先が返したことのない版を元にした保存は断る。"""
        with pytest.raises(StoreConflictError):
            initialized_store.save(
                SnapshotChanges(library=_single_book_library("B-first"), user_data=None, base_revision=base_revision)
            )

    def test_save_with_revision_returned_by_save_is_accepted(self, initialized_store: SqliteLibraryStore) -> None:
        """保存が返した版を元にすれば、読み直さずに、続けて保存できる。"""
        second_library = _single_book_library("B-second")
        first_revision = initialized_store.save(
            _changes_from_current(initialized_store, library=_single_book_library("B-first"))
        )

        initialized_store.save(SnapshotChanges(library=second_library, user_data=None, base_revision=first_revision))

        assert _load(initialized_store).library == second_library

    def test_save_with_revision_returned_by_import_is_accepted(
        self, store: SqliteLibraryStore, sample_import: SnapshotImport
    ) -> None:
        """取り込みが返した版を元にすれば、読み直さずに保存できる。"""
        first_library = _single_book_library("B-first")
        imported_revision = store.import_snapshot(sample_import)

        store.save(SnapshotChanges(library=first_library, user_data=None, base_revision=imported_revision))

        assert _load(store).library == first_library

    def test_save_with_previous_revision_is_accepted_after_saving_known_kindle_book_ids(
        self, initialized_store: SqliteLibraryStore
    ) -> None:
        """確かめ済みの ID を保存した後も、その前に読んだ版を元にして保存できる。"""
        first_library = _single_book_library("B-first")
        base_revision = _current_revision(initialized_store)
        initialized_store.save_known_kindle_book_ids(("K-9",))

        initialized_store.save(SnapshotChanges(library=first_library, user_data=None, base_revision=base_revision))

        assert _load(initialized_store).library == first_library

    def test_save_with_previous_revision_is_rejected_after_replacing_import(
        self, initialized_store: SqliteLibraryStore, replacement_import: SnapshotImport
    ) -> None:
        """置き換えの取り込みの後は、その前に読んだ版を元にした保存を断り、取り込んだ内容が残る。"""
        base_revision = _current_revision(initialized_store)
        initialized_store.import_snapshot(replacement_import)

        with pytest.raises(StoreConflictError):
            initialized_store.save(
                SnapshotChanges(library=_single_book_library("B-first"), user_data=None, base_revision=base_revision)
            )

        assert _load(initialized_store) == replacement_import.snapshot

    def test_failed_save_keeps_revision(
        self, initialized_store: SqliteLibraryStore, user_data_json: dict[str, Any]
    ) -> None:
        """途中で失敗した保存では、中身が変わらないので、版も変わらない。"""
        revision_before = _current_revision(initialized_store)
        user_data_json["stats"] = {"averageRating": NOT_A_NUMBER}

        with pytest.raises(ValueError):
            initialized_store.save(
                SnapshotChanges(
                    library=_single_book_library("B-first"),
                    user_data=parse_user_data(user_data_json),
                    base_revision=revision_before,
                )
            )

        assert _current_revision(initialized_store) == revision_before

    def test_rejected_import_keeps_revision(
        self, initialized_store: SqliteLibraryStore, replacement_import: SnapshotImport
    ) -> None:
        """断った取り込みでは、中身が変わらないので、版も変わらない。"""
        revision_before = _current_revision(initialized_store)

        with pytest.raises(StoreAlreadyInitializedError):
            initialized_store.import_snapshot(replace(replacement_import, replace_existing=False))

        assert _current_revision(initialized_store) == revision_before

    def test_loaded_revision_is_one_stored_in_database(
        self, initialized_store: SqliteLibraryStore, database_path: Path
    ) -> None:
        """読んだ版は、データベースに付いている、蔵書とユーザーデータの版である。"""
        assert _current_revision(initialized_store) == _read_snapshot_revision(database_path)


class TestSqliteFailureDuringWrite:
    """書き込みの途中で SQLite が失敗したとき。蔵書を書き終えた後の、ユーザーデータの書き込みで失敗させる。"""

    WRITE_CASES = pytest.mark.parametrize(
        "write",
        [
            lambda store, replacement: store.save(
                _changes_from_current(
                    store, library=replacement.snapshot.library, user_data=replacement.snapshot.user_data
                )
            ),
            lambda store, replacement: store.import_snapshot(replacement),
        ],
        ids=["save_of_both", "replacing_import"],
    )

    @pytest.fixture
    def store_failing_at_user_data(
        self, initialized_store: SqliteLibraryStore, database_path: Path
    ) -> SqliteLibraryStore:
        """取り込み済みで、ユーザーデータのいちばん最後に書く表への追加を、SQLite が断る保存先。"""
        with closing(sqlite3.connect(database_path)) as connection:
            connection.execute(
                """
                CREATE TRIGGER reject_user_data_fields BEFORE INSERT ON user_data_fields
                BEGIN SELECT RAISE(ABORT, 'user_data_fields is not writable'); END
                """
            )
            connection.commit()
        return initialized_store

    @WRITE_CASES
    def test_is_reported_as_database_access_error(
        self,
        store_failing_at_user_data: SqliteLibraryStore,
        replacement_import: SnapshotImport,
        write: Callable[[SqliteLibraryStore, SnapshotImport], object],
    ) -> None:
        """sqlite3 の例外を原因に持つ、このアプリの例外になる。"""
        with pytest.raises(DatabaseAccessError) as error_info:
            write(store_failing_at_user_data, replacement_import)

        assert isinstance(error_info.value.__cause__, sqlite3.Error)

    @WRITE_CASES
    def test_changes_nothing(
        self,
        store_failing_at_user_data: SqliteLibraryStore,
        sample_import: SnapshotImport,
        replacement_import: SnapshotImport,
        write: Callable[[SqliteLibraryStore, SnapshotImport], object],
    ) -> None:
        """先に書き終えていた蔵書も取り消され、蔵書・ユーザーデータ・確かめ済みの ID は元のままである。"""
        with pytest.raises(DatabaseAccessError):
            write(store_failing_at_user_data, replacement_import)

        assert _load(store_failing_at_user_data) == sample_import.snapshot
        assert (
            store_failing_at_user_data.load_known_kindle_book_ids_or_none() == sample_import.known_kindle_book_ids
        )

    @WRITE_CASES
    def test_keeps_revisions(
        self,
        store_failing_at_user_data: SqliteLibraryStore,
        database_path: Path,
        replacement_import: SnapshotImport,
        write: Callable[[SqliteLibraryStore, SnapshotImport], object],
    ) -> None:
        """中身が変わらないので、版も、バックアップ用の書き込みの印も変わらない。"""
        snapshot_revision_before = _current_revision(store_failing_at_user_data)
        revision_before = _read_revision(database_path)

        with pytest.raises(DatabaseAccessError):
            write(store_failing_at_user_data, replacement_import)

        assert _current_revision(store_failing_at_user_data) == snapshot_revision_before
        assert _read_revision(database_path) == revision_before


class TestPrepare:
    """データベースを使える状態にする処理。"""

    def test_creates_missing_parent_folder(self, tmp_path: Path) -> None:
        """置き場所のフォルダがなければ、フォルダごと作る。"""
        database_path = tmp_path / "not" / "yet" / "book_log.sqlite3"

        SqliteLibraryStore(database_path).prepare()

        assert database_path.is_file()

    def test_second_prepare_keeps_data(
        self, initialized_store: SqliteLibraryStore, sample_import: SnapshotImport
    ) -> None:
        """prepare を 2 回呼んでも、取り込んだ中身は残る。"""
        initialized_store.prepare()

        assert _load(initialized_store) == sample_import.snapshot
        assert initialized_store.load_known_kindle_book_ids_or_none() == sample_import.known_kindle_book_ids

    def test_unknown_schema_version_is_rejected(self, database_path: Path) -> None:
        """知らない版のデータベースは、扱わずに断る。"""
        database_path.parent.mkdir(parents=True)
        with closing(sqlite3.connect(database_path)) as connection:
            connection.execute(f"PRAGMA user_version = {UNKNOWN_SCHEMA_VERSION}")

        with pytest.raises(UnsupportedDatabaseVersionError):
            SqliteLibraryStore(database_path).prepare()

    def test_unknown_schema_version_is_left_untouched(self, database_path: Path) -> None:
        """知らない版のデータベースには、表を作らず、版も書き換えない。"""
        database_path.parent.mkdir(parents=True)
        with closing(sqlite3.connect(database_path)) as connection:
            connection.execute(f"PRAGMA user_version = {UNKNOWN_SCHEMA_VERSION}")

        with pytest.raises(UnsupportedDatabaseVersionError):
            SqliteLibraryStore(database_path).prepare()

        with closing(sqlite3.connect(database_path)) as connection:
            (version,) = connection.execute("PRAGMA user_version").fetchone()
            tables = connection.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall()
        assert version == UNKNOWN_SCHEMA_VERSION
        assert tables == []

    def test_non_sqlite_file_is_reported_as_database_access_error(self, database_path: Path) -> None:
        """SQLite でないファイルを渡すと、sqlite3 の例外を原因に持つ、このアプリの例外になる。"""
        database_path.parent.mkdir(parents=True)
        database_path.write_text("これは SQLite のデータベースではありません。" * 10, encoding="utf-8")

        with pytest.raises(DatabaseAccessError) as error_info:
            SqliteLibraryStore(database_path).prepare()

        assert isinstance(error_info.value.__cause__, sqlite3.Error)

    def test_unusable_parent_folder_is_reported_as_database_access_error(self, tmp_path: Path) -> None:
        """置き場所のフォルダを作れないと、OS の例外を原因に持つ、このアプリの例外になる。"""
        blocking_file = tmp_path / "blocking-file"
        blocking_file.write_text("フォルダではない", encoding="utf-8")

        with pytest.raises(DatabaseAccessError) as error_info:
            SqliteLibraryStore(blocking_file / "book_log.sqlite3").prepare()

        assert isinstance(error_info.value.__cause__, OSError)


class TestCorruptStoredJson:
    """データベースの中の JSON が読めないとき。"""

    def test_unreadable_json_is_reported_as_database_access_error(
        self, initialized_store: SqliteLibraryStore, database_path: Path
    ) -> None:
        """列の値が JSON として読めないと、読み取りの例外を原因に持つ、このアプリの例外になる。"""
        with closing(sqlite3.connect(database_path)) as connection:
            connection.execute("UPDATE books SET record_json = '{' WHERE book_id = 'B-zeta'")
            connection.commit()

        with pytest.raises(DatabaseAccessError) as error_info:
            initialized_store.load_or_none()

        assert isinstance(error_info.value.__cause__, ValueError)


def test_library_parsed_from_json_round_trips_through_store(
    initialized_store: SqliteLibraryStore, library_json: dict[str, Any]
) -> None:
    """本文から読んだ蔵書を save して読み直すと、同じ蔵書になる。"""
    library_json["books"].reverse()
    reordered_library = parse_library(library_json)

    initialized_store.save(_changes_from_current(initialized_store, library=reordered_library))

    assert [book.book_id for book in _load(initialized_store).library.books] == ["B-mid", "B-alpha", "B-zeta"]
