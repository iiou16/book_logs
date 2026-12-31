"""読んだ位置の控えのフォルダの中身を表す型。

控えの中の項目は、画面の側が決める。サーバーは、ファイルの名前と、読み解いていない中身だけを持つ。
"""

from dataclasses import dataclass


@dataclass(frozen=True)
class ReadingLogFolderEntry:
    """控えのフォルダの直下にあるもの 1 つ。

    Attributes:
        name: フォルダを含まない名前。
        is_file: ファイルなら True。フォルダなど、ファイルでないものなら False。
    """

    name: str
    is_file: bool


@dataclass(frozen=True)
class ReadingLogFile:
    """控え、取得の後の記録、読書のセッションの記録のどれかのファイル 1 つ。

    Attributes:
        name: フォルダを含まない名前。
        text: ファイルの中身。読み解いていない、そのままの文字列。
    """

    name: str
    text: str


@dataclass(frozen=True)
class ReadingLogFiles:
    """控えのフォルダの中身を、名前の形で分けたもの。

    Attributes:
        files: 名前が、控え、取得の後の記録、読書のセッションの記録の形に合うファイル。名前の順。
        other_names: 形に合わない名前のファイルと、フォルダの名前。名前の順。`.` で始まる名前は含まない。
    """

    files: tuple[ReadingLogFile, ...]
    other_names: tuple[str, ...]
