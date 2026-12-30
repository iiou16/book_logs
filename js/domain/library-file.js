// 蔵書ファイル（エクスポートで書き出し、data/library.json として読み込む形式）と、アプリの中で使う形の相互変換
import { BOOK_FIELDS, createBookRecord } from './book.js';
import { InvalidBookRecordError, InvalidLibraryFileError } from './errors.js';
import { isPlainObject } from './plain-object.js';

/** 書き出す蔵書ファイルの形式の版 */
const LIBRARY_FILE_VERSION = '2.0';

/**
 * 書き出さない設定項目。
 * affiliateId は data/config.json で決める値で、蔵書ファイルに入れると、読み込んだ先の設定を上書きしてしまう。
 */
const SETTINGS_EXCLUDED_FROM_FILE = Object.freeze(['affiliateId']);

/**
 * @typedef {Object} BookNote
 * @property {string} memo - 個人メモ。なければ空文字
 */

/**
 * @typedef {Object} ParsedLibraryFile
 * @property {import('./book.js').BookRecord[]} books - 蔵書。ファイルに書かれた順
 * @property {Object<string, BookNote>} notes - bookId をキーにしたメモ。メモのない本はキーを持たない
 * @property {Object[]} bookshelves - 本棚。ファイルになければ空
 * @property {Object<string, string[]>} bookOrder - 本棚ごとの並び順。ファイルになければ空
 * @property {*} seriesOverrides - 手動のシリーズ設定。ファイルになければ空。正しい形かは確かめていない
 * @property {boolean} hasBookshelfAutoAssign - ファイルに、本棚への自動の振り分けの、決まりと覚えの項目があるか
 * @property {*} bookshelfAutoAssign - 本棚への自動の振り分けの、決まりと覚え。項目がなければ undefined。正しい形かは確かめていない
 * @property {*} readingCorrections - 読書の履歴の、手での直し。項目がなければ undefined。正しい形かは確かめていない
 * @property {Object|null} settings - 表示の設定。ファイルになければ null
 * @property {string|null} exportDate - 書き出した日時（ISO 8601）。ファイルになければ null
 * @property {Object|null} stats - 書き出したときの冊数とメモの数。ファイルになければ null
 * @property {string|null} version - 形式の版。ファイルになければ null
 */

/**
 * @typedef {Object} LibraryFileContent
 * @property {import('./book.js').BookRecord[]} books
 * @property {Object<string, BookNote>} notes - bookId をキーにしたメモ。蔵書にない本のメモは書き出さないが、
 *     stats.notesCount には notes のキーの数をそのまま書く
 * @property {Object[]} bookshelves
 * @property {Object<string, string[]>} bookOrder
 * @property {Object} seriesOverrides
 * @property {import('./bookshelf-auto-assign.js').AutoAssignState} bookshelfAutoAssign - 本棚への自動の振り分けの、決まりと覚え
 * @property {Object<string, import('./reading-corrections.js').ReadingCorrection>} readingCorrections - 読書の履歴の、手での直し
 * @property {Object} settings
 */

/**
 * 蔵書ファイルの本 1 冊を、本のデータとメモに分ける。
 * @param {string} bookKey - ファイルの books でのキー
 * @param {*} fileBook - ファイルの本のデータ
 * @returns {{book: import('./book.js').BookRecord, noteOrNull: BookNote|null}}
 * @throws {InvalidLibraryFileError} 本のデータが本として扱えないとき
 */
function parseFileBook(bookKey, fileBook) {
    let book;
    try {
        book = createBookRecord(fileBook, bookKey);
    } catch (error) {
        if (!(error instanceof InvalidBookRecordError)) {
            throw error;
        }
        throw new InvalidLibraryFileError(`books["${bookKey}"] が不正です: ${error.message}`, { cause: error });
    }

    const noteOrNull = fileBook.memo ? { memo: fileBook.memo } : null;
    return { book, noteOrNull };
}

/**
 * 蔵書ファイルの、省略できる項目を読む。
 * @param {Object} fileData - 蔵書ファイルの中身
 * @param {string} name - 項目の名前
 * @param {function(*): boolean} isValid - 値が正しい形かを返す関数
 * @param {string} expectedShape - メッセージに出す、正しい形の呼び名
 * @returns {*} 項目の値。項目がないか、値が null のときは null
 * @throws {InvalidLibraryFileError} 値が正しい形でないとき
 */
function readOptionalField(fileData, name, isValid, expectedShape) {
    const value = fileData[name];
    if (value === undefined || value === null) {
        return null;
    }
    if (!isValid(value)) {
        throw new InvalidLibraryFileError(`蔵書ファイルの ${name} が、${expectedShape}ではありません`);
    }
    return value;
}

/**
 * 蔵書ファイルの中身を、アプリの中で使う形に変える。
 *
 * 本の中に書かれた memo は、本のデータから外して notes にまとめる。
 * books 以外の項目は省略でき、省略された項目は ParsedLibraryFile の説明のとおりに返す。
 *
 * @param {*} fileData - JSON として読んだ蔵書ファイルの中身
 * @returns {ParsedLibraryFile}
 * @throws {InvalidLibraryFileError} 中身がオブジェクトでないとき、books がオブジェクトでないとき、本のデータが不正なとき
 */
function parseLibraryFile(fileData) {
    if (!isPlainObject(fileData)) {
        throw new InvalidLibraryFileError('蔵書ファイルの中身がオブジェクトではありません');
    }
    if (!isPlainObject(fileData.books)) {
        throw new InvalidLibraryFileError('蔵書ファイルの books が、本の ID をキーにしたオブジェクトではありません');
    }

    const books = [];
    const notes = {};
    Object.entries(fileData.books).forEach(([bookKey, fileBook]) => {
        const { book, noteOrNull } = parseFileBook(bookKey, fileBook);
        books.push(book);
        if (noteOrNull !== null) {
            notes[book.bookId] = noteOrNull;
        }
    });

    return {
        books,
        notes,
        bookshelves: readOptionalField(fileData, 'bookshelves', Array.isArray, '配列') ?? [],
        bookOrder: readOptionalField(fileData, 'bookOrder', isPlainObject, 'オブジェクト') ?? {},
        seriesOverrides: Object.hasOwn(fileData, 'seriesOverrides') ? fileData.seriesOverrides : {},
        hasBookshelfAutoAssign: Object.hasOwn(fileData, 'bookshelfAutoAssign'),
        bookshelfAutoAssign: fileData.bookshelfAutoAssign,
        readingCorrections: fileData.readingCorrections,
        settings: readOptionalField(fileData, 'settings', isPlainObject, 'オブジェクト'),
        exportDate: fileData.exportDate || null,
        stats: fileData.stats || null,
        version: fileData.version || null
    };
}

/**
 * 本 1 冊を、蔵書ファイルの books に書く形に変える。
 * @param {import('./book.js').BookRecord} book
 * @param {BookNote|undefined} note - その本のメモ。なければ undefined
 * @returns {Object}
 */
function serializeFileBook(book, note) {
    const fileBook = {};
    BOOK_FIELDS.forEach(field => {
        fileBook[field] = book[field];
    });
    // 表紙のない本を null で持つ経路があるため、ファイルでは空文字にそろえる
    fileBook.productImage = book.productImage || '';
    fileBook.memo = note?.memo || '';
    if (book.updatedBookId) {
        fileBook.updatedBookId = book.updatedBookId;
    }
    if (book.mangaOrComic !== undefined) {
        fileBook.mangaOrComic = book.mangaOrComic;
    }
    return fileBook;
}

/**
 * アプリの中のデータを、蔵書ファイルに書き出す形に変える。
 *
 * @param {LibraryFileContent} content - 書き出すデータ
 * @param {Date} exportedAt - 書き出した日時として記録する時刻
 * @returns {Object} JSON にして library.json として保存できるオブジェクト
 */
function serializeLibraryFile(content, exportedAt) {
    const books = {};
    content.books.forEach(book => {
        books[book.bookId] = serializeFileBook(book, content.notes[book.bookId]);
    });

    const settings = Object.fromEntries(
        Object.entries(content.settings).filter(([key]) => !SETTINGS_EXCLUDED_FROM_FILE.includes(key))
    );

    return {
        exportDate: exportedAt.toISOString(),
        books,
        bookshelves: content.bookshelves,
        settings,
        bookOrder: content.bookOrder,
        seriesOverrides: content.seriesOverrides,
        bookshelfAutoAssign: content.bookshelfAutoAssign,
        readingCorrections: content.readingCorrections,
        stats: {
            totalBooks: content.books.length,
            notesCount: Object.keys(content.notes).length
        },
        version: LIBRARY_FILE_VERSION
    };
}

export { parseLibraryFile, serializeLibraryFile };
