// 控えのフォルダのファイルを、名前の種類に合う形として読む
import { findReadingLogFileKindOrNull, parseReadingFollowup, parseReadingSnapshot } from './reading-log.js';
import { parseSessionImport } from './reading-sessions.js';

const PARSERS = Object.freeze({ snapshot: parseReadingSnapshot, followup: parseReadingFollowup, sessions: parseSessionImport });

/**
 * 読んだファイル。種類ごとに、中身の形が決まる。
 * @typedef {{kind: 'snapshot', content: import('./reading-log.js').ReadingSnapshot}
 *     | {kind: 'followup', content: import('./reading-log.js').ReadingFollowup}
 *     | {kind: 'sessions', content: import('./reading-sessions.js').SessionImport}} ReadingLogFile
 */

/**
 * JSON として読んだ中身を、ファイルの名前の種類に合う形として、確かめて返す。
 * @param {*} value - JSON として読んだ、ファイルの中身
 * @param {string} fileName - ファイルの名前（フォルダを含まない）。控えのフォルダに置くファイルの形の名前であること
 * @returns {ReadingLogFile}
 * @throws {import('./errors.js').InvalidReadingLogFileError} 知らない版のとき、項目の形が違うとき、名前と中身の取得の ID・日時が合わないとき
 * @throws {TypeError} fileName が、控えのフォルダに置くファイルの形の名前でないとき
 */
function parseReadingLogFile(value, fileName) {
    const kind = findReadingLogFileKindOrNull(fileName);
    if (kind === null) {
        throw new TypeError(`控えのフォルダに置くファイルの名前ではありません: ${fileName}`);
    }
    return /** @type {ReadingLogFile} */ ({ kind, content: PARSERS[kind](value, fileName) });
}

export { parseReadingLogFile };
