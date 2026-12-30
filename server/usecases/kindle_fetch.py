"""画面からの求めに応じた、Kindle の購入済みの本の一覧と、読書の記録の取得。"""

import math
import threading
from collections.abc import Callable

from server.domain.errors import KindleFetchInProgressError, KindleFetchLockUnavailableError, KindleFetchTooSoonError
from server.domain.kindle_fetch_kind import KindleFetchKind
from server.usecases.ports import KindleFetchCommand


class KindleFetchService:
    """Kindle の本の一覧の取得と、読書の記録の取得を、2 つ合わせて 1 度に 1 つだけ、間隔を空けて動かす。

    2 つの取得は、同じブラウザのプロファイルを使うので、同時には動かせない。間隔を空けるのは、Amazon へ続けて問い合わせないためである。
    取得の途中かどうかと、前の取得が終わった時刻は、取得の種類をまたいで、このオブジェクトが覚える。
    サーバーを起動し直すと忘れる。このサーバーを通さない取得（ターミナルやタイマーからの取得）は、間隔を数える元にしない（その途中なら、取得の処理が断る）。
    """

    def __init__(
        self, command: KindleFetchCommand, min_interval_seconds: float, get_monotonic_seconds: Callable[[], float]
    ) -> None:
        """取得の処理と、空ける間隔を受け取る。

        Args:
            command: 取得する処理。
            min_interval_seconds: 前の取得が終わってから、次の取得を始められるまでの秒数。0 以上。
            get_monotonic_seconds: 巻き戻らない時計の、今の秒数を返す関数。間隔を測るのに使う。

        Raises:
            ValueError: min_interval_seconds が負のとき。
        """
        if min_interval_seconds < 0:
            raise ValueError(f"取得と取得の間に空ける秒数は、0 以上にします（渡された値: {min_interval_seconds}）")
        self._command = command
        self._min_interval_seconds = min_interval_seconds
        self._get_monotonic_seconds = get_monotonic_seconds
        self._state_lock = threading.Lock()
        self._running_kind: KindleFetchKind | None = None
        self._last_finished_at: float | None = None

    def fetch_now(self, kind: KindleFetchKind) -> bool:
        """取得し、終わるまで待つ。

        Args:
            kind: 取得するもの。

        Returns:
            取得に成功したら True、失敗したら False。失敗の理由は、取得の処理が記録に書く（書けずに終わることもある）。

        Raises:
            KindleFetchInProgressError: ほかの呼び出しによる取得（どちらの種類でも）が、まだ終わっていないとき。取得は始めない。
                このサーバーを通さない取得かサインインの途中で、取得の処理が断られたときも、これで知らせる。
            KindleFetchTooSoonError: 前の取得（どちらの種類でも）が終わってから、決めた間隔が空いていないとき。取得は始めない。
            KindleFetchLaunchError: 取得の処理を起動できなかったとき。
            KindleFetchLockUnavailableError: 取得とサインインを同時に 1 つだけにする仕組みがなく、取得を始められなかったとき。
        """
        self._begin(kind)
        was_rejected = False
        try:
            return self._command.run(kind)
        except (KindleFetchInProgressError, KindleFetchLockUnavailableError):
            was_rejected = True
            raise
        finally:
            with self._state_lock:
                self._running_kind = None
                # 起動できなかったときも、続けて押されて何度も起動を試みないように、終わった時刻として覚える。
                # 断られた取得は、Amazon に問い合わせていないので、間隔を数える元にしない
                if not was_rejected:
                    self._last_finished_at = self._get_monotonic_seconds()

    def _begin(self, kind: KindleFetchKind) -> None:
        """取得を始めてよいかを確かめ、よければ、その種類の取得の途中であることを覚える。"""
        with self._state_lock:
            if self._running_kind is not None:
                raise KindleFetchInProgressError(
                    f"{self._running_kind.label}を取得している途中です。終わるまで待ってください"
                )
            if self._last_finished_at is not None:
                elapsed_seconds = self._get_monotonic_seconds() - self._last_finished_at
                remaining_seconds = self._min_interval_seconds - elapsed_seconds
                if remaining_seconds > 0:
                    raise KindleFetchTooSoonError(
                        "前の取得から間隔が空いていません（Amazon へ続けて問い合わせないためです）。"
                        f"あと {math.ceil(remaining_seconds)} 秒待ってから、もう一度試してください"
                    )
            self._running_kind = kind
