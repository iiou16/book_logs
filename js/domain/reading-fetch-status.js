// 読んだ位置を取得した結果の記録（data/reading-fetch-status.json）の形。取得するスクリプトが書く。アプリから読むときも、この形を使う
import { InvalidReadingFetchStatusError } from './errors.js';
import { isPlainObject } from './plain-object.js';

/**
 * @typedef {Object} ReadingFetchStatus
 * @property {string} attemptedAt - 取得を始めた日時（ISO 8601）
 * @property {string|null} captureId - 書いた控えの、取得の ID。失敗したときは null
 * @property {boolean} succeeded - 控えを保存できたか
 * @property {number|null} bookCount - 位置を読めた本の冊数。失敗したときは null
 * @property {string|null} errorMessage - 失敗した理由と直し方。成功したときは null
 * @property {string[]} notices - 利用者に知らせること。なければ空の配列
 */

/**
 * 控えを保存できたことの記録を作る。
 * @param {{attemptedAt: Date, captureId: string, bookCount: number}} capture - 取得を始めた日時、取得の ID、位置を読めた冊数
 * @param {readonly string[]} notices - 成功した取得の中で、利用者に知らせること
 * @returns {ReadingFetchStatus}
 */
function createSucceededReadingFetchStatus({ attemptedAt, captureId, bookCount }, notices) {
    return { attemptedAt: attemptedAt.toISOString(), captureId, succeeded: true, bookCount, errorMessage: null, notices: [...notices] };
}

/**
 * 控えを保存できなかったことの記録を作る。
 * @param {Date} attemptedAt - 取得を始めた日時
 * @param {string} errorMessage - 失敗した理由と直し方。利用者にそのまま見せる
 * @param {readonly string[]} notices - 保存先の写しをそろえたときに分かった、利用者に知らせること
 * @returns {ReadingFetchStatus}
 */
function createFailedReadingFetchStatus(attemptedAt, errorMessage, notices) {
    return { attemptedAt: attemptedAt.toISOString(), captureId: null, succeeded: false, bookCount: null, errorMessage, notices: [...notices] };
}

/**
 * JSON として読んだ記録を、形を確かめて返す。
 * @param {*} value - JSON として読んだ、記録のファイルの中身
 * @returns {ReadingFetchStatus}
 * @throws {InvalidReadingFetchStatusError} オブジェクトでないとき、日時として読めないとき、知らせが文字列の配列でないとき、
 *     成功したのに取得の ID か冊数がないとき、失敗したのに理由がないとき
 */
function parseReadingFetchStatus(value) {
    if (!isPlainObject(value)) {
        throw new InvalidReadingFetchStatusError('取得の記録がオブジェクトではありません');
    }
    const { attemptedAt, captureId, succeeded, bookCount, errorMessage, notices } = value;
    if (typeof attemptedAt !== 'string' || Number.isNaN(Date.parse(attemptedAt))) {
        throw new InvalidReadingFetchStatusError(`取得の記録の attemptedAt が日時ではありません: ${JSON.stringify(attemptedAt)}`);
    }
    if (!Array.isArray(notices) || !notices.every(notice => typeof notice === 'string')) {
        throw new InvalidReadingFetchStatusError('取得の記録の notices が、文字列の配列ではありません');
    }
    if (succeeded === true && typeof captureId === 'string' && Number.isInteger(bookCount)) {
        return createSucceededReadingFetchStatus({ attemptedAt: new Date(attemptedAt), captureId, bookCount }, notices);
    }
    if (succeeded === false && typeof errorMessage === 'string') {
        return createFailedReadingFetchStatus(new Date(attemptedAt), errorMessage, notices);
    }
    throw new InvalidReadingFetchStatusError(
        `取得の記録の succeeded・captureId・bookCount・errorMessage の組み合わせが正しくありません: ${JSON.stringify({ succeeded, captureId, bookCount, errorMessage })}`
    );
}

export { createSucceededReadingFetchStatus, createFailedReadingFetchStatus, parseReadingFetchStatus };
