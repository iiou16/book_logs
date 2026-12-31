// Amazon の「データをリクエスト」のファイルから、読書のセッションの記録を取り込む入口。
// 引数は、広げたエクスポートのフォルダと、控えのフォルダ。scripts/import-kindle-data.sh が呼ぶ
import { createCaptureId } from '../kindle-fetch/reading-record.mjs';
import { KindleExportFormatError, KindleImportArgumentError } from './errors.mjs';
import { importExportSessions } from './import-sessions.mjs';

const EXIT_CODE_FAILURE = 1;
const EXIT_CODE_INVALID_ARGUMENTS = 2;
const ARGUMENT_COUNT = 2;

/**
 * @param {string|null} isoText - ISO 8601 の日時
 * @returns {string} 表示に使う日付（協定世界時）。null なら「なし」
 */
function formatDay(isoText) {
    return isoText === null ? 'なし' : isoText.slice(0, 'YYYY-MM-DD'.length);
}

/**
 * @param {import('./import-sessions.mjs').SessionImportResult} result
 * @returns {string[]} 利用者に見せる、結果の行
 */
function describeResult(result) {
    const lines = [
        `セッション ${result.sessionCount} 件（${formatDay(result.firstEndedAt)}〜${formatDay(result.lastEndedAt)}）、`
            + `本 ${result.bookCount} 冊（題名が分かった本 ${result.titleCount} 冊）を読みました`
    ];
    if (result.skippedRowCount > 0) {
        lines.push(`本の ID のない行 ${result.skippedRowCount} 件は、入れていません`);
    }
    if (result.fileName === null) {
        lines.push(`ℹ️ 同じ中身の記録が、もうあります（${result.existingFileName}）。新しいファイルは、書いていません`);
    } else {
        lines.push(`✅ 控えのフォルダに ${result.fileName} を書きました。アプリのページを読み込み直すと、カレンダーとサマリーに出ます`);
    }
    return lines;
}

/**
 * @param {readonly string[]} argv - スクリプトに渡された引数
 * @returns {void}
 * @throws {KindleImportArgumentError} 引数の数が合わないとき
 * @throws {KindleExportFormatError} エクスポートのファイルがないとき、読める形でないとき
 * @throws {import('./errors.mjs').UnreadableSessionImportError} 控えのフォルダに、読める形でない、前に取り込んだ記録があるとき
 */
function run(argv) {
    if (argv.length !== ARGUMENT_COUNT) {
        throw new KindleImportArgumentError('引数は、広げたエクスポートのフォルダと、控えのフォルダの 2 つです');
    }
    const [exportDir, readingLogDir] = argv;
    const result = importExportSessions(exportDir, readingLogDir, { captureId: createCaptureId(), fetchedAt: new Date() });
    describeResult(result).forEach(line => console.log(line));
}

try {
    run(process.argv.slice(2));
} catch (error) {
    // 入口なので、どの失敗も、理由を表示して、終了コードで知らせる
    console.error(`❌ ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = error instanceof KindleImportArgumentError ? EXIT_CODE_INVALID_ARGUMENTS : EXIT_CODE_FAILURE;
}
