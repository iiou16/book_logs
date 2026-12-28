// サーバーの API への要求
import { ServerRequestError } from './errors.js';

const JSON_CONTENT_TYPE = 'application/json';
const HTTP_STATUS_NO_CONTENT = 204;

/** ページを配っているサーバーが、API を持っていないとみられるときに添える案内 */
const SERVER_HINT = './scripts/serve.sh でサーバーを起動しているかを確かめてください';

/**
 * API への要求。
 * @typedef {Object} ServerApiRequest
 * @property {string} method - 'GET' 'PUT' 'POST' のいずれか
 * @property {string} path - ページからの相対パス（'api/library' など）
 * @property {Object} [body] - JSON にして送る本文。送らないなら、項目ごと省く
 */

/**
 * サーバーの API に要求を送り、応答の本文を返す。
 * @param {(url: string, init: RequestInit) => Promise<Response>} fetchFunction - 要求を送る関数。ブラウザでは fetch を包んで渡す
 * @param {ServerApiRequest} request
 * @returns {Promise<Object|null>} 応答の本文（JSON を読んだ値）。本文のない応答なら null
 * @throws {ServerRequestError} サーバーに届かなかったとき、サーバーが失敗を返したとき、応答が JSON でないとき。
 *     サーバーが失敗の種類を返していれば、code に持つ
 */
async function requestServerApi(fetchFunction, request) {
    const { method, path } = request;
    // 保存した直後の読み直しで、古い応答を読まないようにする
    const init = { method, cache: 'no-store' };
    if (Object.hasOwn(request, 'body')) {
        init.headers = { 'Content-Type': JSON_CONTENT_TYPE };
        init.body = JSON.stringify(request.body);
    }

    let response;
    let text;
    try {
        response = await fetchFunction(path, init);
        text = await response.text();
    } catch (error) {
        // fetch は、サーバーに届かないときと、応答を受け取る途中で通信が切れたときに TypeError を投げる
        if (!(error instanceof TypeError)) {
            throw error;
        }
        throw new ServerRequestError(`サーバーに届きませんでした（${method} ${path}）。${SERVER_HINT}`, {
            code: null, cause: error
        });
    }
    if (response.status === HTTP_STATUS_NO_CONTENT) {
        return null;
    }

    let payload;
    try {
        payload = JSON.parse(text);
    } catch (error) {
        if (!(error instanceof SyntaxError)) {
            throw error;
        }
        throw new ServerRequestError(
            `サーバーの応答が JSON ではありません（${method} ${path}、HTTP ${response.status}）。${SERVER_HINT}`,
            { code: null, cause: error }
        );
    }
    if (!response.ok) {
        throw createFailureResponseError(request, response.status, payload);
    }
    return payload;
}

/**
 * サーバーが返した失敗の応答から、例外を作る。
 * @param {ServerApiRequest} request
 * @param {number} status - 応答の状態コード
 * @param {*} payload - 応答の本文。{error: {code, message}} の形のはずである
 * @returns {ServerRequestError}
 */
function createFailureResponseError({ method, path }, status, payload) {
    const failure = payload?.error;
    if (typeof failure?.code !== 'string' || typeof failure?.message !== 'string') {
        return new ServerRequestError(
            `サーバーが、読めない形の失敗を返しました（${method} ${path}、HTTP ${status}）。${SERVER_HINT}`, { code: null }
        );
    }
    return new ServerRequestError(failure.message, { code: failure.code });
}

export { requestServerApi };
