"""Kindle の本の一覧を取得するスクリプトの起動。"""

import subprocess
from pathlib import Path

from server.domain.errors import KindleFetchLaunchError

FETCH_SUBCOMMAND = "fetch"
"""取得のスクリプトに渡す、一覧の取得を表す引数。"""

EXIT_CODE_SUCCESS = 0


class KindleFetchProcess:
    """取得のスクリプトを、別のプロセスとして動かす。

    スクリプトの表示（標準出力と標準エラー出力）は、このサーバーの表示にそのまま出る。
    """

    def __init__(self, command_path: Path) -> None:
        """起動するスクリプトを受け取る。

        Args:
            command_path: 取得のスクリプト（scripts/fetch-kindle-library.sh）。実行できるファイルであること。
        """
        self._command_path = command_path

    def run(self) -> bool:
        """スクリプトを起動し、終わるまで待つ。待つ時間に上限はない。

        Returns:
            スクリプトが終了コード 0 で終わったら True、それ以外なら False。

        Raises:
            KindleFetchLaunchError: スクリプトを起動できなかったとき（ファイルがない、実行できない、など）。
        """
        try:
            # 入力を待って止まらないように、標準入力は渡さない
            completed = subprocess.run(
                [str(self._command_path), FETCH_SUBCOMMAND], stdin=subprocess.DEVNULL, check=False
            )
        except OSError as error:
            raise KindleFetchLaunchError(
                f"Kindle の本の一覧を取得するスクリプト（{self._command_path}）を起動できません: {error}"
            ) from error
        return completed.returncode == EXIT_CODE_SUCCESS
