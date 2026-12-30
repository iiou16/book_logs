"""Kindle の本の一覧と、読書の記録を取得するスクリプトの起動。"""

import subprocess
import sys
from pathlib import Path

from server.domain.errors import KindleFetchInProgressError, KindleFetchLaunchError, KindleFetchLockUnavailableError
from server.domain.kindle_fetch_kind import KindleFetchKind

SUBCOMMAND_BY_KIND = {KindleFetchKind.LIBRARY: "fetch", KindleFetchKind.READING: "fetch-reading"}
"""取得の種類ごとの、取得のスクリプトに渡す最初の引数。"""

SIGN_IN_IF_NEEDED_ARGUMENT = "--sign-in-if-needed"
"""サインインが要るときに、ブラウザの画面を出して利用者のサインインを待たせる引数。

画面からの求めで動かすので、画面の前に利用者がいる。"""

EXIT_CODE_SUCCESS = 0
EXIT_CODE_BUSY = 75
"""スクリプトが、ほかの取得かサインインの途中で、断られたときに返す終了コード。"""
EXIT_CODE_LOCK_UNAVAILABLE = 69
"""スクリプトが、取得とサインインを同時に 1 つだけにする仕組み（flock コマンド）がないか、使えないときに返す終了コード。"""


class KindleFetchProcess:
    """取得のスクリプトを、別のプロセスとして動かす。

    スクリプトの表示（標準出力と標準エラー出力）は、このサーバーの表示にそのまま出る。
    スクリプトが、ほかの取得の途中で断られたか、ロックを使えずに終わったときは、例外で知らせる。
    そのほかの失敗で終わったときは、終了コードも、このサーバーの表示に出す。
    """

    def __init__(self, command_path: Path) -> None:
        """起動するスクリプトを受け取る。

        Args:
            command_path: 取得のスクリプト（scripts/fetch-kindle-library.sh）。実行できるファイルであること。
        """
        self._command_path = command_path

    def run(self, kind: KindleFetchKind) -> bool:
        """スクリプトを、取得の種類に合う引数で起動し、終わるまで待つ（利用者のサインインを待つ間も、待ち続ける）。

        待つ時間の上限は、ここでは持たない。スクリプトが、自分の制限時間で、起動したブラウザを止めて終わる。

        Args:
            kind: 取得するもの。

        Returns:
            スクリプトが終了コード 0 で終わったら True、それ以外なら False。

        Raises:
            KindleFetchLaunchError: スクリプトを起動できなかったとき（ファイルがない、実行できない、など）。
            KindleFetchInProgressError: スクリプトが、ほかの取得かサインインの途中で、断られたとき。
            KindleFetchLockUnavailableError: flock コマンドがないか、ロックを使えず、スクリプトが取得を始められなかったとき。
        """
        try:
            # 入力を待って止まらないように、標準入力は渡さない
            completed = subprocess.run(
                [str(self._command_path), SUBCOMMAND_BY_KIND[kind], SIGN_IN_IF_NEEDED_ARGUMENT],
                stdin=subprocess.DEVNULL,
                check=False,
            )
        except OSError as error:
            raise KindleFetchLaunchError(
                f"{kind.label}を取得するスクリプト（{self._command_path}）を起動できません: {error}"
            ) from error
        if completed.returncode == EXIT_CODE_SUCCESS:
            return True
        # 断られたスクリプトは、取得の記録を書かないので、画面に出す理由を、ここで持たせる
        if completed.returncode == EXIT_CODE_BUSY:
            raise KindleFetchInProgressError(
                "ほかの取得かサインイン（ターミナルや、毎日の取得）の途中です。終わるまで待ってから、もう一度試してください"
            )
        if completed.returncode == EXIT_CODE_LOCK_UNAVAILABLE:
            raise KindleFetchLockUnavailableError(
                "取得とサインインを同時に 1 つだけにする仕組み（flock コマンド）を使えないので、取得を始められません。"
                "flock コマンド（util-linux）が入っているかと、サーバーの表示に出た理由を確かめてください"
            )
        # スクリプトが何も表示せずに終わっても（シグナルで止められたときなど）、失敗の手がかりが残るようにする
        print(
            f"❌ {kind.label}を取得するスクリプトが、終了コード {completed.returncode} で終わりました",
            file=sys.stderr,
            flush=True,
        )
        return False
