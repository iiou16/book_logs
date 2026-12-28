"""API の本文の読み取りと、応答への変換のテスト。"""

from typing import Any

import pytest

from server.adapters.json_payload import (
    known_kindle_book_ids_to_json,
    loaded_snapshot_to_json,
    parse_known_kindle_book_ids_body,
    parse_library,
    parse_snapshot_changes,
    parse_snapshot_import,
    parse_user_data,
    revision_to_json,
)
from server.domain.errors import InvalidStoredDataError
from server.domain.stored_data import LoadedSnapshot, SnapshotImport

IMPORT_BODY_FIELDS = ("library", "userData", "knownKindleBookIds", "replaceExisting")
BASE_REVISION = "revision-read-before-editing"
"""変更の元にした版の例。"""
LOADED_REVISION = "revision-of-loaded-snapshot"
"""保存先から読んだ版の例。"""


class TestParseSnapshotChanges:
    """変更を保存する要求の本文の読み取り。"""

    def test_reads_library_and_user_data(
        self, library_json: dict[str, Any], user_data_json: dict[str, Any]
    ) -> None:
        """library と userData の両方があれば、両方を読む。"""
        changes = parse_snapshot_changes(
            {"baseRevision": BASE_REVISION, "library": library_json, "userData": user_data_json}
        )

        assert changes.library is not None
        assert changes.user_data is not None
        assert [book.book_id for book in changes.library.books] == ["B-zeta", "B-alpha", "B-mid"]
        assert [bookshelf.bookshelf_id for bookshelf in changes.user_data.bookshelves] == ["shelf-z", "shelf-a"]

    def test_library_only_leaves_user_data_none(self, library_json: dict[str, Any]) -> None:
        """library だけなら、ユーザーデータは「変わっていない」（None）になる。"""
        changes = parse_snapshot_changes({"baseRevision": BASE_REVISION, "library": library_json})

        assert changes.library is not None
        assert changes.user_data is None

    def test_user_data_only_leaves_library_none(self, user_data_json: dict[str, Any]) -> None:
        """userData だけなら、蔵書は「変わっていない」（None）になる。"""
        changes = parse_snapshot_changes({"baseRevision": BASE_REVISION, "userData": user_data_json})

        assert changes.library is None
        assert changes.user_data is not None

    def test_reads_base_revision(self, library_json: dict[str, Any]) -> None:
        """baseRevision を、変更の元にした版として読む。"""
        changes = parse_snapshot_changes({"baseRevision": BASE_REVISION, "library": library_json})

        assert changes.base_revision == BASE_REVISION

    def test_unknown_field_is_rejected(self, library_json: dict[str, Any]) -> None:
        """知らない項目があれば断る（項目名の書き誤りを、黙って捨てない）。"""
        with pytest.raises(InvalidStoredDataError):
            parse_snapshot_changes({"baseRevision": BASE_REVISION, "library": library_json, "userdata": {}})

    @pytest.mark.parametrize(
        "body",
        [{"baseRevision": BASE_REVISION}, {}, [], None, "library"],
        ids=["base_revision_only", "empty_object", "array", "null", "string"],
    )
    def test_body_without_any_change_is_rejected(self, body: Any) -> None:
        """library も userData もない本文と、オブジェクトでない本文は断る。"""
        with pytest.raises(InvalidStoredDataError):
            parse_snapshot_changes(body)

    def test_missing_base_revision_is_rejected(
        self, library_json: dict[str, Any], user_data_json: dict[str, Any]
    ) -> None:
        """baseRevision は省けない（元にした版が分からない変更を、照らし合わせずに保存しない）。"""
        with pytest.raises(InvalidStoredDataError):
            parse_snapshot_changes({"library": library_json, "userData": user_data_json})

    @pytest.mark.parametrize(
        "base_revision",
        ["", None, 1, True, [BASE_REVISION], {"revision": BASE_REVISION}],
        ids=["empty_string", "null", "number", "boolean", "array", "object"],
    )
    def test_base_revision_other_than_non_empty_string_is_rejected(
        self, library_json: dict[str, Any], base_revision: Any
    ) -> None:
        """baseRevision が、空でない文字列でなければ断る。"""
        with pytest.raises(InvalidStoredDataError):
            parse_snapshot_changes({"baseRevision": base_revision, "library": library_json})


class TestParseLibrary:
    """本文の library の読み取り。"""

    def test_keeps_whole_record_of_each_book(self, library_json: dict[str, Any]) -> None:
        """本の項目は、bookId も含めて、すべてそのまま持つ。"""
        library = parse_library(library_json)

        assert [book.record for book in library.books] == library_json["books"]

    @pytest.mark.parametrize(
        "last_import_date",
        [1700000000000, 1700000000000.5, "2026-12-28T00:00:00.000Z", None],
        ids=["integer", "float", "string", "null"],
    )
    def test_accepts_last_import_date(self, library_json: dict[str, Any], last_import_date: Any) -> None:
        """lastImportDate は、数・文字列・null のどれでも、型を変えずに読む。"""
        library_json["metadata"]["lastImportDate"] = last_import_date

        library = parse_library(library_json)

        assert library.last_import_date == last_import_date
        assert type(library.last_import_date) is type(last_import_date)

    def test_ignores_other_metadata_fields(self, library_json: dict[str, Any]) -> None:
        """metadata の、lastImportDate のほかの項目（冊数の集計など）があっても読める。"""
        library_json["metadata"]["totalBooks"] = 3

        library = parse_library(library_json)

        assert library.last_import_date == library_json["metadata"]["lastImportDate"]

    @pytest.mark.parametrize(
        "value",
        [
            [],
            {"metadata": {"lastImportDate": None}},
            {"books": []},
            {"books": {}, "metadata": {"lastImportDate": None}},
            {"books": [], "metadata": []},
            {"books": [], "metadata": {}},
            {"books": [], "metadata": {"lastImportDate": True}},
            {"books": [], "metadata": {"lastImportDate": False}},
            {"books": [], "metadata": {"lastImportDate": [2026]}},
            {"books": ["B-1"], "metadata": {"lastImportDate": None}},
            {"books": [{"title": "ID のない本"}], "metadata": {"lastImportDate": None}},
            {"books": [{"bookId": ""}], "metadata": {"lastImportDate": None}},
            {"books": [{"bookId": 1}], "metadata": {"lastImportDate": None}},
            {"books": [{"bookId": None}], "metadata": {"lastImportDate": None}},
            {"books": [{"bookId": "B-1"}, {"bookId": "B-2"}, {"bookId": "B-1"}], "metadata": {"lastImportDate": None}},
        ],
        ids=[
            "library_not_object",
            "books_missing",
            "metadata_missing",
            "books_not_array",
            "metadata_not_object",
            "last_import_date_missing",
            "last_import_date_true",
            "last_import_date_false",
            "last_import_date_array",
            "book_not_object",
            "book_id_missing",
            "book_id_empty",
            "book_id_number",
            "book_id_null",
            "book_id_duplicated",
        ],
    )
    def test_invalid_library_is_rejected(self, value: Any) -> None:
        """項目の不足、型の違い、bookId が空・重なる library は断る。"""
        with pytest.raises(InvalidStoredDataError):
            parse_library(value)


class TestParseUserData:
    """本文の userData の読み取り。"""

    def test_splits_separately_stored_fields(self, user_data_json: dict[str, Any]) -> None:
        """本棚・メモ・シリーズ設定を分け、残りの項目は、名前も値も確かめずにそのまま持つ。"""
        user_data = parse_user_data(user_data_json)

        assert [bookshelf.attributes for bookshelf in user_data.bookshelves] == user_data_json["bookshelves"]
        assert user_data.notes == user_data_json["notes"]
        assert user_data.series_overrides == user_data_json["seriesOverrides"]
        assert user_data.other_fields == {
            "settings": user_data_json["settings"],
            "bookOrder": user_data_json["bookOrder"],
            "exportDate": user_data_json["exportDate"],
            "version": user_data_json["version"],
        }

    def test_accepts_only_required_fields(self) -> None:
        """本棚・メモ・シリーズ設定だけの userData は、ほかの項目が空になる。"""
        user_data = parse_user_data({"bookshelves": [], "notes": {}, "seriesOverrides": {}})

        assert user_data.other_fields == {}

    @pytest.mark.parametrize(
        "value",
        [
            [],
            {"notes": {}, "seriesOverrides": {}},
            {"bookshelves": [], "seriesOverrides": {}},
            {"bookshelves": [], "notes": {}},
            {"bookshelves": {}, "notes": {}, "seriesOverrides": {}},
            {"bookshelves": [], "notes": [], "seriesOverrides": {}},
            {"bookshelves": [], "notes": {}, "seriesOverrides": None},
            {"bookshelves": ["shelf-1"], "notes": {}, "seriesOverrides": {}},
            {"bookshelves": [{"name": "ID のない本棚"}], "notes": {}, "seriesOverrides": {}},
            {"bookshelves": [{"id": ""}], "notes": {}, "seriesOverrides": {}},
            {"bookshelves": [{"id": 1}], "notes": {}, "seriesOverrides": {}},
            {"bookshelves": [{"id": "shelf-1"}, {"id": "shelf-1"}], "notes": {}, "seriesOverrides": {}},
        ],
        ids=[
            "user_data_not_object",
            "bookshelves_missing",
            "notes_missing",
            "series_overrides_missing",
            "bookshelves_not_array",
            "notes_not_object",
            "series_overrides_null",
            "bookshelf_not_object",
            "bookshelf_id_missing",
            "bookshelf_id_empty",
            "bookshelf_id_number",
            "bookshelf_id_duplicated",
        ],
    )
    def test_invalid_user_data_is_rejected(self, value: Any) -> None:
        """項目の不足、型の違い、本棚の id が空・重なる userData は断る。"""
        with pytest.raises(InvalidStoredDataError):
            parse_user_data(value)


class TestParseSnapshotImport:
    """取り込みの要求の本文の読み取り。"""

    def test_reads_all_fields(self, import_body: dict[str, Any]) -> None:
        """4 つの項目を読み、確かめ済みの ID は、本文の順のまま持つ。"""
        snapshot_import = parse_snapshot_import(import_body)

        assert isinstance(snapshot_import, SnapshotImport)
        assert [book.book_id for book in snapshot_import.snapshot.library.books] == ["B-zeta", "B-alpha", "B-mid"]
        assert snapshot_import.snapshot.user_data.notes == import_body["userData"]["notes"]
        assert snapshot_import.known_kindle_book_ids == ("K-2", "K-1")
        assert snapshot_import.replace_existing is False

    def test_null_known_kindle_book_ids_means_never_saved(self, import_body: dict[str, Any]) -> None:
        """knownKindleBookIds が null なら「1 つも保存していない」（None）になる。"""
        import_body["knownKindleBookIds"] = None

        snapshot_import = parse_snapshot_import(import_body)

        assert snapshot_import.known_kindle_book_ids is None

    def test_empty_known_kindle_book_ids_stays_empty(self, import_body: dict[str, Any]) -> None:
        """knownKindleBookIds が空の配列なら、None ではなく空の並びになる。"""
        import_body["knownKindleBookIds"] = []

        snapshot_import = parse_snapshot_import(import_body)

        assert snapshot_import.known_kindle_book_ids == ()

    def test_replace_existing_true_is_read(self, import_body: dict[str, Any]) -> None:
        """replaceExisting が true なら、置き換えの指定になる。"""
        import_body["replaceExisting"] = True

        snapshot_import = parse_snapshot_import(import_body)

        assert snapshot_import.replace_existing is True

    @pytest.mark.parametrize("missing_field", IMPORT_BODY_FIELDS, ids=IMPORT_BODY_FIELDS)
    def test_missing_field_is_rejected(self, import_body: dict[str, Any], missing_field: str) -> None:
        """4 つの項目は、どれも省けない。"""
        del import_body[missing_field]

        with pytest.raises(InvalidStoredDataError):
            parse_snapshot_import(import_body)

    def test_unknown_field_is_rejected(self, import_body: dict[str, Any]) -> None:
        """知らない項目があれば断る。"""
        import_body["replace"] = True

        with pytest.raises(InvalidStoredDataError):
            parse_snapshot_import(import_body)

    @pytest.mark.parametrize(
        "known_kindle_book_ids",
        [["K-1", "K-2", "K-1"], ["K-1", 2], ["K-1", None], ["K-1", ""], "K-1", {"K-1": True}],
        ids=["duplicated", "number_element", "null_element", "empty_element", "string", "object"],
    )
    def test_invalid_known_kindle_book_ids_is_rejected(
        self, import_body: dict[str, Any], known_kindle_book_ids: Any
    ) -> None:
        """knownKindleBookIds が、重なりのない、空でない文字列の配列でなければ断る。"""
        import_body["knownKindleBookIds"] = known_kindle_book_ids

        with pytest.raises(InvalidStoredDataError):
            parse_snapshot_import(import_body)

    @pytest.mark.parametrize(
        "replace_existing",
        [1, 0, "true", None],
        ids=["one", "zero", "string", "null"],
    )
    def test_non_boolean_replace_existing_is_rejected(
        self, import_body: dict[str, Any], replace_existing: Any
    ) -> None:
        """replaceExisting が真偽の値でなければ断る（1 や "true" を、置き換えの指定とみなさない）。"""
        import_body["replaceExisting"] = replace_existing

        with pytest.raises(InvalidStoredDataError):
            parse_snapshot_import(import_body)

    def test_invalid_library_is_rejected(self, import_body: dict[str, Any]) -> None:
        """library の形が違えば、取り込みの本文も断る。"""
        import_body["library"]["books"].append({"bookId": "B-zeta"})

        with pytest.raises(InvalidStoredDataError):
            parse_snapshot_import(import_body)


class TestParseKnownKindleBookIdsBody:
    """確かめ済みの ID を保存する要求の本文の読み取り。"""

    def test_reads_book_ids_in_order(self) -> None:
        """bookIds を、本文の順のまま読む。"""
        assert parse_known_kindle_book_ids_body({"bookIds": ["K-2", "K-1"]}) == ("K-2", "K-1")

    def test_reads_empty_book_ids(self) -> None:
        """空の配列は、空の並びとして読む。"""
        assert parse_known_kindle_book_ids_body({"bookIds": []}) == ()

    @pytest.mark.parametrize(
        "body",
        [
            [],
            {},
            {"bookIds": None},
            {"bookIds": "K-1"},
            {"bookIds": ["K-1", "K-1"]},
            {"bookIds": [1]},
            {"bookIds": [""]},
            {"bookIds": [], "extra": 1},
        ],
        ids=[
            "body_not_object",
            "book_ids_missing",
            "book_ids_null",
            "book_ids_string",
            "duplicated",
            "number_element",
            "empty_element",
            "unknown_field",
        ],
    )
    def test_invalid_body_is_rejected(self, body: Any) -> None:
        """形の違う本文は断る。保存の要求では、null（保存していない）も受け付けない。"""
        with pytest.raises(InvalidStoredDataError):
            parse_known_kindle_book_ids_body(body)


class TestResponseConversion:
    """保存されている内容の、応答への変換。"""

    def test_snapshot_before_import_is_not_initialized(self) -> None:
        """取り込み前は、initialized が false だけの応答になる。"""
        assert loaded_snapshot_to_json(None) == {"initialized": False}

    def test_snapshot_after_import_has_revision_library_and_user_data(
        self, sample_import: SnapshotImport, library_json: dict[str, Any], user_data_json: dict[str, Any]
    ) -> None:
        """取り込み後は、読んだ版と、読み取った本文と同じ library と userData を返す。"""
        response = loaded_snapshot_to_json(LoadedSnapshot(snapshot=sample_import.snapshot, revision=LOADED_REVISION))

        assert response == {
            "initialized": True,
            "revision": LOADED_REVISION,
            "library": library_json,
            "userData": user_data_json,
        }

    def test_library_metadata_has_only_last_import_date(self, sample_import: SnapshotImport) -> None:
        """冊数の集計は本から数え直せるので、metadata には lastImportDate だけを入れる。"""
        response = loaded_snapshot_to_json(LoadedSnapshot(snapshot=sample_import.snapshot, revision=LOADED_REVISION))

        assert list(response["library"]["metadata"]) == ["lastImportDate"]

    def test_revision_is_wrapped_in_object(self) -> None:
        """保存と取り込みの応答は、版を revision に入れたオブジェクトになる。"""
        assert revision_to_json(LOADED_REVISION) == {"revision": LOADED_REVISION}

    def test_never_saved_known_kindle_book_ids_is_null(self) -> None:
        """確かめ済みの ID を 1 度も保存していなければ、bookIds は null になる。"""
        assert known_kindle_book_ids_to_json(None) == {"bookIds": None}

    def test_empty_known_kindle_book_ids_is_empty_array(self) -> None:
        """空の並びを保存していれば、bookIds は null ではなく空の配列になる。"""
        assert known_kindle_book_ids_to_json(()) == {"bookIds": []}

    def test_known_kindle_book_ids_keep_order(self) -> None:
        """確かめ済みの ID は、保存した順のまま返す。"""
        assert known_kindle_book_ids_to_json(("K-2", "K-1")) == {"bookIds": ["K-2", "K-1"]}
