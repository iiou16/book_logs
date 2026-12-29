"""Kindle の本の一覧を取得するスクリプトの起動。"""

import subprocess
import sys
from pathlib import Path

from server.domain.errors import KindleFetchLaunchError

FETCH_ARGUMENTS = ("fetch", "--sign-in-if-needed")
"""取得のスクリプトに渡す引数。一覧を取得し、サインインが要るときは、ブラウザの画面を出して利用者のサインインを待つ。

画面からの求めで動かすので、画面の前に利用者がいる。"""

EXIT_CODE_SUCCESS = 0


class KindleFetchProcess:
    """取得のスクリプトを、別のプロセスとして動かす。

    スクリプトの表示（標準出力と標準エラー出力）は、このサーバーの表示にそのまま出る。
    スクリプトが失敗で終わったときは、終了コードも、このサーバーの表示に出す。
    """

    def __init__(self, command_path: Path) -> None:
        """起動するスクリプトを受け取る。

        Args:
            command_path: 取得のスクリプト（scripts/fetch-kindle-library.sh）。実行できるファイルであること。
        """
        self._command_path = command_path

    def run(self) -> bool:
        """スクリプトを起動し、終わるまで待つ（利用者のサインインを待つ間も、待ち続ける）。

        待つ時間の上限は、ここでは持たない。スクリプトが、自分の制限時間で、起動したブラウザを止めて終わる。

        Returns:
            スクリプトが終了コード 0 で終わったら True、それ以外なら False。

        Raises:
            KindleFetchLaunchError: スクリプトを起動できなかったとき（ファイルがない、実行できない、など）。
        """
        try:
            # 入力を待って止まらないように、標準入力は渡さない
            completed = subprocess.run(
                [str(self._command_path), *FETCH_ARGUMENTS], stdin=subprocess.DEVNULL, check=False
            )
        except OSError as error:
            raise KindleFetchLaunchError(
                f"Kindle の本の一覧を取得するスクリプト（{self._command_path}）を起動できません: {error}"
            ) from error
        if completed.returncode == EXIT_CODE_SUCCESS:
            return True
        # スクリプトが何も表示せずに終わっても（シグナルで止められたときなど）、失敗の手がかりが残るようにする
        print(
            f"❌ Kindle の本の一覧を取得するスクリプトが、終了コード {completed.returncode} で終わりました",
            file=sys.stderr,
            flush=True,
        )
        return False
