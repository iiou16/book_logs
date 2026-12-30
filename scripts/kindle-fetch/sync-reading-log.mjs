// この PC の中の控えのフォルダと、保存先の写しをそろえる入口。取得のスクリプトが、時間で打ち切れるように、別のプロセスとして起動する。
// 引数は、この PC の中の控えのフォルダと、保存先の写しのフォルダ。知らせを、JSON の配列として標準出力に出す
import { syncReadingLogFolders } from './reading-log-mirror.mjs';

const EXIT_CODE_FAILURE = 1;
const [localDir, mirrorDir] = process.argv.slice(2);

try {
    process.stdout.write(JSON.stringify(syncReadingLogFolders(localDir, mirrorDir)));
} catch (error) {
    // 入口なので、どの失敗も、理由を表示して、終了コードで知らせる
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = EXIT_CODE_FAILURE;
}
