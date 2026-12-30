"""控えのフォルダを、ファイルシステムから読む処理のテスト。一時フォルダを使う。"""

from pathlib import Path

import pytest

from server.adapters.reading_log_folder import FileSystemReadingLogFolder
from server.domain.errors import ReadingLogAccessError, ReadingLogFolderNotFoundError
from server.domain.reading_log import ReadingLogFolderEntry

FILE_NAME = "20261230T153002Z-3f9a1c2e.snapshot.json"


@pytest.fixture
def directory(tmp_path: Path) -> Path:
    """空の、控えのフォルダ。"""
    reading_log_dir = tmp_path / "reading-log"
    reading_log_dir.mkdir()
    return reading_log_dir


def test_list_entries_tells_files_from_folders(directory: Path) -> None:
    """直下にあるものを、ファイルかどうかと一緒に返す。フォルダの中までは見ない。"""
    (directory / FILE_NAME).write_text("{}", encoding="utf-8")
    (directory / "sub").mkdir()
    (directory / "sub" / "inner.json").write_text("{}", encoding="utf-8")

    entries = FileSystemReadingLogFolder(directory).list_entries()

    assert sorted(entries, key=lambda entry: entry.name) == [
        ReadingLogFolderEntry(name=FILE_NAME, is_file=True),
        ReadingLogFolderEntry(name="sub", is_file=False),
    ]


def test_list_entries_of_empty_folder_is_empty(directory: Path) -> None:
    """フォルダが空なら、空の並びを返す。"""
    assert FileSystemReadingLogFolder(directory).list_entries() == ()


def test_list_entries_of_missing_folder_is_not_found(tmp_path: Path) -> None:
    """フォルダがなければ、場所を含む ReadingLogFolderNotFoundError で知らせる。"""
    with pytest.raises(ReadingLogFolderNotFoundError, match="never-fetched"):
        FileSystemReadingLogFolder(tmp_path / "never-fetched").list_entries()


def test_list_entries_of_a_file_is_an_access_error(tmp_path: Path) -> None:
    """フォルダの場所にあるものがファイルなら、「まだない」とは区別して、ReadingLogAccessError で知らせる。"""
    not_a_folder = tmp_path / "reading-log"
    not_a_folder.write_text("フォルダではない", encoding="utf-8")

    with pytest.raises(ReadingLogAccessError, match="reading-log"):
        FileSystemReadingLogFolder(not_a_folder).list_entries()


def test_read_text_returns_the_content_without_changing_line_endings(directory: Path) -> None:
    """中身は、改行も含めて、書かれているとおりに返す。"""
    (directory / FILE_NAME).write_bytes('{"title": "吾輩は猫である"}\r\n'.encode())

    assert FileSystemReadingLogFolder(directory).read_text(FILE_NAME) == '{"title": "吾輩は猫である"}\r\n'


def test_read_text_of_non_utf8_content_is_an_access_error(directory: Path) -> None:
    """中身が UTF-8 の文字列でなければ、置き換えた文字で返さずに、ファイルの場所を含む ReadingLogAccessError で知らせる。"""
    (directory / FILE_NAME).write_bytes(b"\xff\xfe")

    with pytest.raises(ReadingLogAccessError, match=FILE_NAME):
        FileSystemReadingLogFolder(directory).read_text(FILE_NAME)


def test_read_text_of_missing_file_is_an_access_error(directory: Path) -> None:
    """並べた後に消えたファイルなど、読めないファイルは、場所を含む ReadingLogAccessError で知らせる。"""
    with pytest.raises(ReadingLogAccessError, match=FILE_NAME):
        FileSystemReadingLogFolder(directory).read_text(FILE_NAME)
