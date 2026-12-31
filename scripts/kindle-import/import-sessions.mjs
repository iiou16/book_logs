// 広げたエクスポートのフォルダから、読書のセッションの記録を作って、控えのフォルダに足す
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { InvalidReadingLogFileError } from '../../js/domain/errors.js';
import { parseReadingLogFile } from '../../js/domain/reading-log-file.js';
import { buildReadingLogFileName, findReadingLogFileKindOrNull } from '../../js/domain/reading-log.js';
import { createSessionImport } from '../../js/domain/reading-sessions.js';
import { isFileOperationError } from '../kindle-fetch/errors.mjs';
import { writeNewJsonFile } from '../kindle-fetch/json-file.mjs';
import { OWNERSHIP_DIR, SESSIONS_FILE, readExportSessions, readOwnershipTitles } from './amazon-export.mjs';
import { KindleExportFormatError, UnreadableSessionImportError } from './errors.mjs';

const SESSIONS_KIND = 'sessions';
const JSON_EXTENSION = '.json';

/**
 * 取り込みの結果。
 * @typedef {Object} SessionImportResult
 * @property {string|null} fileName - 書いたファイルの名前。同じ中身の記録がもうあって、書かなかったときは null
 * @property {string|null} existingFileName - 同じ中身の記録を持っていたファイルの名前。なければ null
 * @property {number} sessionCount - セッションの数
 * @property {number} bookCount - セッションに出てくる本の冊数
 * @property {number} titleCount - そのうち、題名が分かった本の冊数
 * @property {number} skippedRowCount - 本の ID がなくて、飛ばした行の数
 * @property {string|null} firstEndedAt - いちばん古いセッションの終わりの日時（ISO 8601）。セッションがなければ null
 * @property {string|null} lastEndedAt - いちばん新しいセッションの終わりの日時（ISO 8601）。セッションがなければ null
 */

/**
 * エクスポートのファイルを、文字列として読む。
 * @param {string} exportDir - 広げたエクスポートのフォルダ
 * @param {string} relativePath - その中での場所
 * @returns {string}
 * @throws {KindleExportFormatError} ファイルがないとき、読めないとき
 */
function readExportFile(exportDir, relativePath) {
    try {
        return fs.readFileSync(path.join(exportDir, relativePath), 'utf8');
    } catch (error) {
        if (!isFileOperationError(error)) {
            throw error;
        }
        throw new KindleExportFormatError(
            `エクスポートの中の ${relativePath} を読めません（${error.code}）。Kindle の分の ZIP か、それを広げたフォルダを指定してください`,
            { cause: error }
        );
    }
}

/**
 * 本の権利の記録のフォルダから、題名を集める。
 * @param {string} exportDir - 広げたエクスポートのフォルダ
 * @returns {Map<string, string>} asin から題名
 * @throws {KindleExportFormatError} フォルダがないとき、JSON のファイルが 1 つもないとき、読めないファイルがあるとき
 */
function readAllOwnershipTitles(exportDir) {
    let names;
    try {
        names = fs.readdirSync(path.join(exportDir, OWNERSHIP_DIR)).filter(name => name.endsWith(JSON_EXTENSION)).sort();
    } catch (error) {
        if (!isFileOperationError(error)) {
            throw error;
        }
        throw new KindleExportFormatError(
            `エクスポートの中の ${OWNERSHIP_DIR} を読めません（${error.code}）。Kindle の分の ZIP か、それを広げたフォルダを指定してください`,
            { cause: error }
        );
    }
    if (names.length === 0) {
        throw new KindleExportFormatError(`エクスポートの中の ${OWNERSHIP_DIR} に、JSON のファイルがありません`);
    }
    const titles = new Map();
    for (const name of names) {
        const relativePath = path.join(OWNERSHIP_DIR, name);
        readOwnershipTitles(readExportFile(exportDir, relativePath), relativePath).forEach((title, asin) => titles.set(asin, title));
    }
    return titles;
}

/**
 * 控えのフォルダに、同じセッションと題名を持つ記録が、もうあるかを調べる。
 * @param {string} readingLogDir - 控えのフォルダ。なければ、何もないものとして扱う
 * @param {import('../../js/domain/reading-sessions.js').SessionImport} sessionImport - これから書く記録
 * @returns {string|null} 同じ中身の記録のファイルの名前。なければ null
 * @throws {UnreadableSessionImportError} JSON や形が正しくない記録が、フォルダにあるとき。その記録があるうちは、アプリが履歴を組み立てられないので、
 *     取り込んでも画面に出ない
 * @throws {Error} フォルダや、記録のファイルを読めないとき
 */
function findSameImportNameOrNull(readingLogDir, sessionImport) {
    const names = fs.existsSync(readingLogDir)
        ? fs.readdirSync(readingLogDir).filter(name => findReadingLogFileKindOrNull(name) === SESSIONS_KIND).sort() : [];
    for (const name of names) {
        const text = fs.readFileSync(path.join(readingLogDir, name), 'utf8');
        let content;
        try {
            ({ content } = parseReadingLogFile(JSON.parse(text), name));
        } catch (error) {
            if (!(error instanceof SyntaxError) && !(error instanceof InvalidReadingLogFileError)) {
                throw error;
            }
            throw new UnreadableSessionImportError(
                `控えのフォルダに、読めない記録があります: ${name}（${error.message}）。このファイルを直すか、フォルダの外へ移してから、取り込み直してください`,
                { cause: error }
            );
        }
        if (isDeepStrictEqual(content.sessions, sessionImport.sessions) && isDeepStrictEqual(content.titles, sessionImport.titles)) {
            return name;
        }
    }
    return null;
}

/**
 * 広げたエクスポートのフォルダから、読書のセッションの記録を作って、控えのフォルダに、新しいファイルとして書く。
 *
 * 前に書いたファイルは、書き換えも消しもしない。同じ中身の記録がもうあれば、書かない（同じエクスポートを 2 度取り込んでも、ファイルを増やさない）。
 *
 * @param {string} exportDir - 広げたエクスポートのフォルダ
 * @param {string} readingLogDir - 控えのフォルダ。なければ作る
 * @param {{captureId: string, fetchedAt: Date}} capture - 取り込みの ID と、取り込んだ日時
 * @returns {SessionImportResult}
 * @throws {KindleExportFormatError} エクスポートのファイルがないとき、読める形でないとき。何も書かない
 * @throws {import('../kindle-fetch/errors.mjs').ReadingLogFileExistsError} 同じ名前のファイルが、もうあるとき
 * @throws {UnreadableSessionImportError} 控えのフォルダに、前に取り込んだ記録で、読める形でないものがあるとき。何も書かない
 * @throws {Error} 控えのフォルダや、中の記録を読めないとき、書き込めないとき。Node.js のファイル操作の例外をそのまま投げる
 */
function importExportSessions(exportDir, readingLogDir, capture) {
    const { sessions, skippedRowCount } = readExportSessions(readExportFile(exportDir, SESSIONS_FILE));
    const allTitles = readAllOwnershipTitles(exportDir);
    const asins = [...new Set(sessions.map(session => session.asin))].sort();
    const titles = Object.fromEntries(asins.filter(asin => allTitles.has(asin)).map(asin => [asin, allTitles.get(asin)]));
    const sessionImport = createSessionImport(capture, sessions, titles);
    const existingFileName = findSameImportNameOrNull(readingLogDir, sessionImport);
    const fileName = existingFileName === null ? buildReadingLogFileName(SESSIONS_KIND, sessionImport.fetchedAt, sessionImport.captureId) : null;
    if (fileName !== null) {
        writeNewJsonFile(path.join(readingLogDir, fileName), sessionImport);
    }
    const endedAt = sessions.map(session => session.endedAt).sort();
    return {
        fileName, existingFileName, sessionCount: sessions.length, bookCount: asins.length, titleCount: Object.keys(titles).length,
        skippedRowCount, firstEndedAt: endedAt[0] ?? null, lastEndedAt: endedAt.at(-1) ?? null
    };
}

export { importExportSessions };
