// Amazon の「データをリクエスト」のファイルから取り出した、読書のセッションの記録（sessions）の形。
// 取り込みのスクリプトが書く。アプリから読むときも、この形を使う。控えと同じフォルダに置き、書いた後は書き換えない
import { isPlainObject } from './plain-object.js';
import {
    READING_LOG_FORMAT_VERSION, assertCaptureIdentity, invalidFile, isDateTimeText, truncateToSecond
} from './reading-log.js';

const SESSIONS_KIND = 'sessions';

/**
 * 読書のセッション。1 冊の本を、1 回開いていた間のこと。
 * @typedef {Object} ReadingSession
 * @property {string} asin
 * @property {string|null} startedAt - 始まりの日時（ISO 8601）。端末が記録していなければ null
 * @property {string} endedAt - 終わりの日時（ISO 8601）
 * @property {number|null} readingMillis - 読んだ時間（ミリ秒。0 以上の整数）。端末が記録していなければ null
 * @property {string|null} deviceId - 端末を見分ける名前。端末の番号を、元に戻せない形に置き換えたもの。分からなければ null
 * @property {string|null} deviceFamily - 端末の種類（「Kindle for PC」など）。分からなければ null
 */

/**
 * 1 回の取り込みで書く、読書のセッションの記録。
 * @typedef {Object} SessionImport
 * @property {number} formatVersion
 * @property {string} captureId - 取り込みの ID（8 桁の 16 進数）
 * @property {string} fetchedAt - エクスポートから取り出した日時（ISO 8601。秒に切りそろえてある）
 * @property {ReadingSession[]} sessions - エクスポートにあった順
 * @property {Object<string, string>} titles - asin から、エクスポートにあった題名。題名のなかった本は、入らない
 */

/**
 * @param {*} value
 * @returns {boolean} 文字列か null か
 */
function isTextOrNull(value) {
    return value === null || typeof value === 'string';
}

/**
 * @param {*} session
 * @returns {boolean} セッションとして、決められた形か
 */
function isReadingSession(session) {
    return isPlainObject(session) && typeof session.asin === 'string' && session.asin !== ''
        && (session.startedAt === null || isDateTimeText(session.startedAt)) && isDateTimeText(session.endedAt)
        && (session.readingMillis === null || (Number.isInteger(session.readingMillis) && session.readingMillis >= 0))
        && isTextOrNull(session.deviceId) && isTextOrNull(session.deviceFamily);
}

/**
 * JSON として読んだ、読書のセッションの記録を、形を確かめて返す。
 * @param {*} value - JSON として読んだ、ファイルの中身
 * @param {string} fileName - ファイルの名前（フォルダを含まない）
 * @returns {SessionImport}
 * @throws {import('./errors.js').InvalidReadingLogFileError} 知らない版のとき、項目の形が違うとき、名前と中身の取り込みの ID・日時が合わないとき
 */
function parseSessionImport(value, fileName) {
    assertCaptureIdentity(value, fileName, SESSIONS_KIND);
    if (!Array.isArray(value.sessions)) {
        throw invalidFile(fileName, 'sessions が配列ではありません');
    }
    const sessions = value.sessions.map((session, index) => {
        if (!isReadingSession(session)) {
            throw invalidFile(fileName, `sessions の ${index + 1} 番目が正しくありません`);
        }
        return {
            asin: session.asin, startedAt: session.startedAt, endedAt: session.endedAt, readingMillis: session.readingMillis,
            deviceId: session.deviceId, deviceFamily: session.deviceFamily
        };
    });
    if (!isPlainObject(value.titles) || !Object.values(value.titles).every(title => typeof title === 'string')) {
        throw invalidFile(fileName, 'titles が、asin から題名へのオブジェクトではありません');
    }
    return {
        formatVersion: READING_LOG_FORMAT_VERSION, captureId: value.captureId, fetchedAt: value.fetchedAt,
        sessions, titles: { ...value.titles }
    };
}

/**
 * 読書のセッションの記録を作る。
 * @param {{captureId: string, fetchedAt: Date}} capture - 取り込みの ID と、エクスポートから取り出した日時
 * @param {readonly ReadingSession[]} sessions
 * @param {Object<string, string>} titles - asin から題名
 * @returns {SessionImport}
 */
function createSessionImport({ captureId, fetchedAt }, sessions, titles) {
    return {
        formatVersion: READING_LOG_FORMAT_VERSION, captureId, fetchedAt: truncateToSecond(fetchedAt).toISOString(),
        sessions: sessions.map(session => ({ ...session })), titles: { ...titles }
    };
}

export { parseSessionImport, createSessionImport };
