"""控えのフォルダのファイルを、名前の形で分けて返す処理のテスト。フォルダは、テストの中の代わりを使う。"""

import pytest

from server.domain.errors import ReadingLogAccessError, ReadingLogFolderNotFoundError
from server.domain.reading_log import ReadingLogFile, ReadingLogFiles, ReadingLogFolderEntry
from server.usecases.reading_log import ReadingLogService

SNAPSHOT_NAME = "20261230T153002Z-3f9a1c2e.snapshot.json"
FOLLOWUP_NAME = "20261230T153002Z-3f9a1c2e.followup.json"
SESSIONS_NAME = "20261231T030002Z-7b2d9e10.sessions.json"


class InMemoryReadingLogFolder:
    """名前と中身を、テストが決めるフォルダ。中身が None の名前は、フォルダとして扱う。"""

    def __init__(self, text_by_name: dict[str, str | None]) -> None:
        self._text_by_name = text_by_name
        self.read_names: list[str] = []

    def list_entries(self) -> tuple[ReadingLogFolderEntry, ...]:
        return tuple(
            ReadingLogFolderEntry(name=name, is_file=text is not None) for name, text in self._text_by_name.items()
        )

    def read_text(self, name: str) -> str:
        self.read_names.append(name)
        text = self._text_by_name[name]
        assert text is not None
        return text


class RaisingReadingLogFolder:
    """並べるときか、読むときに、決めた例外を投げるフォルダ。"""

    def __init__(self, names: tuple[str, ...], error: Exception, *, fails_on_list: bool) -> None:
        self._names = names
        self._error = error
        self._fails_on_list = fails_on_list

    def list_entries(self) -> tuple[ReadingLogFolderEntry, ...]:
        if self._fails_on_list:
            raise self._error
        return tuple(ReadingLogFolderEntry(name=name, is_file=True) for name in self._names)

    def read_text(self, name: str) -> str:
        raise self._error


def test_snapshot_and_followup_files_are_returned_in_name_order_with_their_text() -> None:
    """控えと、取得の後の記録は、フォルダが返した順によらず、名前の順に、中身と一緒に返す（R-控え-6）。"""
    earlier_snapshot_name = "20261229T153002Z-0a1b2c3d.snapshot.json"
    folder = InMemoryReadingLogFolder({SNAPSHOT_NAME: "snapshot", earlier_snapshot_name: "earlier", FOLLOWUP_NAME: "followup"})

    loaded = ReadingLogService(folder).load()

    assert loaded == ReadingLogFiles(
        files=(
            ReadingLogFile(name=earlier_snapshot_name, text="earlier"),
            ReadingLogFile(name=FOLLOWUP_NAME, text="followup"),
            ReadingLogFile(name=SNAPSHOT_NAME, text="snapshot"),
        ),
        other_names=(),
    )


def test_session_import_file_is_returned_with_its_text() -> None:
    """読書のセッションの記録も、控えと同じように、中身と一緒に返す。"""
    folder = InMemoryReadingLogFolder({SESSIONS_NAME: "sessions", SNAPSHOT_NAME: "snapshot"})

    loaded = ReadingLogService(folder).load()

    assert loaded == ReadingLogFiles(
        files=(ReadingLogFile(name=SNAPSHOT_NAME, text="snapshot"), ReadingLogFile(name=SESSIONS_NAME, text="sessions")),
        other_names=(),
    )


@pytest.mark.parametrize(
    "name",
    [
        "20261230T153002Z-3f9a1c2e.snapshot.json.bak",
        "copy-20261230T153002Z-3f9a1c2e.snapshot.json",
        "20261230T153002Z-3f9a1c2e.snapshot (1).json",
        "20261230T153002Z-3F9A1C2E.snapshot.json",
        "20261230T153002Z-3f9a1c2.snapshot.json",
        "20261230T153002-3f9a1c2e.snapshot.json",
        "20261230T153002Z-3f9a1c2e.other.json",
        "20261230T153002Z-3f9a1c2e.snapshot.json\n",
        "２０２６１２３０T153002Z-3f9a1c2e.snapshot.json",
        "kindle-fetch-status.json",
    ],
    ids=[
        "後ろに余分",
        "前に余分",
        "競合の写し",
        "大文字の 16 進",
        "16 進が 7 桁",
        "Z がない",
        "知らない種類",
        "終わりに改行",
        "全角の数字",
        "別のファイル",
    ],
)
def test_file_whose_name_does_not_match_is_listed_in_other_names_without_being_read(name: str) -> None:
    """形に合わない名前のファイルは、中身を読まずに、名前だけを other_names に入れる。"""
    folder = InMemoryReadingLogFolder({name: "読まれない中身"})

    loaded = ReadingLogService(folder).load()

    assert loaded == ReadingLogFiles(files=(), other_names=(name,))
    assert folder.read_names == []


def test_folder_is_listed_in_other_names_even_if_its_name_matches() -> None:
    """フォルダは、名前が形に合っていても、other_names に入れる。"""
    folder = InMemoryReadingLogFolder({SNAPSHOT_NAME: None, "archive": None})

    loaded = ReadingLogService(folder).load()

    assert loaded == ReadingLogFiles(files=(), other_names=(SNAPSHOT_NAME, "archive"))


def test_names_starting_with_a_dot_are_left_out() -> None:
    """書き出しの途中のファイル（`.` で始まる名前）は、files にも other_names にも入れず、読まない。"""
    folder = InMemoryReadingLogFolder({f".{SNAPSHOT_NAME}.tmp": "{", ".git": None, FOLLOWUP_NAME: "{}"})

    loaded = ReadingLogService(folder).load()

    assert loaded == ReadingLogFiles(files=(ReadingLogFile(name=FOLLOWUP_NAME, text="{}"),), other_names=())
    assert folder.read_names == [FOLLOWUP_NAME]


def test_empty_folder_gives_empty_result() -> None:
    """フォルダが空なら、どちらも空で返す。"""
    assert ReadingLogService(InMemoryReadingLogFolder({})).load() == ReadingLogFiles(files=(), other_names=())


def test_missing_folder_is_passed_on() -> None:
    """フォルダがないことは、空の結果にせずに、そのまま伝える。"""
    folder = RaisingReadingLogFolder((), ReadingLogFolderNotFoundError("フォルダがありません"), fails_on_list=True)

    with pytest.raises(ReadingLogFolderNotFoundError):
        ReadingLogService(folder).load()


def test_unreadable_file_fails_the_whole_load() -> None:
    """読めない控えが 1 つでもあれば、読めたものだけを返さずに、失敗を伝える。"""
    folder = RaisingReadingLogFolder(
        (SNAPSHOT_NAME, FOLLOWUP_NAME), ReadingLogAccessError("読めません"), fails_on_list=False
    )

    with pytest.raises(ReadingLogAccessError):
        ReadingLogService(folder).load()
