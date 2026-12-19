// 蔵書（本の一覧と、その集計）の形と、蔵書を変える操作。どの操作も元の蔵書を書き換えず、新しい蔵書を返す
import { BookNotFoundError, DuplicateBookError, InvalidBookRecordError } from './errors.js';

/**
 * @typedef {Object} LibraryMetadata
 * @property {number} totalBooks - 蔵書の冊数
 * @property {number} manuallyAdded - 手で足した本（source が 'manual_add'）の冊数
 * @property {number} importedFromKindle - Kindle から取り込んだ本（source が 'kindle_import'）の冊数
 * @property {number|string|null} lastImportDate - 最後に取り込んだ日時。取り込んだことがなければ null
 */

/**
 * @typedef {Object} Library
 * @property {import('./book.js').BookRecord[]} books
 * @property {LibraryMetadata} metadata - books から数えた集計。books を変えたら必ず数え直す
 */

/**
 * 本の一覧から蔵書を作る。
 * @param {import('./book.js').BookRecord[]} books
 * @param {number|string|null} lastImportDate - 最後に取り込んだ日時。取り込んだことがなければ null
 * @returns {Library}
 */
function createLibrary(books, lastImportDate) {
    return {
        books,
        metadata: {
            totalBooks: books.length,
            manuallyAdded: books.filter(book => book.source === 'manual_add').length,
            importedFromKindle: books.filter(book => book.source === 'kindle_import').length,
            lastImportDate
        }
    };
}

/**
 * 1 冊もない蔵書を作る。
 * @returns {Library}
 */
function createEmptyLibrary() {
    return createLibrary([], null);
}

/**
 * 読み込んだ蔵書ファイルから蔵書を作る。
 * @param {import('./library-file.js').ParsedLibraryFile} libraryFile
 * @returns {Library} 最後に取り込んだ日時は、ファイルを書き出した日時にする
 */
function createLibraryFromFile(libraryFile) {
    return createLibrary(libraryFile.books, libraryFile.exportDate);
}

/**
 * 蔵書に本を足す。
 * @param {Library} library
 * @param {import('./book.js').BookRecord[]} books - 足す本。空でもよい
 * @param {number|null} importedAt - 取り込みで足すなら、取り込んだ日時（1970 年からのミリ秒）。取り込みでなければ null
 * @returns {Library}
 * @throws {DuplicateBookError} 足す本の ID が、蔵書の本か、足す本どうしで重なるとき
 */
function addBooks(library, books, importedAt) {
    const bookIds = new Set(library.books.map(book => book.bookId));
    books.forEach(book => {
        if (bookIds.has(book.bookId)) {
            throw new DuplicateBookError(`この本は既に蔵書に追加されています: ${book.bookId}`);
        }
        bookIds.add(book.bookId);
    });
    return createLibrary([...library.books, ...books], importedAt ?? library.metadata.lastImportDate);
}

/**
 * 本の項目を書き換える。
 * @param {Library} library
 * @param {string} bookId - 書き換える本の、今の ID
 * @param {Object} updates - 書き換える項目と値。値が undefined の項目は、本から消す。bookId を入れると本の ID を変える
 * @returns {Library}
 * @throws {BookNotFoundError} bookId の本が蔵書にないとき
 * @throws {InvalidBookRecordError} updates の bookId が、空でない文字列でないとき。本の ID は消せない
 * @throws {DuplicateBookError} 変えた後の ID が、ほかの本と重なるとき
 */
function updateBook(library, bookId, updates) {
    assertHasBook(library, bookId);
    const newBookId = Object.hasOwn(updates, 'bookId') ? updates.bookId : bookId;
    if (typeof newBookId !== 'string' || newBookId === '') {
        throw new InvalidBookRecordError(`本の ID（bookId）を ${JSON.stringify(newBookId)} にはできません: ${bookId}`);
    }
    if (newBookId !== bookId && library.books.some(book => book.bookId === newBookId)) {
        throw new DuplicateBookError(`この商品コードは既に使用されています: ${newBookId}`);
    }
    const books = library.books.map(book => {
        if (book.bookId !== bookId) {
            return book;
        }
        const entries = Object.entries({ ...book, ...updates }).filter(([, value]) => value !== undefined);
        return Object.fromEntries(entries);
    });
    return createLibrary(books, library.metadata.lastImportDate);
}

/**
 * 蔵書から本を消す。
 * @param {Library} library
 * @param {string} bookId
 * @returns {Library}
 * @throws {BookNotFoundError} bookId の本が蔵書にないとき
 */
function removeBook(library, bookId) {
    assertHasBook(library, bookId);
    return createLibrary(library.books.filter(book => book.bookId !== bookId), library.metadata.lastImportDate);
}

/**
 * @param {Library} library
 * @param {string} bookId
 * @throws {BookNotFoundError}
 */
function assertHasBook(library, bookId) {
    if (!library.books.some(book => book.bookId === bookId)) {
        throw new BookNotFoundError(`指定された書籍が見つかりません: ${bookId}`);
    }
}

export { createLibrary, createEmptyLibrary, createLibraryFromFile, addBooks, updateBook, removeBook };
