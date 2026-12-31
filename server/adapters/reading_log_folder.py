"""読んだ位置の控えのフォルダを、ファイルシステムから読む。"""

from pathlib import Path

from server.domain.errors import ReadingLogAccessError, ReadingLogFolderNotFoundError
from server.domain.reading_log import ReadingLogFolderEntry


class FileSystemReadingLogFolder:
    """この PC のディスクの上の、控えのフォルダ。"""

    def __init__(self, directory: Path) -> None:
        """フォルダの場所を受け取る。

        Args:
            directory: 控えのフォルダ。まだなくてもよい（取得も、過去の記録の取り込みも、1 度もしていないとき）。
        """
        self._directory = directory

    def list_entries(self) -> tuple[ReadingLogFolderEntry, ...]:
        """フォルダの直下にあるものを、すべて返す。

        Returns:
            直下にあるもの。順は決まっていない。フォルダが空なら、空の並び。

        Raises:
            ReadingLogFolderNotFoundError: フォルダがないとき。
            ReadingLogAccessError: フォルダを読めないとき（フォルダでない、読む権限がない、など）。
        """
        try:
            return tuple(
                ReadingLogFolderEntry(name=path.name, is_file=path.is_file()) for path in self._directory.iterdir()
            )
        except FileNotFoundError as error:
            raise ReadingLogFolderNotFoundError(
                f"読んだ位置の控えのフォルダ（{self._directory}）が、まだありません"
            ) from error
        except OSError as error:
            raise ReadingLogAccessError(
                f"読んだ位置の控えのフォルダ（{self._directory}）を読めません: {error}"
            ) from error

    def read_text(self, name: str) -> str:
        """フォルダの直下のファイルの中身を、そのまま読む。

        Args:
            name: フォルダを含まない名前。`list_entries` が返した、ファイルの名前であること。

        Returns:
            ファイルの中身。改行も含めて、書かれているとおりの文字列。

        Raises:
            ReadingLogAccessError: ファイルを読めないとき、中身が UTF-8 の文字列でないとき。
        """
        path = self._directory / name
        try:
            # 文字列として読むと、改行が置き換えられる。書かれているとおりに渡すために、バイト列から読む
            content = path.read_bytes()
        except OSError as error:
            raise ReadingLogAccessError(f"読んだ位置の控えのファイル（{path}）を読めません: {error}") from error
        try:
            return content.decode("utf-8")
        except UnicodeDecodeError as error:
            raise ReadingLogAccessError(
                f"読んだ位置の控えのファイル（{path}）の中身が、UTF-8 の文字列ではありません: {error}"
            ) from error
