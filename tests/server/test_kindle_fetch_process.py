"""Kindle の本の一覧を取得するスクリプトの起動のテスト。Amazon には問い合わせない、代わりのスクリプトを起動する。"""

from pathlib import Path

import pytest

from server.adapters.kindle_fetch_process import KindleFetchProcess
from server.domain.errors import KindleFetchInProgressError, KindleFetchLaunchError, KindleFetchLockUnavailableError

FAKE_COMMAND_PATH = Path(__file__).resolve().parents[1] / "fixtures" / "fake-kindle-fetch.sh"
"""呼ばれた引数を記録し、決められた終了コードで終わる、代わりのスクリプト。"""
FAKE_COMMAND_DIR_VARIABLE = "FAKE_KINDLE_FETCH_DIR"
"""代わりのスクリプトが、記録と終了コードのファイルを置くフォルダを読む環境変数。"""


@pytest.fixture
def fake_command_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """代わりのスクリプトが使うフォルダ。終了コードのファイルは、テストが書く。"""
    monkeypatch.setenv(FAKE_COMMAND_DIR_VARIABLE, str(tmp_path))
    return tmp_path


@pytest.mark.parametrize(("exit_code", "succeeded"), [(0, True), (1, False), (2, False)], ids=["0", "1", "2"])
def test_run_reports_success_only_for_exit_code_zero(fake_command_dir: Path, exit_code: int, succeeded: bool) -> None:
    """スクリプトが終了コード 0 で終わったときだけ、成功を返す。"""
    (fake_command_dir / "exit-code").write_text(str(exit_code), encoding="utf-8")

    assert KindleFetchProcess(FAKE_COMMAND_PATH).run() is succeeded


def test_failed_run_shows_the_exit_code(fake_command_dir: Path, capsys: pytest.CaptureFixture[str]) -> None:
    """スクリプトが失敗で終わったら、何も表示せずに終わっても手がかりが残るように、終了コードを標準エラー出力に出す。"""
    (fake_command_dir / "exit-code").write_text("2", encoding="utf-8")

    KindleFetchProcess(FAKE_COMMAND_PATH).run()

    assert "終了コード 2" in capsys.readouterr().err


def test_succeeded_run_shows_nothing(fake_command_dir: Path, capsys: pytest.CaptureFixture[str]) -> None:
    """スクリプトが成功で終わったら、何も出さない。"""
    (fake_command_dir / "exit-code").write_text("0", encoding="utf-8")

    KindleFetchProcess(FAKE_COMMAND_PATH).run()

    assert capsys.readouterr().err == ""


def test_run_passes_fetch_with_sign_in_if_needed(fake_command_dir: Path) -> None:
    """スクリプトには、一覧の取得（fetch）と、サインインが要るときに利用者のサインインを待つ指定を渡す（R-即時-6）。"""
    (fake_command_dir / "exit-code").write_text("0", encoding="utf-8")

    KindleFetchProcess(FAKE_COMMAND_PATH).run()

    assert (fake_command_dir / "calls").read_text(encoding="utf-8").splitlines() == ["fetch --sign-in-if-needed"]


def test_exit_code_for_busy_is_reported_as_fetch_in_progress(fake_command_dir: Path) -> None:
    """スクリプトが、ほかの取得かサインインの途中で断られたら（終了コード 75）、取得の途中であることを表す例外で知らせる。"""
    (fake_command_dir / "exit-code").write_text("75", encoding="utf-8")

    with pytest.raises(KindleFetchInProgressError, match="ほかの取得かサインイン"):
        KindleFetchProcess(FAKE_COMMAND_PATH).run()


def test_exit_code_for_missing_lock_command_is_reported_with_how_to_fix(fake_command_dir: Path) -> None:
    """スクリプトが、flock コマンドがなくて終わったら（終了コード 69）、入れるものを含む例外で知らせる。"""
    (fake_command_dir / "exit-code").write_text("69", encoding="utf-8")

    with pytest.raises(KindleFetchLockUnavailableError, match="flock"):
        KindleFetchProcess(FAKE_COMMAND_PATH).run()


def test_missing_command_file_is_a_launch_error(tmp_path: Path) -> None:
    """スクリプトのファイルがなければ、場所を含む KindleFetchLaunchError で知らせる。"""
    missing_path = tmp_path / "missing.sh"

    with pytest.raises(KindleFetchLaunchError, match="missing.sh"):
        KindleFetchProcess(missing_path).run()


def test_command_file_without_execute_permission_is_a_launch_error(tmp_path: Path) -> None:
    """スクリプトに実行の権限がなければ、KindleFetchLaunchError で知らせる。"""
    command_path = tmp_path / "not-executable.sh"
    command_path.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
    command_path.chmod(0o644)

    with pytest.raises(KindleFetchLaunchError):
        KindleFetchProcess(command_path).run()
