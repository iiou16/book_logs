// Kindle の本の一覧を取得した結果の記録（data/kindle-fetch-status.json）の形。取得するスクリプトが書き、アプリが読む
import { InvalidKindleFetchStatusError } from './errors.js';

/**
 * @typedef {Object} KindleFetchStatus
 * @property {string} attemptedAt - 最後に取得を試みた日時（ISO 8601）
 * @property {boolean} succeeded - その取得が成功したか
 * @property {number|null} bookCount - 取得できた本の冊数。失敗したときは null
 * @property {string|null} errorMessage - 失敗した理由。成功したときは null
 */

/**
 * 取得に成功したことの記録を作る。
 * @param {Date} attemptedAt - 取得を試みた日時
 * @param {number} bookCount - 取得できた本の冊数
 * @returns {KindleFetchStatus}
 */
function createSucceededFetchStatus(attemptedAt, bookCount) {
    return { attemptedAt: attemptedAt.toISOString(), succeeded: true, bookCount, errorMessage: null };
}

/**
 * 取得に失敗したことの記録を作る。
 * @param {Date} attemptedAt - 取得を試みた日時
 * @param {string} errorMessage - 失敗した理由。利用者にそのまま見せる
 * @returns {KindleFetchStatus}
 */
function createFailedFetchStatus(attemptedAt, errorMessage) {
    return { attemptedAt: attemptedAt.toISOString(), succeeded: false, bookCount: null, errorMessage };
}

/**
 * JSON として読んだ記録を、形を確かめて返す。
 * @param {*} value - JSON として読んだ、記録のファイルの中身
 * @returns {KindleFetchStatus}
 * @throws {InvalidKindleFetchStatusError} オブジェクトでないとき、日時として読めないとき、succeeded が真偽値でないとき、
 *     成功したのに冊数が整数でないとき、失敗したのに理由が文字列でないとき
 */
function parseKindleFetchStatus(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new InvalidKindleFetchStatusError('取得の記録がオブジェクトではありません');
    }
    const { attemptedAt, succeeded, bookCount, errorMessage } = value;
    if (typeof attemptedAt !== 'string' || Number.isNaN(Date.parse(attemptedAt))) {
        throw new InvalidKindleFetchStatusError(`取得の記録の attemptedAt が日時ではありません: ${JSON.stringify(attemptedAt)}`);
    }
    if (succeeded === true && Number.isInteger(bookCount)) {
        return createSucceededFetchStatus(new Date(attemptedAt), bookCount);
    }
    if (succeeded === false && typeof errorMessage === 'string') {
        return createFailedFetchStatus(new Date(attemptedAt), errorMessage);
    }
    throw new InvalidKindleFetchStatusError(
        `取得の記録の succeeded・bookCount・errorMessage の組み合わせが正しくありません: ${JSON.stringify({ succeeded, bookCount, errorMessage })}`
    );
}

export { createSucceededFetchStatus, createFailedFetchStatus, parseKindleFetchStatus };
