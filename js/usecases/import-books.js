/**
 * Kindle のファイルから読んだ本の、蔵書への取り込み。
 */
import { createKindleImportRecord } from '../domain/book.js';
import { planKindleAutoImport } from '../domain/kindle-auto-import.js';
import { addBooks } from '../domain/library.js';
import { findKnownKindleBookIdsOrNull, setKnownKindleBookIds } from '../domain/user-data.js';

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

/**
 * 定期的に取得した Kindle の本の一覧から、まだ確かめていない新しい本を蔵書に足し、一覧の本を確かめ済みとして覚える。
 *
 * 足す本も、新しく覚える本もなければ、何も保存しない。
 *
 * @param {import('./library-session.js').LibrarySession} session
 * @param {readonly import('../domain/book.js').BookRecord[]} kindleBooks - 取得した一覧の本
 * @param {number} importedAt - 取り込んだ日時（1970 年からのミリ秒）
 * @returns {Promise<import('../domain/book.js').BookRecord[]>} 蔵書に足した本。足した本がなければ空
 */
async function autoImportKindleBooks(session, kindleBooks, importedAt) {
    let addedBooks = [];
    // 順番を待っている変更が先に蔵書を変えることがあるので、足す本は、変更を適用する時点の蔵書から決める
    await session.applyChange(snapshot => {
        const knownBookIdsOrNull = findKnownKindleBookIdsOrNull(snapshot.userData);
        const plan = planKindleAutoImport(kindleBooks, snapshot.library.books, knownBookIdsOrNull);
        addedBooks = plan.booksToAdd.map(book => createKindleImportRecord(book, importedAt));
        return {
            library: addedBooks.length === 0 ? snapshot.library : addBooks(snapshot.library, addedBooks, importedAt),
            userData: plan.knownBookIds === knownBookIdsOrNull
                ? snapshot.userData
                : setKnownKindleBookIds(snapshot.userData, plan.knownBookIds)
        };
    });
    return addedBooks;
}

export { createExistingBookChecker, importKindleBooks, autoImportKindleBooks };
