"""SQLite のデータベースの写しを、バックアップのフォルダに残す。"""

import re
import sqlite3
from contextlib import closing
from datetime import datetime
from pathlib import Path
from typing import NamedTuple

from server.domain.errors import BackupError

BACKUP_FILE_PATTERN = re.compile(r"^book_log-\d{8}-\d{6}\.sqlite3$")
"""このモジュールが作る写しの名前。古い写しを消すときは、この形の名前のファイルだけを消す。"""

BACKUP_FILE_NAME_FORMAT = "book_log-%Y%m%d-%H%M%S.sqlite3"
"""写しの名前。日時は名前の順が古い順になる形にする。"""

TEMPORARY_SUFFIX = ".tmp"
"""写している途中のファイルの名前に付ける。"""

_STATE_QUERY = "SELECT initialized, revision FROM store_state"


class _StoreState(NamedTuple):
    """データベースの状態。

    Attributes:
        initialized: 取り込み済みか。
        revision: 最後の書き込みの印。書き込みのたびに変わる。
    """

    initialized: bool
    revision: str


def _read_state(database_path: Path) -> _StoreState:
    """データベースの状態を読む。データベースは書き換えない。"""
    with closing(sqlite3.connect(f"{database_path.as_uri()}?mode=ro", uri=True)) as connection:
        initialized, revision = connection.execute(_STATE_QUERY).fetchone()
    return _StoreState(bool(initialized), revision)


class SqliteBackup:
    """データベースの写しを作り、古い写しを消す。"""

    def __init__(self, database_path: Path, backup_dir: Path, keep_count: int) -> None:
        """
        Args:
            database_path: 写す元のデータベース。表が作られていること。
            backup_dir: 写しを置くフォルダ。なければ作る。
            keep_count: 残す写しの数。1 以上。

        Raises:
            ValueError: keep_count が 1 未満のとき。
        """
        if keep_count < 1:
            raise ValueError(f"残す写しの数は 1 以上にしてください: {keep_count}")
        self._database_path = database_path
        self._backup_dir = backup_dir
        self._keep_count = keep_count

    def back_up_if_changed(self, now: datetime) -> Path | None:
        """データベースが前の写しから変わっていれば写しを作り、残す数を超えた古い写しを消す。

        Args:
            now: 写しの名前に使う日時。

        Returns:
            作った写しのファイル。まだ何も取り込んでいないときと、前の写しから変わっていないときは、作らずに None。

        Raises:
            BackupError: フォルダを作れないとき、データベースを読めないとき、いちばん新しい写しを読めないとき、
                写しを書けないとき、古い写しを消せないとき。
        """
        try:
            self._backup_dir.mkdir(parents=True, exist_ok=True)
            state = _read_state(self._database_path)
            if not state.initialized or self._latest_backup_has(state.revision):
                return None
            backup_path = self._backup_dir / now.strftime(BACKUP_FILE_NAME_FORMAT)
            self._copy_database(backup_path)
            self._remove_old_backups(backup_path)
        except (OSError, sqlite3.Error) as error:
            # どちらも「バックアップを残せなかった」という同じ失敗として、呼び出し元に伝える
            raise BackupError(
                f"データベースのバックアップを作れませんでした（{self._backup_dir}）: {error}"
            ) from error
        return backup_path

    def _list_backups(self) -> list[Path]:
        """今ある写しを、古い順に返す。"""
        return sorted(path for path in self._backup_dir.iterdir() if BACKUP_FILE_PATTERN.match(path.name))

    def _latest_backup_has(self, revision: str) -> bool:
        """いちばん新しい写しが、同じ書き込みの印を持つ（同じ中身である）かを返す。写しがなければ False。

        Raises:
            BackupError: いちばん新しい写しを読めないとき。
        """
        backups = self._list_backups()
        if not backups:
            return False
        try:
            backup_state = _read_state(backups[-1])
        except sqlite3.DatabaseError as error:
            # 読めない写しを数に入れたまま進むと、古い写しを消すときに、読める写しのほうが消える。
            # 黙って続けずに止め、利用者に写しを確かめてもらう
            raise BackupError(
                f"いちばん新しいバックアップ（{backups[-1]}）を読めません。壊れているなら、"
                f"このファイルを別の場所へ移してから、もう一度起動してください: {error}"
            ) from error
        return backup_state.revision == revision

    def _copy_database(self, backup_path: Path) -> None:
        """データベースを写す。別名で書き終えてから名前を付け替え、書いている途中のファイルが写しとして見えないようにする。"""
        temporary_path = backup_path.with_name(backup_path.name + TEMPORARY_SUFFIX)
        temporary_path.unlink(missing_ok=True)
        with (
            closing(sqlite3.connect(f"{self._database_path.as_uri()}?mode=ro", uri=True)) as source,
            closing(sqlite3.connect(temporary_path)) as destination,
        ):
            source.backup(destination)
        temporary_path.replace(backup_path)

    def _remove_old_backups(self, created_backup: Path) -> None:
        """残す数を超えた写しを、古いものから消す。

        PC の時計が戻っていると、今作った写しの名前がいちばん古くなる。それを消さないように、今作った写しは数えずに残す。
        """
        older_backups = [path for path in self._list_backups() if path != created_backup]
        for old_backup in older_backups[: max(len(older_backups) - (self._keep_count - 1), 0)]:
            old_backup.unlink()
