"""保存先のインターフェース。HTTP の層はこの形だけを知り、SQLite を直接は知らない。"""

from typing import Protocol

from server.domain.stored_data import SnapshotChanges, SnapshotImport, StoredSnapshot


class LibraryStore(Protocol):
    """蔵書・ユーザーデータ・確かめ済みの Kindle の本の ID の保存先。"""

    def load_or_none(self) -> StoredSnapshot | None:
        """保存されている蔵書とユーザーデータを読む。

        Returns:
            保存されている内容。まだ何も取り込んでいなければ None。

        Raises:
            DatabaseAccessError: 保存先を読めないとき。
        """
        ...

    def save(self, changes: SnapshotChanges) -> None:
        """変わった蔵書・ユーザーデータを保存する。両方あるときは、両方が保存されるか、どちらも保存されない。

        Args:
            changes: 保存する変更。

        Raises:
            StoreNotInitializedError: まだ何も取り込んでいないとき。
            DatabaseAccessError: 保存先に書けないとき。保存先は呼ぶ前の内容のままである。
        """
        ...

    def import_snapshot(self, snapshot_import: SnapshotImport) -> None:
        """蔵書・ユーザーデータ・確かめ済みの ID を、まとめて取り込む。すべてが入るか、何も入らない。

        Args:
            snapshot_import: 取り込むデータ。

        Raises:
            StoreAlreadyInitializedError: 取り込み済みで、置き換えを指定していないとき。
            DatabaseAccessError: 保存先に書けないとき。保存先は呼ぶ前の内容のままである。
        """
        ...

    def load_known_kindle_book_ids_or_none(self) -> tuple[str, ...] | None:
        """確かめ済みの Kindle の本の ID を読む。

        Returns:
            保存した順の ID。1 度も保存していなければ None。

        Raises:
            DatabaseAccessError: 保存先を読めないとき。
        """
        ...

    def save_known_kindle_book_ids(self, book_ids: tuple[str, ...]) -> None:
        """確かめ済みの Kindle の本の ID を保存する。前に保存していた ID は置き換える。

        Args:
            book_ids: 確かめ済みの本の ID。重なりのない並び。

        Raises:
            InvalidStoredDataError: 同じ ID が 2 回以上あるとき。
            DatabaseAccessError: 保存先に書けないとき。
        """
        ...
