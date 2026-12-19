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

export { parseKindleFile };
