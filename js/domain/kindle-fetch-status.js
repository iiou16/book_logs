// Kindle の本の一覧を取得した結果の記録（data/kindle-fetch-status.json）の形。取得するスクリプトが書き、アプリが読む
import { InvalidKindleFetchStatusError } from './errors.js';

/**
 * @typedef {Object} KindleFetchStatus
 * @property {string} attemptedAt - 最後に取得を試みた日時（ISO 8601）
 * @property {boolean} succeeded - その取得が成功したか
 * @property {number|null} bookCount - 取得できた本の冊数。失敗したときは null
 * @property {string|null} errorMessage - 失敗した理由。成功したときは null
 * @property {string[]} notices - 成功した取得の中で、できなかったことの知らせ。利用者にそのまま見せる。
 *     なければ空。失敗したときも空
 */

/**
 * 取得に成功したことの記録を作る。
 * @param {Date} attemptedAt - 取得を試みた日時
 * @param {number} bookCount - 取得できた本の冊数
 * @param {readonly string[]} notices - 取得の中で、できなかったことの知らせ。なければ空
 * @returns {KindleFetchStatus}
 */
function createSucceededFetchStatus(attemptedAt, bookCount, notices) {
    return { attemptedAt: attemptedAt.toISOString(), succeeded: true, bookCount, errorMessage: null, notices: [...notices] };
}

/**
 * 取得に失敗したことの記録を作る。
 * @param {Date} attemptedAt - 取得を試みた日時
 * @param {string} errorMessage - 失敗した理由。利用者にそのまま見せる
 * @returns {KindleFetchStatus}
 */
function createFailedFetchStatus(attemptedAt, errorMessage) {
    return { attemptedAt: attemptedAt.toISOString(), succeeded: false, bookCount: null, errorMessage, notices: [] };
}

/**
 * JSON として読んだ記録を、形を確かめて返す。
 * 知らせ（notices）のない記録は、知らせを持たない前の形の記録なので、知らせなしとして読む。
 * @param {*} value - JSON として読んだ、記録のファイルの中身
 * @returns {KindleFetchStatus}
 * @throws {InvalidKindleFetchStatusError} オブジェクトでないとき、日時として読めないとき、succeeded が真偽値でないとき、
 *     成功したのに冊数が整数でないとき、失敗したのに理由が文字列でないとき、知らせが文字列の配列でないとき
 */
function parseKindleFetchStatus(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new InvalidKindleFetchStatusError('取得の記録がオブジェクトではありません');
    }
    const { attemptedAt, succeeded, bookCount, errorMessage } = value;
    const notices = value.notices ?? [];
    if (!Array.isArray(notices) || !notices.every(notice => typeof notice === 'string')) {
        throw new InvalidKindleFetchStatusError(`取得の記録の notices が、文字列の配列ではありません: ${JSON.stringify(value.notices)}`);
    }
    if (typeof attemptedAt !== 'string' || Number.isNaN(Date.parse(attemptedAt))) {
        throw new InvalidKindleFetchStatusError(`取得の記録の attemptedAt が日時ではありません: ${JSON.stringify(attemptedAt)}`);
    }
    if (succeeded === true && Number.isInteger(bookCount)) {
        return createSucceededFetchStatus(new Date(attemptedAt), bookCount, notices);
    }
    if (succeeded === false && typeof errorMessage === 'string') {
        return createFailedFetchStatus(new Date(attemptedAt), errorMessage);
    }
    throw new InvalidKindleFetchStatusError(
        `取得の記録の succeeded・bookCount・errorMessage の組み合わせが正しくありません: ${JSON.stringify({ succeeded, bookCount, errorMessage })}`
    );
}

/** 1 秒のミリ秒数 */
const MILLISECONDS_PER_SECOND = 1000;

/**
 * 記録が、ある時刻より後に試みた取得の、失敗の記録かを返す。
 *
 * 取得が失敗したと分かっているときに、その失敗が記録に書かれたか（記録にある理由を、今回の失敗の理由として見せてよいか）を見分けるのに使う。
 * 記録の日時は、秒より下を切り捨てて書かれることがあるので、秒の単位で比べる。
 *
 * @param {{succeeded: boolean, attemptedAt: string}|null} statusOrNull - 読んだ記録（本の一覧の取得の記録か、読んだ位置の取得の記録）。記録がなければ null
 * @param {Date} startedAt - 取得を始めた時刻。記録の日時と同じ時計（記録を書く PC の時計）で測ったものであること
 * @returns {boolean} 記録が失敗の記録で、その日時が startedAt と同じ秒か、それより後なら true。
 *     記録がないとき、成功の記録のとき、startedAt より前の記録のときは false
 */
function isFailureRecordedSince(statusOrNull, startedAt) {
    if (statusOrNull === null || statusOrNull.succeeded) {
        return false;
    }
    const startedSecond = Math.floor(startedAt.getTime() / MILLISECONDS_PER_SECOND) * MILLISECONDS_PER_SECOND;
    return Date.parse(statusOrNull.attemptedAt) >= startedSecond;
}

export { createSucceededFetchStatus, createFailedFetchStatus, parseKindleFetchStatus, isFailureRecordedSince };
