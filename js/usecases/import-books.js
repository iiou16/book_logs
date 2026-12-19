/**
 * Kindle のファイルから読んだ本の、蔵書への取り込み。
 */
import { createKindleImportRecord } from '../domain/book.js';

/**
 * 取り込みの結果。
 * @typedef {Object} ImportResult
 * @property {number} total - 取り込もうとした本の数
 * @property {number} added - 蔵書に足した本の数
 * @property {number} skipped - 足さなかった本の数。蔵書にすでにある本と、取り込もうとした中で ID が重なった 2 冊目以降
 */

/**
 * 本が蔵書にすでにあるかを調べる関数を作る。
 * @param {readonly import('../domain/book.js').BookRecord[]} libraryBooks - 蔵書の本
 * @returns {function(import('../domain/book.js').BookRecord): boolean} 同じ ID の本が蔵書にあれば true を返す関数
 */
function createExistingBookChecker(libraryBooks) {
    const existingBookIds = new Set(libraryBooks.map(book => book.bookId));
    return book => existingBookIds.has(book.bookId);
}

/**
 * 選んだ本を、Kindle から取り込んだ本として蔵書に足す。蔵書にすでにある本は足さない。
 * @param {import('./library-session.js').LibrarySession} session
 * @param {readonly import('../domain/book.js').BookRecord[]} selectedBooks - 取り込む本
 * @param {number} importedAt - 取り込んだ日時（1970 年からのミリ秒）
 * @returns {Promise<ImportResult>}
 */
async function importKindleBooks(session, selectedBooks, importedAt) {
    const knownBookIds = new Set(session.books.map(book => book.bookId));
    const newBooks = [];
    selectedBooks.forEach(book => {
        if (!knownBookIds.has(book.bookId)) {
            knownBookIds.add(book.bookId);
            newBooks.push(createKindleImportRecord(book, importedAt));
        }
    });

    await session.addBooks(newBooks, importedAt);
    return { total: selectedBooks.length, added: newBooks.length, skipped: selectedBooks.length - newBooks.length };
}

export { createExistingBookChecker, importKindleBooks };
