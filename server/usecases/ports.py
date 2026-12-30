"""外の仕組み（保存先、取得のスクリプト）のインターフェース。内側の層はこの形だけを知り、SQLite やプロセスを直接は知らない。"""

from typing import Protocol

from server.domain.kindle_fetch_kind import KindleFetchKind
from server.domain.reading_log import ReadingLogFolderEntry
from server.domain.stored_data import LoadedSnapshot, SnapshotChanges, SnapshotImport


class LibraryStore(Protocol):
    """蔵書・ユーザーデータ・確かめ済みの Kindle の本の ID の保存先。"""

    def load_or_none(self) -> LoadedSnapshot | None:
        """保存されている蔵書とユーザーデータを読む。

        Returns:
            保存されている内容と、その版。まだ何も取り込んでいなければ None。

        Raises:
            DatabaseAccessError: 保存先を読めないとき。
        """
        ...

    def save(self, changes: SnapshotChanges) -> str:
        """変わった蔵書・ユーザーデータを保存する。両方あるときは、両方が保存されるか、どちらも保存されない。

        Args:
            changes: 保存する変更。

        Returns:
            保存した後の版。次に保存するときの `base_revision` に使う。

        Raises:
            StoreNotInitializedError: まだ何も取り込んでいないとき。
            StoreConflictError: 変更の元にした版が、保存先の今の版と違うとき。保存先は変えない。
            DatabaseAccessError: 保存先に書けないとき。保存先は呼ぶ前の内容のままである。
        """
        ...

    def import_snapshot(self, snapshot_import: SnapshotImport) -> str:
        """蔵書・ユーザーデータ・確かめ済みの ID を、まとめて取り込む。すべてが入るか、何も入らない。

        Args:
            snapshot_import: 取り込むデータ。

        Returns:
            取り込んだ後の版。次に保存するときの `base_revision` に使う。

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


class KindleFetchCommand(Protocol):
    """Kindle の本の一覧か、読書の記録を、Amazon から取得する処理。"""

    def run(self, kind: KindleFetchKind) -> bool:
        """取得し、終わるまで待つ。

        取得したものと、成功か失敗かの記録は、処理の側がファイルに書く。失敗したときは、記録を書けずに終わることもある。

        Args:
            kind: 取得するもの。

        Returns:
            取得に成功したら True、失敗したら False。

        Raises:
            KindleFetchLaunchError: 取得の処理を起動できなかったとき。
            KindleFetchInProgressError: このサーバーを通さない取得かサインイン（ターミナルやタイマーからのもの）の途中で、
                断られたとき。Amazon には問い合わせていない。
            KindleFetchLockUnavailableError: 取得とサインインを同時に 1 つだけにする仕組みがなく、取得を始められなかったとき。
                Amazon には問い合わせていない。
        """
        ...


class ReadingLogFolder(Protocol):
    """読んだ位置の控えを置く、この PC の中のフォルダ。"""

    def list_entries(self) -> tuple[ReadingLogFolderEntry, ...]:
        """フォルダの直下にあるものを、すべて返す。

        Returns:
            直下にあるもの。順は決まっていない。フォルダが空なら、空の並び。

        Raises:
            ReadingLogFolderNotFoundError: フォルダがないとき。
            ReadingLogAccessError: フォルダを読めないとき。
        """
        ...

    def read_text(self, name: str) -> str:
        """フォルダの直下のファイルの中身を、そのまま読む。

        Args:
            name: フォルダを含まない名前。`list_entries` が返した、ファイルの名前であること。

        Returns:
            ファイルの中身。改行も含めて、書かれているとおりの文字列。

        Raises:
            ReadingLogAccessError: ファイルを読めないとき、中身が UTF-8 の文字列でないとき。
        """
        ...
