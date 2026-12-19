/**
 * Kindle の蔵書を書き出したファイル（本の配列の JSON）の解析。
 */
import { createBookRecord } from '../domain/book.js';
import { InvalidBookRecordError } from '../domain/errors.js';
import { KindleFileFormatError } from './errors.js';

/**
 * Kindle のファイルの中身を、本の配列に変える。
 * @param {string} text - ファイルの中身。本（bookId、古い形式では asin を持つオブジェクト）の配列を表す JSON
 * @returns {import('../domain/book.js').BookRecord[]} ファイルにある順の本。同じ ID の本が重なっていても、そのまま返す
 * @throws {KindleFileFormatError} JSON として読めないとき、配列でないとき、本として読めない要素があるとき
 */
function parseKindleFile(text) {
    let entries;
    try {
        entries = JSON.parse(text);
    } catch (error) {
        if (!(error instanceof SyntaxError)) {
            throw error;
        }
        throw new KindleFileFormatError(`JSON として読めません（${error.message}）`, { cause: error });
    }
    if (!Array.isArray(entries)) {
        throw new KindleFileFormatError('本の配列ではありません');
    }

    return entries.map((entry, index) => {
        try {
            return createBookRecord(entry, null);
        } catch (error) {
            if (!(error instanceof InvalidBookRecordError)) {
                throw error;
            }
            throw new KindleFileFormatError(`${index + 1} 件目を本として読めません（${error.message}）`, { cause: error });
        }
    });
}

/**
 * 利用者が選んだ Kindle のファイルを読んで、本の配列に変える。
 * @param {Blob} file - 利用者が選んだファイル
 * @returns {Promise<import('../domain/book.js').BookRecord[]>} ファイルにある順の本
 * @throws {KindleFileFormatError} ファイルを開けないとき（選んだ後に消された、読む権限がない、など）と、
 *     中身を本の配列として読めないとき
 */
async function readKindleFile(file) {
    let text;
    try {
        text = await file.text();
    } catch (error) {
        // ブラウザは、ファイルを開けないときに DOMException（NotFoundError、NotReadableError）で拒否する
        if (!(error instanceof DOMException)) {
            throw error;
        }
        throw new KindleFileFormatError(`ファイルを開けません（${error.message}）`, { cause: error });
    }
    return parseKindleFile(text);
}

export { parseKindleFile, readKindleFile };
