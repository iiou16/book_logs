"""サーバーのテストで共有する fixture。テストごとに新しい値と、一時フォルダのデータベースを作る。"""

from pathlib import Path
from typing import Any

import pytest

from server.adapters.json_payload import parse_snapshot_import
from server.adapters.sqlite_library_store import SqliteLibraryStore
from server.domain.stored_data import SnapshotImport


@pytest.fixture
def library_json() -> dict[str, Any]:
    """本文の library の形の値。本の ID も項目名も、文字の順とは違う並びにしてある。"""
    return {
        "books": [
            {
                "bookId": "B-zeta",
                "title": "吾輩は猫である",
                "authors": ["夏目 漱石"],
                "rating": 5,
                "progress": 0.5,
                "acquiredTime": 1700000000000,
                "memo": None,
                "isFavorite": True,
                "series": {"name": "漱石全集", "volume": 1},
            },
            {"title": "項目の少ない本", "bookId": "B-alpha"},
            {"bookId": "B-mid", "title": "三四郎", "isFavorite": False, "tags": []},
        ],
        "metadata": {"lastImportDate": 1700000000000},
    }


@pytest.fixture
def user_data_json() -> dict[str, Any]:
    """本文の userData の形の値。メモとシリーズ設定は、蔵書にない本の ID も持つ。"""
    return {
        "settings": {"viewMode": "grid", "booksPerPage": 50, "showCovers": True},
        "bookOrder": {"all": ["B-mid", "B-zeta", "B-alpha"]},
        "exportDate": "2026-12-28T00:00:00.000Z",
        "version": "2.0",
        "bookshelves": [
            {"id": "shelf-z", "name": "積読", "books": ["B-zeta", "B-alpha"], "isPublic": False},
            {"id": "shelf-a", "name": "お気に入り", "books": [], "description": None},
        ],
        "notes": {
            "B-zeta": {"memo": "名前はまだ無い", "rating": 5},
            "B-gone": {"memo": "蔵書から消した本のメモ"},
            "B-alpha": {"memo": ""},
        },
        "seriesOverrides": {
            "B-zeta": {"seriesName": "漱石全集", "volume": 1},
            "B-alpha": {"seriesName": None},
        },
    }


@pytest.fixture
def import_body(library_json: dict[str, Any], user_data_json: dict[str, Any]) -> dict[str, Any]:
    """取り込みの要求の本文の形の値。"""
    return {
        "library": library_json,
        "userData": user_data_json,
        "knownKindleBookIds": ["K-2", "K-1"],
        "replaceExisting": False,
    }


@pytest.fixture
def sample_import(import_body: dict[str, Any]) -> SnapshotImport:
    """取り込むデータ。置き換えは指定していない。"""
    return parse_snapshot_import(import_body)


@pytest.fixture
def database_path(tmp_path: Path) -> Path:
    """一時フォルダの中の、データベースのファイルの場所。ファイルはまだない。"""
    return tmp_path / "database" / "book_log.sqlite3"


@pytest.fixture
def store(database_path: Path) -> SqliteLibraryStore:
    """表を作っただけの、まだ何も取り込んでいない保存先。"""
    prepared_store = SqliteLibraryStore(database_path)
    prepared_store.prepare()
    return prepared_store


@pytest.fixture
def initialized_store(store: SqliteLibraryStore, sample_import: SnapshotImport) -> SqliteLibraryStore:
    """sample_import を取り込み済みの保存先。"""
    store.import_snapshot(sample_import)
    return store
