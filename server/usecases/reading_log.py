"""読んだ位置の控えのフォルダの中身を、画面に渡すためにまとめる。"""

import re

from server.domain.reading_log import ReadingLogFile, ReadingLogFiles
from server.usecases.ports import ReadingLogFolder

READING_LOG_FILE_NAME_PATTERN = re.compile(r"\d{8}T\d{6}Z-[0-9a-f]{8}\.(snapshot|followup|sessions)\.json", re.ASCII)
"""控え（`.snapshot.json`）、取得の後の記録（`.followup.json`）、読書のセッションの記録（`.sessions.json`）の、ファイルの名前の形。名前の全体に当てて使う。

画面の側（js/domain/reading-log.js）が名前から種類を読む決まりと、同じにしておく。
違うと、画面が読めるファイルを、ここで形に合わない名前として落としてしまう。
"""

IN_PROGRESS_NAME_PREFIX = "."
"""書き出しの途中のファイルの、名前の始まり。書き終わると、控えの名前に変わる。"""


class ReadingLogService:
    """控えのフォルダのファイルを、名前の形で分けて返す。

    中身の形は確かめない。形を確かめるのは、画面の側だけである。
    """

    def __init__(self, folder: ReadingLogFolder) -> None:
        """控えのフォルダを受け取る。

        Args:
            folder: 読んだ位置の控えを置くフォルダ。
        """
        self._folder = folder

    def load(self) -> ReadingLogFiles:
        """控えのフォルダの中身を読む。

        Returns:
            名前が、控え・取得の後の記録・読書のセッションの記録の形に合うファイル（中身つき）と、それ以外の名前。どちらも名前の順。
            `.` で始まる名前は、どちらにも入れない。フォルダが空なら、どちらも空。

        Raises:
            ReadingLogFolderNotFoundError: フォルダがないとき（取得も、過去の記録の取り込みも、1 度もしていない）。
            ReadingLogAccessError: フォルダか、形に合う名前のファイルを読めないとき、中身が UTF-8 の文字列でないとき。
                読めたファイルだけを返すことはしない。控えが欠けたまま、履歴が組み立てられるのを防ぐためである。
        """
        entries = sorted(
            (entry for entry in self._folder.list_entries() if not entry.name.startswith(IN_PROGRESS_NAME_PREFIX)),
            key=lambda entry: entry.name,
        )
        log_file_names = [
            entry.name
            for entry in entries
            if entry.is_file and READING_LOG_FILE_NAME_PATTERN.fullmatch(entry.name) is not None
        ]
        return ReadingLogFiles(
            files=tuple(ReadingLogFile(name=name, text=self._folder.read_text(name)) for name in log_file_names),
            other_names=tuple(entry.name for entry in entries if entry.name not in log_file_names),
        )
