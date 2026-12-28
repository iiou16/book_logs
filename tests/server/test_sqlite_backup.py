"""バックアップのテスト。日時は引数で渡して固定する。"""

import sqlite3
from datetime import datetime, timedelta
from pathlib import Path

import pytest

from server.adapters.sqlite_backup import SqliteBackup
from server.adapters.sqlite_library_store import SqliteLibraryStore
from server.domain.errors import BackupError
from server.domain.stored_data import SnapshotImport

FIRST_BACKUP_TIME = datetime(2026, 12, 28, 9, 30, 15)
FIRST_BACKUP_FILE_NAME = "book_log-20261228-093015.sqlite3"
BACKUP_INTERVAL = timedelta(hours=1)
KEEP_COUNT = 2
GENEROUS_KEEP_COUNT = 30


def _backup_time(index: int) -> datetime:
    """index 回目（0 から）のバックアップに使う日時。回を追うごとに新しくなる。"""
    return FIRST_BACKUP_TIME + BACKUP_INTERVAL * index


def _file_names(folder: Path) -> list[str]:
    return sorted(path.name for path in folder.iterdir())


def _change_database(store: SqliteLibraryStore, marker: str) -> None:
    """データベースに 1 回書き込み、前の写しから変わった状態にする。"""
    store.save_known_kindle_book_ids((marker,))


@pytest.fixture
def backup_dir(tmp_path: Path) -> Path:
    """写しを置くフォルダの場所。フォルダはまだない。"""
    return tmp_path / "data" / "db-backups"


@pytest.fixture
def backup(database_path: Path, backup_dir: Path) -> SqliteBackup:
    """残す数に余裕のあるバックアップ。"""
    return SqliteBackup(database_path, backup_dir, GENEROUS_KEEP_COUNT)


class TestBeforeImport:
    """まだ何も取り込んでいないデータベース。"""

    def test_returns_none(self, store: SqliteLibraryStore, backup: SqliteBackup) -> None:
        """取り込み前は、写さずに None を返す。"""
        assert backup.back_up_if_changed(FIRST_BACKUP_TIME) is None

    def test_creates_no_backup_file(self, store: SqliteLibraryStore, backup: SqliteBackup, backup_dir: Path) -> None:
        """取り込み前は、写しのファイルを作らない。"""
        backup.back_up_if_changed(FIRST_BACKUP_TIME)

        assert _file_names(backup_dir) == []


class TestCreatingBackup:
    """取り込み済みのデータベースの写し。"""

    def test_creates_file_named_after_given_time(
        self, initialized_store: SqliteLibraryStore, backup: SqliteBackup, backup_dir: Path
    ) -> None:
        """渡した日時の名前で、写しを作って返す。"""
        backup_path = backup.back_up_if_changed(FIRST_BACKUP_TIME)

        assert backup_path == backup_dir / FIRST_BACKUP_FILE_NAME
        assert _file_names(backup_dir) == [FIRST_BACKUP_FILE_NAME]

    def test_backup_is_readable_database_with_same_content(
        self, initialized_store: SqliteLibraryStore, backup: SqliteBackup, sample_import: SnapshotImport
    ) -> None:
        """写しは SQLite のデータベースとして読め、元と同じ中身を持つ（R-バックアップ-2）。"""
        backup_path = backup.back_up_if_changed(FIRST_BACKUP_TIME)

        assert backup_path is not None
        restored_store = SqliteLibraryStore(backup_path)
        assert restored_store.load_or_none() == sample_import.snapshot
        assert restored_store.load_known_kindle_book_ids_or_none() == sample_import.known_kindle_book_ids

    def test_leaves_no_temporary_file(
        self, initialized_store: SqliteLibraryStore, backup: SqliteBackup, backup_dir: Path
    ) -> None:
        """写した後に、書いている途中の名前（.tmp）のファイルが残らない。"""
        backup.back_up_if_changed(FIRST_BACKUP_TIME)

        assert [name for name in _file_names(backup_dir) if name.endswith(".tmp")] == []

    def test_does_not_change_source_database(
        self, initialized_store: SqliteLibraryStore, backup: SqliteBackup, sample_import: SnapshotImport
    ) -> None:
        """写しても、元のデータベースの中身は変わらない。"""
        backup.back_up_if_changed(FIRST_BACKUP_TIME)

        assert initialized_store.load_or_none() == sample_import.snapshot


class TestSkippingUnchangedDatabase:
    """前の写しから変わっていないときの扱い（R-バックアップ-1）。"""

    def test_second_backup_without_change_returns_none(
        self, initialized_store: SqliteLibraryStore, backup: SqliteBackup
    ) -> None:
        """変わっていなければ、2 回目は None を返す。"""
        backup.back_up_if_changed(_backup_time(0))

        assert backup.back_up_if_changed(_backup_time(1)) is None

    def test_second_backup_without_change_adds_no_file(
        self, initialized_store: SqliteLibraryStore, backup: SqliteBackup, backup_dir: Path
    ) -> None:
        """変わっていなければ、写しは増えない。"""
        backup.back_up_if_changed(_backup_time(0))

        backup.back_up_if_changed(_backup_time(1))

        assert _file_names(backup_dir) == [FIRST_BACKUP_FILE_NAME]

    def test_unchanged_check_survives_new_backup_instance(
        self, initialized_store: SqliteLibraryStore, database_path: Path, backup_dir: Path
    ) -> None:
        """変わっていないかは写しのファイルから決めるので、サーバーを起動し直した後（別のインスタンス）でも写しは増えない。"""
        SqliteBackup(database_path, backup_dir, GENEROUS_KEEP_COUNT).back_up_if_changed(_backup_time(0))

        second_result = SqliteBackup(database_path, backup_dir, GENEROUS_KEEP_COUNT).back_up_if_changed(
            _backup_time(1)
        )

        assert second_result is None

    def test_backup_after_change_adds_file(
        self, initialized_store: SqliteLibraryStore, backup: SqliteBackup, backup_dir: Path
    ) -> None:
        """変わっていれば、新しい写しが増える。"""
        backup.back_up_if_changed(_backup_time(0))
        _change_database(initialized_store, "K-changed")

        second_path = backup.back_up_if_changed(_backup_time(1))

        assert second_path == backup_dir / "book_log-20261228-103015.sqlite3"
        assert _file_names(backup_dir) == [FIRST_BACKUP_FILE_NAME, "book_log-20261228-103015.sqlite3"]

    def test_backup_after_change_has_new_content(
        self, initialized_store: SqliteLibraryStore, backup: SqliteBackup
    ) -> None:
        """変わった後の写しは、変わった後の中身を持つ。"""
        backup.back_up_if_changed(_backup_time(0))
        _change_database(initialized_store, "K-changed")

        second_path = backup.back_up_if_changed(_backup_time(1))

        assert second_path is not None
        assert SqliteLibraryStore(second_path).load_known_kindle_book_ids_or_none() == ("K-changed",)

    def test_broken_latest_backup_is_replaced_by_new_one(
        self, initialized_store: SqliteLibraryStore, backup: SqliteBackup, backup_dir: Path
    ) -> None:
        """いちばん新しい写しが壊れていたら、変わっていなくても作り直す。"""
        first_path = backup.back_up_if_changed(_backup_time(0))
        assert first_path is not None
        first_path.write_bytes(b"broken backup " * 100)

        second_path = backup.back_up_if_changed(_backup_time(1))

        assert second_path is not None
        assert SqliteLibraryStore(second_path).load_or_none() is not None


class TestRemovingOldBackups:
    """残す数を超えた写しの扱い（R-バックアップ-3）。"""

    @pytest.fixture
    def limited_backup(self, database_path: Path, backup_dir: Path) -> SqliteBackup:
        return SqliteBackup(database_path, backup_dir, KEEP_COUNT)

    def _back_up_with_changes(self, store: SqliteLibraryStore, backup: SqliteBackup, count: int) -> list[Path]:
        """書き込みを挟みながら count 回写し、作った写しを古い順に返す。"""
        backup_paths = []
        for index in range(count):
            _change_database(store, f"K-{index}")
            backup_path = backup.back_up_if_changed(_backup_time(index))
            assert backup_path is not None
            backup_paths.append(backup_path)
        return backup_paths

    def test_oldest_backups_are_removed_beyond_keep_count(
        self, initialized_store: SqliteLibraryStore, limited_backup: SqliteBackup, backup_dir: Path
    ) -> None:
        """残す数を超えたら、古いものから消え、新しいものが残る。"""
        backup_paths = self._back_up_with_changes(initialized_store, limited_backup, KEEP_COUNT + 2)

        assert _file_names(backup_dir) == [path.name for path in backup_paths[-KEEP_COUNT:]]

    def test_backups_within_keep_count_are_all_kept(
        self, initialized_store: SqliteLibraryStore, limited_backup: SqliteBackup, backup_dir: Path
    ) -> None:
        """残す数ちょうどまでは、1 つも消さない。"""
        backup_paths = self._back_up_with_changes(initialized_store, limited_backup, KEEP_COUNT)

        assert _file_names(backup_dir) == [path.name for path in backup_paths]

    @pytest.mark.parametrize(
        "other_file_name",
        [
            "library.json",
            "book_log-20200101-000000.sqlite3.bak",
            "book_log-2020-01-01.sqlite3",
            "copy-of-book_log-20200101-000000.sqlite3",
            "book_log-20200101-000000.sqlite3.tmp",
        ],
        ids=["unrelated", "extra_suffix", "other_date_format", "extra_prefix", "temporary_suffix"],
    )
    def test_files_with_other_names_are_not_removed(
        self,
        initialized_store: SqliteLibraryStore,
        limited_backup: SqliteBackup,
        backup_dir: Path,
        other_file_name: str,
    ) -> None:
        """写しの名前の形に合わないファイルは、いちばん古く見えても消さず、残す数にも数えない。"""
        backup_dir.mkdir(parents=True)
        (backup_dir / other_file_name).write_text("利用者が置いたファイル", encoding="utf-8")

        backup_paths = self._back_up_with_changes(initialized_store, limited_backup, KEEP_COUNT + 1)

        assert _file_names(backup_dir) == sorted(
            [other_file_name, *(path.name for path in backup_paths[-KEEP_COUNT:])]
        )


class TestFailure:
    """写せないとき。"""

    def test_file_at_backup_folder_location_raises_backup_error(
        self, initialized_store: SqliteLibraryStore, database_path: Path, tmp_path: Path
    ) -> None:
        """写し先のフォルダの場所に普通のファイルがあると、OS の例外を原因に持つ BackupError になる。"""
        blocking_file = tmp_path / "db-backups"
        blocking_file.write_text("フォルダではない", encoding="utf-8")
        backup = SqliteBackup(database_path, blocking_file, GENEROUS_KEEP_COUNT)

        with pytest.raises(BackupError) as error_info:
            backup.back_up_if_changed(FIRST_BACKUP_TIME)

        assert isinstance(error_info.value.__cause__, OSError)

    def test_unreadable_database_raises_backup_error(self, tmp_path: Path, backup_dir: Path) -> None:
        """元のデータベースを読めないと、sqlite3 の例外を原因に持つ BackupError になる。"""
        backup = SqliteBackup(tmp_path / "missing.sqlite3", backup_dir, GENEROUS_KEEP_COUNT)

        with pytest.raises(BackupError) as error_info:
            backup.back_up_if_changed(FIRST_BACKUP_TIME)

        assert isinstance(error_info.value.__cause__, sqlite3.Error)

    @pytest.mark.parametrize("keep_count", [0, -1], ids=["zero", "negative"])
    def test_keep_count_below_one_is_rejected(self, database_path: Path, backup_dir: Path, keep_count: int) -> None:
        """残す数が 1 未満だと、写しをすべて消すことになるので、作る時点で断る。"""
        with pytest.raises(ValueError):
            SqliteBackup(database_path, backup_dir, keep_count)
