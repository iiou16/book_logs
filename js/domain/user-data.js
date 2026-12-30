// ユーザーデータ（本棚・メモ・並び順・シリーズ設定・表示の設定・読書の履歴の直し）の形と、それを変える操作。
// どの操作も元のユーザーデータを書き換えず、新しいユーザーデータを返す
import {
    assertAutoAssignMatchesBookshelves, clearAutoAssign, forgetBook, forgetBookshelf, readStoredAutoAssign,
    renameBookInAutoAssign
} from './bookshelf-auto-assign.js';
import { BookshelfNotFoundError, InvalidReadingCorrectionError, InvalidUserDataError } from './errors.js';
import { isPlainObject } from './plain-object.js';
import { assertValidReadingCorrection, readStoredReadingCorrections } from './reading-corrections.js';

/** 書き出すユーザーデータの形式の版 */
const USER_DATA_VERSION = '2.0';

/**
 * @typedef {Object} Bookshelf
 * @property {string} id
 * @property {string} name
 * @property {string} emoji
 * @property {string} description
 * @property {boolean} isPublic - 共有ページを作れる本棚か
 * @property {string[]} books - 本棚に入っている本の bookId。本棚に足した順
 * @property {string} createdAt - 作った日時（ISO 8601）
 * @property {string} [lastUpdated] - 最後に編集した日時（ISO 8601）
 * @property {Object} [staticPageInfo] - 最後に作った共有ページのファイル名・日時・URL
 */

/**
 * @typedef {Object} UserData
 * @property {Bookshelf[]} bookshelves - 本棚。画面に出す順
 * @property {Object<string, import('./library-file.js').BookNote>} notes - bookId をキーにしたメモ
 * @property {Object<string, string[]>} bookOrder - 本棚の ID（全ての本は 'all'、どの本棚にも入っていない本は 'unshelved'）をキーにした、
 *     手で並べた本の順
 * @property {Object<string, Object>} seriesOverrides - bookId をキーにした手動のシリーズ設定
 * @property {import('./settings.js').Settings} settings
 * @property {string[]} [hiddenBooks] - 隠す本の bookId。古いデータにだけある
 * @property {import('./bookshelf-auto-assign.js').AutoAssignState} [bookshelfAutoAssign] - 本棚への自動の振り分けの、
 *     決まりと覚え。項目を持たない保存データや蔵書ファイルから作ったユーザーデータには、ないことがある。読むときは getAutoAssign を使う
 * @property {Object<string, import('./reading-corrections.js').ReadingCorrection>} [readingCorrections] - 履歴の ID をキーにした、
 *     読書の履歴の、手での直し。1 度も直していなければ、ないことがある。読むときは getReadingCorrections を使う
 * @property {string} exportDate - このユーザーデータを作った日時（ISO 8601）
 * @property {{totalBooks: number, notesCount: number}} stats - 蔵書ファイルに書かれていた冊数とメモの数
 * @property {string} version - 形式の版
 */

/**
 * まだ何も持たないユーザーデータを作る。
 * @param {Date} createdAt - 作った日時
 * @returns {UserData} 設定は空。使う前に normalizeSettings で補うこと
 */
function createDefaultUserData(createdAt) {
    return {
        exportDate: createdAt.toISOString(),
        bookshelves: [],
        notes: {},
        settings: {},
        bookOrder: {},
        seriesOverrides: {},
        stats: { totalBooks: 0, notesCount: 0 },
        version: USER_DATA_VERSION
    };
}

/**
 * 読み込んだ蔵書ファイルからユーザーデータを作る。
 * @param {import('./library-file.js').ParsedLibraryFile} libraryFile
 * @param {Date} createdAt - ファイルに書き出した日時がないときに使う、作った日時
 * @returns {UserData} 設定はファイルに書かれたまま（なければ空）。使う前に normalizeSettings で補うこと。
 *     シリーズ設定が正しい形かはまだ確かめていない
 * @throws {InvalidUserDataError} 本棚か、自動の振り分けの決まりと覚えが、正しい形でないとき。決まりや覚えが、本棚と食い違っているとき
 */
function createUserDataFromLibraryFile(libraryFile, createdAt) {
    const userData = {
        exportDate: libraryFile.exportDate || createdAt.toISOString(),
        bookshelves: readBookshelves(libraryFile.bookshelves),
        notes: libraryFile.notes,
        settings: libraryFile.settings ?? {},
        bookOrder: libraryFile.bookOrder,
        seriesOverrides: libraryFile.seriesOverrides,
        stats: libraryFile.stats || { totalBooks: 0, notesCount: 0 },
        version: libraryFile.version || USER_DATA_VERSION
    };
    if (libraryFile.hasBookshelfAutoAssign) {
        userData.bookshelfAutoAssign = readStoredAutoAssign(libraryFile.bookshelfAutoAssign);
        assertAutoAssignMatchesBookshelves(userData);
    }
    if (libraryFile.readingCorrections !== undefined) {
        userData.readingCorrections = readReadingCorrections(libraryFile.readingCorrections);
    }
    return userData;
}

/**
 * 保存データや蔵書ファイルから読んだ、読書の履歴の直しを、形を確かめて返す。
 * @param {*} stored
 * @returns {Object<string, import('./reading-corrections.js').ReadingCorrection>}
 * @throws {InvalidUserDataError} 形が違うとき。読み込みの失敗として、ほかの項目の形の誤りと同じに扱えるようにする
 */
function readReadingCorrections(stored) {
    try {
        return readStoredReadingCorrections(stored);
    } catch (error) {
        if (!(error instanceof InvalidReadingCorrectionError)) {
            throw error;
        }
        throw new InvalidUserDataError(`ユーザーデータの readingCorrections が正しい形ではありません: ${error.message}`, { cause: error });
    }
}

/**
 * 保存されていたユーザーデータの項目を読む。
 * @param {Object} stored - 保存されていたユーザーデータ
 * @param {string} key - 項目名
 * @param {(value: *) => boolean} isValid - 値が正しい形かを返す関数
 * @param {*} valueWhenAbsent - 項目がないときの値。古い版が保存したデータには、ない項目がある
 * @returns {*}
 * @throws {InvalidUserDataError} 項目はあるが、正しい形でないとき
 */
function readStoredField(stored, key, isValid, valueWhenAbsent) {
    if (!Object.hasOwn(stored, key)) {
        return valueWhenAbsent;
    }
    if (!isValid(stored[key])) {
        throw new InvalidUserDataError(`ユーザーデータの ${key} が正しい形ではありません: ${JSON.stringify(stored[key])}`);
    }
    return stored[key];
}

/**
 * 保存データや蔵書ファイルから読んだ本棚を、アプリの中で使う形にする。
 * @param {Object[]} bookshelves - 読んだ本棚
 * @returns {Bookshelf[]} 中の本（books）を持たない本棚は、空の本棚として補う。古い版が書いたデータには、books のない本棚がある
 * @throws {InvalidUserDataError} 本棚がオブジェクトでないとき、books が配列でないとき
 */
function readBookshelves(bookshelves) {
    return bookshelves.map(bookshelf => {
        if (!isPlainObject(bookshelf)) {
            throw new InvalidUserDataError(`ユーザーデータの本棚が正しい形ではありません: ${JSON.stringify(bookshelf)}`);
        }
        return { ...bookshelf, books: readStoredField(bookshelf, 'books', Array.isArray, []) };
    });
}

/**
 * 保存されていたユーザーデータを、アプリの中で使う形にする。
 *
 * 古い版が保存したデータにない項目（本棚、メモ、並び順、シリーズ設定、設定、本棚の中の本）は、空として補う。
 * 自動の振り分けの決まりと覚えは、あれば、形と、指している本棚があることを確かめ、なければ、ないままにする。
 * ほかの項目はそのまま持つ。シリーズ設定の中身が正しいかは確かめない。
 *
 * @param {Object} stored - 保存されていたユーザーデータ
 * @returns {UserData} 設定は保存されていたまま。使う前に normalizeSettings で補うこと
 * @throws {InvalidUserDataError} 項目が正しい形でないとき
 */
function readStoredUserData(stored) {
    const userData = {
        ...stored,
        bookshelves: readBookshelves(readStoredField(stored, 'bookshelves', Array.isArray, [])),
        notes: readStoredField(stored, 'notes', isPlainObject, {}),
        bookOrder: readStoredField(stored, 'bookOrder', isPlainObject, {}),
        seriesOverrides: readStoredField(stored, 'seriesOverrides', () => true, {}),
        settings: readStoredField(stored, 'settings', isPlainObject, {})
    };
    if (Object.hasOwn(stored, 'bookshelfAutoAssign')) {
        userData.bookshelfAutoAssign = readStoredAutoAssign(stored.bookshelfAutoAssign);
        assertAutoAssignMatchesBookshelves(userData);
    }
    if (Object.hasOwn(stored, 'readingCorrections')) {
        userData.readingCorrections = readReadingCorrections(stored.readingCorrections);
    }
    return userData;
}

/**
 * 読書の履歴の、手での直しを返す。
 * @param {UserData} userData
 * @returns {Object<string, import('./reading-corrections.js').ReadingCorrection>} 履歴の ID をキーにした直し。1 度も直していなければ、空
 */
function getReadingCorrections(userData) {
    return userData.readingCorrections ?? {};
}

/**
 * 読書の履歴 1 件への直しを、足すか、置き換える。
 * @param {UserData} userData
 * @param {string} entryId - 直す履歴の ID
 * @param {import('./reading-corrections.js').ReadingCorrection} correction - reviseReadingCorrection で作った直し
 * @returns {UserData}
 * @throws {import('./errors.js').InvalidReadingCorrectionError} 履歴の ID か、直しが、決められた形でないとき
 */
function setReadingCorrection(userData, entryId, correction) {
    assertValidReadingCorrection(entryId, correction);
    return { ...userData, readingCorrections: { ...getReadingCorrections(userData), [entryId]: correction } };
}

/**
 * 読書の履歴 1 件への直しを消す。その履歴は、決まりで組み立てた結果に戻る。直しがなければ、何も変えない。
 * @param {UserData} userData
 * @param {string} entryId
 * @returns {UserData}
 */
function removeReadingCorrection(userData, entryId) {
    const { [entryId]: removed, ...rest } = getReadingCorrections(userData);
    return removed === undefined ? userData : { ...userData, readingCorrections: rest };
}

/**
 * 本のメモを書き換える。
 * @param {UserData} userData
 * @param {string} bookId
 * @param {string} memo - 新しいメモ。空文字ならメモなし
 * @returns {UserData}
 */
function setMemo(userData, bookId, memo) {
    return { ...userData, notes: { ...userData.notes, [bookId]: { memo } } };
}

/**
 * 本棚を探す。
 * @param {UserData} userData
 * @param {string} bookshelfId
 * @returns {Bookshelf}
 * @throws {BookshelfNotFoundError} その ID の本棚がないとき
 */
function getBookshelf(userData, bookshelfId) {
    const bookshelf = userData.bookshelves.find(candidate => candidate.id === bookshelfId);
    if (bookshelf === undefined) {
        throw new BookshelfNotFoundError(`本棚が見つかりません: ${bookshelfId}`);
    }
    return bookshelf;
}

/**
 * 本棚を最後に足す。
 * @param {UserData} userData
 * @param {Bookshelf} bookshelf
 * @returns {UserData}
 */
function addBookshelf(userData, bookshelf) {
    return { ...userData, bookshelves: [...userData.bookshelves, bookshelf] };
}

/**
 * 本棚の項目を書き換える。
 * @param {UserData} userData
 * @param {string} bookshelfId
 * @param {Partial<Bookshelf>} changes - 書き換える項目と値
 * @returns {UserData}
 * @throws {BookshelfNotFoundError} その ID の本棚がないとき
 */
function updateBookshelf(userData, bookshelfId, changes) {
    getBookshelf(userData, bookshelfId);
    return {
        ...userData,
        bookshelves: userData.bookshelves.map(bookshelf => (
            bookshelf.id === bookshelfId ? { ...bookshelf, ...changes } : bookshelf
        ))
    };
}

/**
 * 本棚を消す。本棚に入っていた本は消さない。その本棚を行き先にする振り分けの決まりと、その本棚への覚えも消す。
 * @param {UserData} userData
 * @param {string} bookshelfId
 * @returns {UserData}
 * @throws {BookshelfNotFoundError} その ID の本棚がないとき
 */
function removeBookshelf(userData, bookshelfId) {
    getBookshelf(userData, bookshelfId);
    const remaining = { ...userData, bookshelves: userData.bookshelves.filter(bookshelf => bookshelf.id !== bookshelfId) };
    return forgetBookshelf(remaining, bookshelfId);
}

/**
 * 本棚を、別の本棚が今ある位置へ動かす。
 * @param {UserData} userData
 * @param {string} bookshelfId - 動かす本棚
 * @param {string} targetBookshelfId - 動かす先の位置にある本棚
 * @returns {UserData}
 * @throws {BookshelfNotFoundError} どちらかの本棚がないとき
 */
function moveBookshelf(userData, bookshelfId, targetBookshelfId) {
    const bookshelf = getBookshelf(userData, bookshelfId);
    getBookshelf(userData, targetBookshelfId);
    const targetIndex = userData.bookshelves.findIndex(candidate => candidate.id === targetBookshelfId);
    const others = userData.bookshelves.filter(candidate => candidate.id !== bookshelfId);
    return { ...userData, bookshelves: [...others.slice(0, targetIndex), bookshelf, ...others.slice(targetIndex)] };
}

/**
 * 本棚に本を足す。すでに入っている本は足さない。
 * @param {UserData} userData
 * @param {string} bookshelfId
 * @param {string[]} bookIds - 足す本
 * @returns {UserData}
 * @throws {BookshelfNotFoundError} その ID の本棚がないとき
 */
function addBooksToBookshelf(userData, bookshelfId, bookIds) {
    const { books } = getBookshelf(userData, bookshelfId);
    const newBookIds = [...new Set(bookIds)].filter(bookId => !books.includes(bookId));
    return updateBookshelf(userData, bookshelfId, { books: [...books, ...newBookIds] });
}

/**
 * 本棚から本を外す。本そのものは消さない。
 * @param {UserData} userData
 * @param {string} bookshelfId
 * @param {string[]} bookIds - 外す本
 * @returns {UserData}
 * @throws {BookshelfNotFoundError} その ID の本棚がないとき
 */
function removeBooksFromBookshelf(userData, bookshelfId, bookIds) {
    const { books } = getBookshelf(userData, bookshelfId);
    return updateBookshelf(userData, bookshelfId, { books: books.filter(bookId => !bookIds.includes(bookId)) });
}

/**
 * 並び順の中で、本を別の本の直前へ動かす。
 * @param {string[]} order - 今の並び順
 * @param {string} bookId - 動かす本。並び順になくてもよい
 * @param {string} targetBookId - この本の直前へ動かす。並び順になければ、最後へ動かす
 * @returns {string[]} 新しい並び順
 */
function moveBookInOrder(order, bookId, targetBookId) {
    const others = order.filter(candidate => candidate !== bookId);
    const targetIndex = others.indexOf(targetBookId);
    if (targetIndex === -1) {
        return [...others, bookId];
    }
    return [...others.slice(0, targetIndex), bookId, ...others.slice(targetIndex)];
}

/**
 * 本棚の、手で並べた順を書き換える。
 * @param {UserData} userData
 * @param {string} bookshelfId - 本棚の ID。全ての本の並び順なら 'all'、どの本棚にも入っていない本の並び順なら 'unshelved'
 * @param {string[]} order - 新しい並び順
 * @returns {UserData}
 */
function setBookOrder(userData, bookshelfId, order) {
    return { ...userData, bookOrder: { ...userData.bookOrder, [bookshelfId]: order } };
}

/**
 * オブジェクトの値をすべて変換した、新しいオブジェクトを作る。
 * @param {Object} object
 * @param {(value: *) => *} convert
 * @returns {Object}
 */
function mapValues(object, convert) {
    return Object.fromEntries(Object.entries(object).map(([key, value]) => [key, convert(value)]));
}

/**
 * 本の ID の並びを使っている項目（本棚の中身、並び順、隠す本）すべてに、同じ変換をかける。
 * @param {UserData} userData
 * @param {(bookIds: string[]) => string[]} convert
 * @returns {UserData}
 */
function convertBookIdLists(userData, convert) {
    const converted = {
        ...userData,
        bookshelves: userData.bookshelves.map(bookshelf => ({ ...bookshelf, books: convert(bookshelf.books) })),
        bookOrder: mapValues(userData.bookOrder, convert)
    };
    if (Object.hasOwn(userData, 'hiddenBooks')) {
        converted.hiddenBooks = convert(userData.hiddenBooks);
    }
    return converted;
}

/**
 * 蔵書から消した本を、ユーザーデータからも消す。
 * メモ、シリーズ設定、本棚の中身、並び順、隠す本、自動の振り分けの覚えから、その本を取り除く。
 * @param {UserData} userData
 * @param {string} bookId - 消した本
 * @returns {UserData}
 */
function removeBookReferences(userData, bookId) {
    const { [bookId]: removedNote, ...notes } = userData.notes;
    const { [bookId]: removedOverride, ...seriesOverrides } = userData.seriesOverrides;
    return forgetBook({
        ...convertBookIdLists(userData, bookIds => bookIds.filter(candidate => candidate !== bookId)),
        notes,
        seriesOverrides
    }, bookId);
}

/**
 * オブジェクトのキーを付け替える。
 * @param {Object} object
 * @param {string} oldKey - なければ何もしない
 * @param {string} newKey
 * @returns {Object}
 */
function renameKey(object, oldKey, newKey) {
    if (!Object.hasOwn(object, oldKey)) {
        return object;
    }
    const { [oldKey]: value, ...rest } = object;
    return { ...rest, [newKey]: value };
}

/**
 * 本の ID を変えたときに、ユーザーデータを新しい ID に付け替える。
 * メモ、シリーズ設定、本棚の中身、並び順、隠す本、自動の振り分けの覚えが、新しい ID を指すようにする。
 * @param {UserData} userData
 * @param {string} oldBookId
 * @param {string} newBookId
 * @returns {UserData}
 */
function renameBookReferences(userData, oldBookId, newBookId) {
    const rename = bookIds => bookIds.map(candidate => (candidate === oldBookId ? newBookId : candidate));
    return renameBookInAutoAssign({
        ...convertBookIdLists(userData, rename),
        notes: renameKey(userData.notes, oldBookId, newBookId),
        seriesOverrides: renameKey(userData.seriesOverrides, oldBookId, newBookId)
    }, oldBookId, newBookId);
}

/**
 * 蔵書を空にしたときに、本に付いていたデータをすべて消す。本棚がなくなるので、振り分けの決まりも消す。読書の履歴への直しも消す。表示の設定は残す。
 * @param {UserData} userData
 * @returns {UserData}
 */
function clearBookData(userData) {
    const cleared = {
        ...userData,
        bookshelves: [],
        notes: {},
        bookOrder: {},
        seriesOverrides: {},
        stats: { totalBooks: 0, notesCount: 0 }
    };
    if (Object.hasOwn(userData, 'hiddenBooks')) {
        cleared.hiddenBooks = [];
    }
    if (Object.hasOwn(userData, 'readingCorrections')) {
        cleared.readingCorrections = {};
    }
    return clearAutoAssign(cleared);
}

export {
    createDefaultUserData,
    createUserDataFromLibraryFile,
    readStoredUserData,
    setMemo,
    getBookshelf,
    addBookshelf,
    updateBookshelf,
    removeBookshelf,
    moveBookshelf,
    addBooksToBookshelf,
    removeBooksFromBookshelf,
    moveBookInOrder,
    setBookOrder,
    removeBookReferences,
    renameBookReferences,
    clearBookData,
    getReadingCorrections,
    setReadingCorrection,
    removeReadingCorrection
};
