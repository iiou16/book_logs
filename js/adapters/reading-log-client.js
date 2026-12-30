// サーバーから、読んだ位置の控えのフォルダのファイルをまとめて受け取り、アプリの中で使う形に読む
import { InvalidReadingLogFileError } from '../domain/errors.js';
import { findReadingLogFileKindOrNull, parseReadingFollowup, parseReadingSnapshot } from '../domain/reading-log.js';
import { DataFileReadError, ServerRequestError } from './errors.js';
import { requestServerApi } from './server-api.js';

const READING_LOG_API_PATH = 'api/reading-log';
/** サーバーが、控えのフォルダがないとき（1 度も取得していないとき）に返す、失敗の種類 */
const FOLDER_NOT_FOUND_CODE = 'reading_log_not_found';

/**
 * 受け取った控え。
 * @typedef {Object} ReadingLog
 * @property {import('../domain/reading-log.js').ReadingSnapshot[]} snapshots - 位置の控え。ファイルの名前の順
 * @property {import('../domain/reading-log.js').ReadingFollowup[]} followups - 取得の後の記録。ファイルの名前の順
 * @property {string[]} otherNames - フォルダにあった、控えでも取得の後の記録でもない名前
 */

/**
 * @param {*} payload - サーバーの応答の本文
 * @returns {boolean} 応答が、決められた形か
 */
function isReadingLogPayload(payload) {
    return Array.isArray(payload?.files) && Array.isArray(payload.otherNames)
        && payload.files.every(file => typeof file?.name === 'string' && typeof file.text === 'string')
        && payload.otherNames.every(name => typeof name === 'string');
}

/**
 * 控えのフォルダのファイルを受け取って読む。
 *
 * 読めないファイルが 1 つでもあれば、読めたものだけを返さずに、例外にする。
 * 読めないファイルを飛ばして履歴を組み立てると、その前後の期間が、黙って変わるためである。
 *
 * @param {(url: string, init: RequestInit) => Promise<Response>} fetchFunction - 要求を送る関数。ブラウザでは fetch を包んで渡す
 * @returns {Promise<ReadingLog|null>} 控え。控えのフォルダがなければ（1 度も取得していなければ）null
 * @throws {DataFileReadError} サーバーに届かないとき、サーバーが失敗を返したとき、応答が決められた形でないとき、
 *     読めないファイルがあるとき（メッセージに、読めないファイルの名前をすべて持つ）
 */
async function fetchReadingLogOrNull(fetchFunction) {
    let payload;
    try {
        payload = await requestServerApi(fetchFunction, { method: 'GET', path: READING_LOG_API_PATH });
    } catch (error) {
        if (!(error instanceof ServerRequestError)) {
            throw error;
        }
        if (error.code === FOLDER_NOT_FOUND_CODE) {
            return null;
        }
        throw new DataFileReadError(`読んだ位置の控えを受け取れませんでした: ${error.message}`, { cause: error });
    }
    if (!isReadingLogPayload(payload)) {
        throw new DataFileReadError('サーバーが返した、読んだ位置の控えの一覧が、読める形ではありません');
    }

    const log = { snapshots: [], followups: [], otherNames: payload.otherNames };
    const problems = [];
    for (const { name, text } of payload.files) {
        try {
            const value = JSON.parse(text);
            if (findReadingLogFileKindOrNull(name) === 'snapshot') {
                log.snapshots.push(parseReadingSnapshot(value, name));
            } else {
                log.followups.push(parseReadingFollowup(value, name));
            }
        } catch (error) {
            if (!(error instanceof SyntaxError) && !(error instanceof InvalidReadingLogFileError)) {
                throw error;
            }
            problems.push(error instanceof SyntaxError ? `${name}（JSON として読めません）` : error.message);
        }
    }
    if (problems.length > 0) {
        throw new DataFileReadError(`控えのフォルダ（data/reading-log/）に、読めないファイルがあります: ${problems.join('、')}`);
    }
    return log;
}

export { fetchReadingLogOrNull };
