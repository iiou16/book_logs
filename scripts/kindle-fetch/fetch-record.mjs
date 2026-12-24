// 取得した本の一覧の書き出しと、取得の結果の記録
import fs from 'node:fs';
import { createFailedFetchStatus, createSucceededFetchStatus } from '../../js/domain/kindle-fetch-status.js';
import { KindleFetchRecordError, KindleListRejectedError } from './errors.mjs';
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
 * 前に書き出した一覧の冊数を返す。
 * @param {string} booksFile - 本の一覧のファイル
 * @returns {number} 前の一覧の冊数。ファイルがないとき、本の配列として読めないときは 0（置き換えてよい）
 * @throws {Error} ファイルはあるのに開けないとき。Node.js のファイル操作の例外をそのまま投げる
 */
function countPreviousBooks(booksFile) {
    let text;
    try {
        text = fs.readFileSync(booksFile, 'utf8');
    } catch (error) {
        if (error.code !== 'ENOENT') {
            throw error;
        }
        return 0;
    }
    try {
        const previousBooks = JSON.parse(text);
        return Array.isArray(previousBooks) ? previousBooks.length : 0;
    } catch (error) {
        if (!(error instanceof SyntaxError)) {
            throw error;
        }
        return 0;
    }
}

/**
 * 取得した一覧が空で、前の一覧に本があるなら、置き換えを断る。
 * Amazon の側の変更や不具合で 0 冊が返ったときに、前の一覧を空で置き換えると、気づく手がかりがなくなるためである。
 * @param {string} booksFile - 本の一覧のファイル
 * @param {readonly Object[]} entries - 取得した本
 * @throws {KindleListRejectedError} 取得した一覧が空で、前の一覧に本があるとき
 */
function rejectUnexpectedEmptyList(booksFile, entries) {
    const previousBookCount = entries.length === 0 ? countPreviousBooks(booksFile) : 0;
    if (previousBookCount > 0) {
        throw new KindleListRejectedError(
            `Amazon が 0 冊の一覧を返したため、前の一覧（${previousBookCount} 冊）を残しました。`
            + `本が本当に 1 冊もなくなったのなら、${booksFile} を消してから取得し直してください`
        );
    }
}

/**
 * 取得の失敗を記録する。
 * @param {string} statusFile - 結果を記録するファイル
 * @param {Date} attemptedAt - 取得を試みた日時
 * @param {unknown} fetchError - 取得に失敗したときの例外
 * @throws {KindleFetchRecordError} 記録を書けなかったとき。取得に失敗した理由も、メッセージに含める
 */
function recordFailure(statusFile, attemptedAt, fetchError) {
    const reason = describeError(fetchError);
    try {
        writeJsonFile(statusFile, createFailedFetchStatus(attemptedAt, reason));
    } catch (writeError) {
        // 記録を書けない例外だけを投げると、取得に失敗した理由がどこにも残らないので、両方を 1 つの例外にまとめる
        throw new KindleFetchRecordError(
            `一覧を取得できませんでした（${reason}）。その記録も書けませんでした（${describeError(writeError)}）`,
            { cause: fetchError }
        );
    }
}

/**
 * 本の一覧を取得してファイルに書き出し、成功したか失敗したかを記録する。
 *
 * 取得か書き出しに失敗したときと、前の一覧に本があるのに 0 冊が返ったときは、本の一覧のファイルを前のまま残す。
 *
 * @param {{booksFile: string, statusFile: string}} files - 本の一覧を書き出すファイルと、結果を記録するファイル
 * @param {function(): Promise<import('./ownership-data.mjs').KindleFileEntry[]>} fetchEntries - 購入済みの本をすべて取得する関数
 * @param {Date} attemptedAt - 取得を試みた日時として記録する時刻
 * @returns {Promise<number>} 書き出した本の冊数
 * @throws {Error} 取得か書き出しに失敗したとき。失敗を記録してから、元の例外をそのまま投げる
 * @throws {KindleListRejectedError} 前の一覧に本があるのに、0 冊が返ったとき。失敗として記録してから投げる
 * @throws {KindleFetchRecordError} 取得か書き出しに失敗し、その記録も書けなかったとき
 * @throws {Error} 成功の記録を書けなかったとき。本の一覧は書き換わっている。Node.js のファイル操作の例外をそのまま投げる
 */
async function saveFetchedBooks({ booksFile, statusFile }, fetchEntries, attemptedAt) {
    let entries;
    try {
        entries = await fetchEntries();
        rejectUnexpectedEmptyList(booksFile, entries);
        writeJsonFile(booksFile, entries);
    } catch (error) {
        // 定期実行の失敗は誰も見ていないので、どの失敗も、アプリの画面で気づけるように記録してから最外層へ伝える
        recordFailure(statusFile, attemptedAt, error);
        throw error;
    }
    writeJsonFile(statusFile, createSucceededFetchStatus(attemptedAt, entries.length));
    return entries.length;
}

export { saveFetchedBooks };
