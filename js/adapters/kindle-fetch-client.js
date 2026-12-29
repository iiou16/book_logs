// サーバーに、Kindle の購入済みの本の一覧を取得させる
import { KindleFetchRequestError, ServerRequestError } from './errors.js';
import { requestServerApi } from './server-api.js';

const KINDLE_FETCH_API_PATH = 'api/kindle-fetch';

/**
 * サーバーが取得を終えた結果。
 * @typedef {Object} KindleFetchOutcome
 * @property {boolean} succeeded - 取得に成功したら true、取得を始めたうえで失敗したら false
 * @property {Date} startedAt - サーバーが取得を始めた日時。サーバーの時計で測ったもの
 */

/**
 * サーバーに Kindle の本の一覧を取得させ、取得が終わるまで待つ。
 *
 * 取得した一覧（data/kindle.json）と、成功か失敗かの記録（data/kindle-fetch-status.json）は、サーバーの側がファイルに書く。
 * 取得が失敗したときは、記録が書かれずに終わることもある。
 *
 * @param {(url: string, init: RequestInit) => Promise<Response>} fetchFunction - 要求を送る関数。ブラウザでは fetch を包んで渡す
 * @returns {Promise<KindleFetchOutcome>} サーバーが取得を終えた結果
 * @throws {KindleFetchRequestError} サーバーに届かないとき、サーバーが取得を断ったとき（取得の途中、前の取得から間隔が空いていない、
 *     ほかの端末からの求め）、取得のスクリプトを起動できなかったとき、応答を受け取れないか、読める形でないとき。理由をメッセージに持つ。
 *     応答を受け取れなかったときは、サーバーの側で取得が始まっていることもある
 */
async function requestKindleFetch(fetchFunction) {
    let payload;
    try {
        // 本文は空のオブジェクトにする。サーバーは、ほかのサイトのページが送れない、JSON の本文を持つ要求だけを受け付ける
        payload = await requestServerApi(fetchFunction, { method: 'POST', path: KINDLE_FETCH_API_PATH, body: {} });
    } catch (error) {
        if (!(error instanceof ServerRequestError)) {
            throw error;
        }
        throw new KindleFetchRequestError(error.message, { cause: error });
    }
    if (typeof payload?.succeeded !== 'boolean') {
        throw new KindleFetchRequestError('サーバーが返した取得の結果が、成功か失敗かを読める形ではありません');
    }
    const startedAt = new Date(typeof payload.startedAt === 'string' ? payload.startedAt : NaN);
    if (Number.isNaN(startedAt.getTime())) {
        throw new KindleFetchRequestError('サーバーが返した取得の結果が、取得を始めた日時を読める形ではありません');
    }
    return { succeeded: payload.succeeded, startedAt };
}

export { requestKindleFetch };
