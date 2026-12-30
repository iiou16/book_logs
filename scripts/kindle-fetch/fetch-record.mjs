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
 * 前に書き出した一覧を読む。
 * @param {string} booksFile - 本の一覧のファイル
 * @returns {Object[]} 前の一覧の本。ファイルがないときと、asin を持つ本の配列として読めないときは、空の配列
 *     （前の一覧がないものとして、すべてを取得し直せばよい）
 * @throws {Error} ファイルはあるのに開けないとき。Node.js のファイル操作の例外をそのまま投げる
 */
function readPreviousEntries(booksFile) {
    let text;
    try {
        text = fs.readFileSync(booksFile, 'utf8');
    } catch (error) {
        if (error.code !== 'ENOENT') {
            throw error;
        }
        return [];
    }
    let previousEntries;
    try {
        previousEntries = JSON.parse(text);
    } catch (error) {
        if (!(error instanceof SyntaxError)) {
            throw error;
        }
        return [];
    }
    const isEntryList = Array.isArray(previousEntries)
        && previousEntries.every(entry => entry !== null && typeof entry === 'object' && typeof entry.asin === 'string');
    return isEntryList ? previousEntries : [];
}

/**
 * 取得した一覧が空で、前の一覧に本があるなら、置き換えを断る。
 * Amazon の側の変更や不具合で 0 冊が返ったときに、前の一覧を空で置き換えると、気づく手がかりがなくなるためである。
 * @param {string} booksFile - 本の一覧のファイル。メッセージに出す
 * @param {readonly Object[]} entries - 取得した本
 * @param {readonly Object[]} previousEntries - 前の一覧の本
 * @throws {KindleListRejectedError} 取得した一覧が空で、前の一覧に本があるとき
 */
function rejectUnexpectedEmptyList(booksFile, entries, previousEntries) {
    if (entries.length === 0 && previousEntries.length > 0) {
        throw new KindleListRejectedError(
            `Amazon が 0 冊の一覧を返したため、前の一覧（${previousEntries.length} 冊）を残しました。`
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
 * @param {function(Object[]): Promise<{entries: import('./ownership-data.mjs').KindleFileEntry[], notices: string[]}>} fetchEntries -
 *     前の一覧の本（なければ空の配列）を受け取り、購入済みの本のすべての一覧（entries）と、
 *     取得の中でできなかったことの知らせ（notices。なければ空）を返す関数。知らせは、成功の記録に書く
 * @param {Date} attemptedAt - 取得を試みた日時として記録する時刻
 * @returns {Promise<{bookCount: number, notices: string[]}>} 書き出した本の冊数と、成功の記録に書いた知らせ
 * @throws {Error} 取得か書き出しに失敗したとき。失敗を記録してから、元の例外をそのまま投げる
 * @throws {KindleListRejectedError} 前の一覧に本があるのに、0 冊が返ったとき。失敗として記録してから投げる
 * @throws {KindleFetchRecordError} 取得か書き出しに失敗し、その記録も書けなかったとき
 * @throws {Error} 成功の記録を書けなかったとき。本の一覧は書き換わっている。Node.js のファイル操作の例外をそのまま投げる
 */
async function saveFetchedBooks({ booksFile, statusFile }, fetchEntries, attemptedAt) {
    let entries;
    let notices;
    try {
        const previousEntries = readPreviousEntries(booksFile);
        ({ entries, notices } = await fetchEntries(previousEntries));
        rejectUnexpectedEmptyList(booksFile, entries, previousEntries);
        writeJsonFile(booksFile, entries);
    } catch (error) {
        // ローカルサーバーから呼ばれたときは、表示を利用者が見ていないので、どの失敗も、アプリの画面で気づけるように記録してから最外層へ伝える
        recordFailure(statusFile, attemptedAt, error);
        throw error;
    }
    writeJsonFile(statusFile, createSucceededFetchStatus(attemptedAt, entries.length, notices));
    return { bookCount: entries.length, notices };
}

export { saveFetchedBooks };
