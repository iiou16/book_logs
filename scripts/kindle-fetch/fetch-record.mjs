// 取得した本の一覧の書き出しと、取得の結果の記録
import { createFailedFetchStatus, createSucceededFetchStatus } from '../../js/domain/kindle-fetch-status.js';
import { writeJsonFile } from './json-file.mjs';

/**
 * 例外を、取得の記録に書く 1 行の文にする。
 * @param {unknown} error
 * @returns {string} 例外のメッセージの 1 行目。Playwright は 2 行目以降に操作の記録を付けるので、それは含めない
 */
function describeError(error) {
    const message = error instanceof Error ? error.message : String(error);
    return message.split('\n')[0];
}

/**
 * 本の一覧を取得してファイルに書き出し、成功したか失敗したかを記録する。
 *
 * 取得か書き出しに失敗したときは、本の一覧のファイルを前のまま残す。
 *
 * @param {{booksFile: string, statusFile: string}} files - 本の一覧を書き出すファイルと、結果を記録するファイル
 * @param {function(): Promise<import('./ownership-data.mjs').KindleFileEntry[]>} fetchEntries - 購入済みの本をすべて取得する関数
 * @param {Date} attemptedAt - 取得を試みた日時として記録する時刻
 * @returns {Promise<number>} 書き出した本の冊数
 * @throws {Error} 取得か書き出しに失敗したとき。失敗を記録してから、元の例外をそのまま投げる。
 *     記録も書けなかったときは、記録を書けなかった例外を投げる
 */
async function saveFetchedBooks({ booksFile, statusFile }, fetchEntries, attemptedAt) {
    let entries;
    try {
        entries = await fetchEntries();
        writeJsonFile(booksFile, entries);
    } catch (error) {
        // 定期実行の失敗は誰も見ていないので、どの失敗も、アプリの画面で気づけるように記録してから最外層へ伝える
        writeJsonFile(statusFile, createFailedFetchStatus(attemptedAt, describeError(error)));
        throw error;
    }
    writeJsonFile(statusFile, createSucceededFetchStatus(attemptedAt, entries.length));
    return entries.length;
}

export { saveFetchedBooks };
