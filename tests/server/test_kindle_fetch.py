"""画面からの求めに応じた、Kindle の本の一覧と読書の記録の取得（合わせて 1 度に 1 つだけ、間隔を空けて動かす）のテスト。"""

import threading

import pytest

from server.domain.errors import (
    BookLogServerError,
    KindleFetchInProgressError,
    KindleFetchLaunchError,
    KindleFetchLockUnavailableError,
    KindleFetchTooSoonError,
)
from server.domain.kindle_fetch_kind import KindleFetchKind
from server.usecases.kindle_fetch import KindleFetchService

MIN_INTERVAL_SECONDS = 60
NO_INTERVAL = 0
WAIT_TIMEOUT_SECONDS = 10
"""別スレッドの取得が、始まるのと終わるのを待つ時間の上限。"""


class FakeClock:
    """テストが進める時計。"""

    def __init__(self) -> None:
        self.seconds = 1000.0

    def now(self) -> float:
        return self.seconds


class RecordingCommand:
    """呼ばれた回数を数え、決めた結果を返す取得の処理。"""

    def __init__(self, succeeded: bool) -> None:
        self._succeeded = succeeded
        self.run_count = 0
        self.kinds: list[KindleFetchKind] = []

    def run(self, kind: KindleFetchKind) -> bool:
        self.run_count += 1
        self.kinds.append(kind)
        return self._succeeded


class FailingToLaunchCommand:
    """起動できない取得の処理。"""

    def __init__(self) -> None:
        self.run_count = 0

    def run(self, kind: KindleFetchKind) -> bool:
        self.run_count += 1
        raise KindleFetchLaunchError("取得のスクリプトを起動できません")


class BlockingCommand:
    """止められるまで終わらない取得の処理。取得の途中の状態を作るのに使う。"""

    def __init__(self) -> None:
        self.started = threading.Event()
        self.release = threading.Event()
        self.run_count = 0

    def run(self, kind: KindleFetchKind) -> bool:
        self.run_count += 1
        self.started.set()
        assert self.release.wait(timeout=WAIT_TIMEOUT_SECONDS)
        return True


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock()


@pytest.mark.parametrize("succeeded", [True, False], ids=["succeeded", "failed"])
def test_fetch_now_returns_the_result_of_the_command(clock: FakeClock, succeeded: bool) -> None:
    """取得の処理の結果（成功か失敗か）を、そのまま返す。"""
    command = RecordingCommand(succeeded)
    service = KindleFetchService(command, MIN_INTERVAL_SECONDS, clock.now)

    assert service.fetch_now(KindleFetchKind.LIBRARY) is succeeded
    assert command.run_count == 1


def test_fetch_during_another_fetch_is_rejected_without_running_the_command(clock: FakeClock) -> None:
    """取得の途中に呼ぶと、KindleFetchInProgressError で断り、取得の処理をもう 1 度は動かさない。"""
    command = BlockingCommand()
    service = KindleFetchService(command, MIN_INTERVAL_SECONDS, clock.now)
    first_fetch = threading.Thread(target=service.fetch_now, args=(KindleFetchKind.LIBRARY,))
    first_fetch.start()
    try:
        assert command.started.wait(timeout=WAIT_TIMEOUT_SECONDS)

        with pytest.raises(KindleFetchInProgressError):
            service.fetch_now(KindleFetchKind.LIBRARY)
    finally:
        command.release.set()
        first_fetch.join(timeout=WAIT_TIMEOUT_SECONDS)

    assert command.run_count == 1


def test_fetch_before_the_interval_passes_is_rejected_with_the_remaining_seconds(clock: FakeClock) -> None:
    """前の取得が終わってから間隔が空いていなければ、KindleFetchTooSoonError で断り、あと何秒かを知らせる。"""
    command = RecordingCommand(succeeded=True)
    service = KindleFetchService(command, MIN_INTERVAL_SECONDS, clock.now)
    service.fetch_now(KindleFetchKind.LIBRARY)
    clock.seconds += MIN_INTERVAL_SECONDS - 12.5

    with pytest.raises(KindleFetchTooSoonError, match="あと 13 秒"):
        service.fetch_now(KindleFetchKind.LIBRARY)

    assert command.run_count == 1


def test_interval_is_measured_from_the_end_of_the_previous_fetch(clock: FakeClock) -> None:
    """間隔は、前の取得が終わった時刻から測る。取得にかかった時間は、間隔に数えない。"""

    class SlowCommand:
        def run(self, kind: KindleFetchKind) -> bool:
            clock.seconds += MIN_INTERVAL_SECONDS
            return True

    service = KindleFetchService(SlowCommand(), MIN_INTERVAL_SECONDS, clock.now)
    service.fetch_now(KindleFetchKind.LIBRARY)

    with pytest.raises(KindleFetchTooSoonError):
        service.fetch_now(KindleFetchKind.LIBRARY)


def test_fetch_after_the_interval_passes_runs_the_command_again(clock: FakeClock) -> None:
    """前の取得が終わってから間隔が空けば、もう 1 度取得する。"""
    command = RecordingCommand(succeeded=True)
    service = KindleFetchService(command, MIN_INTERVAL_SECONDS, clock.now)
    service.fetch_now(KindleFetchKind.LIBRARY)
    clock.seconds += MIN_INTERVAL_SECONDS

    assert service.fetch_now(KindleFetchKind.LIBRARY) is True
    assert command.run_count == 2


def test_failed_fetch_also_starts_the_interval(clock: FakeClock) -> None:
    """失敗した取得も Amazon に問い合わせているので、その後も間隔を空けさせる。"""
    command = RecordingCommand(succeeded=False)
    service = KindleFetchService(command, MIN_INTERVAL_SECONDS, clock.now)
    service.fetch_now(KindleFetchKind.LIBRARY)

    with pytest.raises(KindleFetchTooSoonError):
        service.fetch_now(KindleFetchKind.LIBRARY)

    assert command.run_count == 1


def test_zero_interval_allows_consecutive_fetches(clock: FakeClock) -> None:
    """間隔が 0 なら、続けて取得できる。"""
    command = RecordingCommand(succeeded=True)
    service = KindleFetchService(command, NO_INTERVAL, clock.now)

    service.fetch_now(KindleFetchKind.LIBRARY)
    service.fetch_now(KindleFetchKind.LIBRARY)

    assert command.run_count == 2


def test_launch_failure_is_passed_on_and_does_not_leave_the_fetch_in_progress(clock: FakeClock) -> None:
    """取得の処理を起動できなければ、その例外をそのまま伝える。取得の途中のままにはせず、間隔が空けば、もう 1 度試せる。"""
    command = FailingToLaunchCommand()
    service = KindleFetchService(command, MIN_INTERVAL_SECONDS, clock.now)

    with pytest.raises(KindleFetchLaunchError):
        service.fetch_now(KindleFetchKind.LIBRARY)
    clock.seconds += MIN_INTERVAL_SECONDS
    with pytest.raises(KindleFetchLaunchError):
        service.fetch_now(KindleFetchKind.LIBRARY)

    assert command.run_count == 2


def test_fetch_right_after_a_launch_failure_is_rejected_without_running(clock: FakeClock) -> None:
    """取得の処理を起動できなかった後も、間隔が空くまでは、次の取得を断り、起動を試みない。"""
    command = FailingToLaunchCommand()
    service = KindleFetchService(command, MIN_INTERVAL_SECONDS, clock.now)
    with pytest.raises(KindleFetchLaunchError):
        service.fetch_now(KindleFetchKind.LIBRARY)

    with pytest.raises(KindleFetchTooSoonError):
        service.fetch_now(KindleFetchKind.LIBRARY)

    assert command.run_count == 1


class RejectedOnceCommand:
    """1 回目は断られ、2 回目からは成功する取得の処理。"""

    def __init__(self, rejection: BookLogServerError) -> None:
        self._rejection = rejection
        self.run_count = 0

    def run(self, kind: KindleFetchKind) -> bool:
        self.run_count += 1
        if self.run_count == 1:
            raise self._rejection
        return True


@pytest.mark.parametrize(
    "rejection",
    [KindleFetchInProgressError("ほかの取得の途中です"), KindleFetchLockUnavailableError("flock がありません")],
    ids=["ほかの取得の途中", "ロックの仕組みがない"],
)
def test_rejected_fetch_is_passed_on_and_does_not_start_the_interval(
    clock: FakeClock, rejection: BookLogServerError
) -> None:
    """取得の処理が断られたら、その例外をそのまま伝える。Amazon に問い合わせていないので、間隔を空けずに、次の取得を始められる。"""
    command = RejectedOnceCommand(rejection)
    service = KindleFetchService(command, MIN_INTERVAL_SECONDS, clock.now)

    with pytest.raises(type(rejection)):
        service.fetch_now(KindleFetchKind.LIBRARY)

    assert service.fetch_now(KindleFetchKind.LIBRARY) is True
    assert command.run_count == 2


def test_negative_interval_is_rejected(clock: FakeClock) -> None:
    """間隔が負なら、間隔の制限が効かないオブジェクトを作らずに、ValueError で知らせる。"""
    with pytest.raises(ValueError, match="-1"):
        KindleFetchService(RecordingCommand(succeeded=True), -1, clock.now)


ALL_KINDS = list(KindleFetchKind)
KIND_IDS = [kind.name for kind in ALL_KINDS]
OTHER_KIND = {KindleFetchKind.LIBRARY: KindleFetchKind.READING, KindleFetchKind.READING: KindleFetchKind.LIBRARY}


@pytest.mark.parametrize("kind", ALL_KINDS, ids=KIND_IDS)
def test_fetch_now_passes_the_kind_to_the_command(clock: FakeClock, kind: KindleFetchKind) -> None:
    """求められた種類（本の一覧か、読書の記録）を、取得の処理に渡す（R-即時-1）。"""
    command = RecordingCommand(succeeded=True)
    service = KindleFetchService(command, MIN_INTERVAL_SECONDS, clock.now)

    service.fetch_now(kind)

    assert command.kinds == [kind]


@pytest.mark.parametrize("running_kind", ALL_KINDS, ids=KIND_IDS)
def test_fetch_of_the_other_kind_during_a_fetch_is_rejected_naming_the_running_one(
    clock: FakeClock, running_kind: KindleFetchKind
) -> None:
    """片方の取得の途中に、もう片方の取得を求めると、動いているほうの名前を入れた理由で断り、取得の処理を動かさない（R-即時-3）。"""
    command = BlockingCommand()
    service = KindleFetchService(command, NO_INTERVAL, clock.now)
    first_fetch = threading.Thread(target=service.fetch_now, args=(running_kind,))
    first_fetch.start()
    try:
        assert command.started.wait(timeout=WAIT_TIMEOUT_SECONDS)

        with pytest.raises(KindleFetchInProgressError, match=f"^{running_kind.label}を取得している途中です"):
            service.fetch_now(OTHER_KIND[running_kind])
    finally:
        command.release.set()
        first_fetch.join(timeout=WAIT_TIMEOUT_SECONDS)

    assert command.run_count == 1


@pytest.mark.parametrize("first_kind", ALL_KINDS, ids=KIND_IDS)
def test_interval_is_counted_across_the_two_kinds(clock: FakeClock, first_kind: KindleFetchKind) -> None:
    """片方の取得が終わってから間隔が空くまでは、もう片方の取得も断る。間隔が空けば、動かす（R-即時-3）。"""
    command = RecordingCommand(succeeded=True)
    service = KindleFetchService(command, MIN_INTERVAL_SECONDS, clock.now)
    service.fetch_now(first_kind)

    with pytest.raises(KindleFetchTooSoonError):
        service.fetch_now(OTHER_KIND[first_kind])
    clock.seconds += MIN_INTERVAL_SECONDS
    service.fetch_now(OTHER_KIND[first_kind])

    assert command.kinds == [first_kind, OTHER_KIND[first_kind]]
