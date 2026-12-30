/**
 * 一覧に出す本を決める。絞り込み、並び替え、シリーズでのまとめ、ページの切り出し。
 * どの関数も、受け取った配列を書き換えず、新しい配列を返す。
 */
import { ALL_BOOKS_PER_PAGE } from './settings.js';

/** @typedef {import('./book.js').BookRecord} BookRecord */
/** @typedef {import('./series.js').SeriesInfo} SeriesInfo */

/**
 * 一覧の 1 つ分。本 1 冊か、シリーズ 1 つ。
 * @typedef {{type: 'book', data: BookRecord}|{type: 'series', data: SeriesInfo & {filteredVolumes: Array}}} BookListItem
 * シリーズの filteredVolumes は、そのシリーズの巻のうち、絞り込みに残ったもの
 */

/**
 * 一覧を絞り込む条件。
 * @typedef {Object} BookFilter
 * @property {readonly string[]|null} bookshelfBookIds - 一覧に出せる本の ID（表示する本棚に入っている本など）。本で絞り込まないなら null
 * @property {string} searchQuery - タイトルか著者に含まれる文字。大文字と小文字は区別しない。空文字なら絞り込まない
 */

/**
 * 条件に合う本だけを返す。
 * @param {readonly BookRecord[]} books
 * @param {BookFilter} filter
 * @returns {BookRecord[]} 元の順のまま
 */
function filterBooks(books, { bookshelfBookIds, searchQuery }) {
    const shelfBookIds = bookshelfBookIds === null ? null : new Set(bookshelfBookIds);
    const lowerQuery = searchQuery.toLowerCase();
    return books.filter(book => {
        if (shelfBookIds !== null && !shelfBookIds.has(book.bookId)) {
            return false;
        }
        return `${book.title} ${book.authors}`.toLowerCase().includes(lowerQuery);
    });
}

/**
 * どの本棚にも入っていない本を返す。
 * @param {readonly BookRecord[]} books - 蔵書の本
 * @param {readonly {books: readonly string[]}[]} bookshelves - すべての本棚。books は、本棚に入っている本の ID
 * @returns {BookRecord[]} 元の順のまま。本棚が 1 つもなければ、すべての本
 */
function selectUnshelvedBooks(books, bookshelves) {
    const shelvedBookIds = new Set(bookshelves.flatMap(bookshelf => bookshelf.books));
    return books.filter(book => !shelvedBookIds.has(book.bookId));
}

function getSortKey(book, sortOrder) {
    if (sortOrder === 'acquiredTime') {
        return parseInt(book.acquiredTime);
    }
    // 著者のない本は、著者が空の本と同じ位置に並べる
    return (book[sortOrder] ?? '').toLowerCase();
}

/**
 * 本を並び替える。
 * @param {readonly BookRecord[]} books
 * @param {{sortOrder: string, sortDirection: string}} sorting - sortOrder は 'custom' 'acquiredTime' 'title' 'authors'、
 *     sortDirection は 'asc' 'desc'
 * @returns {BookRecord[]} 'custom' のときは元の順のまま。同じ値の本どうしは、元の順を保つ
 */
function sortBooks(books, { sortOrder, sortDirection }) {
    if (sortOrder === 'custom') {
        return [...books];
    }
    const direction = sortDirection === 'asc' ? 1 : -1;
    return [...books].sort((a, b) => {
        const aKey = getSortKey(a, sortOrder);
        const bKey = getSortKey(b, sortOrder);
        if (aKey > bKey) return direction;
        if (aKey < bKey) return -direction;
        return 0;
    });
}

/**
 * 本を、利用者が並べた順にする。
 * @param {readonly BookRecord[]} books
 * @param {readonly string[]} customOrder - 利用者が並べた本の ID。books にない ID が入っていてもよい
 * @returns {BookRecord[]} customOrder にある本をその順に並べ、ない本を元の順のまま後ろに置く
 */
function applyCustomOrder(books, customOrder) {
    const positions = new Map(customOrder.map((bookId, index) => [bookId, index]));
    const getPosition = book => positions.get(book.bookId) ?? Infinity;
    return [...books].sort((a, b) => {
        const aPosition = getPosition(a);
        const bPosition = getPosition(b);
        return aPosition === bPosition ? 0 : aPosition - bPosition;
    });
}

/**
 * 同じシリーズの本を、1 つにまとめる。
 * @param {readonly BookRecord[]} books - 絞り込みと並び替えを終えた本
 * @param {readonly SeriesInfo[]} seriesGroups - 蔵書全体から判定したシリーズ
 * @returns {BookListItem[]} シリーズは、そのシリーズで最初に出てくる本の位置に置く。
 *     books に 1 冊しか残っていないシリーズは、まとめずに本として出す
 */
function groupBooksBySeries(books, seriesGroups) {
    const listedBookIds = new Set(books.map(book => book.bookId));
    const seriesByBookId = new Map(
        seriesGroups.flatMap(series => series.volumes.map(volume => [volume.book.bookId, series]))
    );
    const groupedSeriesIds = new Set();
    const items = [];
    books.forEach(book => {
        const series = seriesByBookId.get(book.bookId);
        if (series === undefined) {
            items.push({ type: 'book', data: book });
            return;
        }
        if (groupedSeriesIds.has(series.seriesId)) {
            return;
        }
        const filteredVolumes = series.volumes.filter(volume => listedBookIds.has(volume.book.bookId));
        if (filteredVolumes.length < 2) {
            items.push({ type: 'book', data: book });
            return;
        }
        groupedSeriesIds.add(series.seriesId);
        items.push({ type: 'series', data: { ...series, filteredVolumes } });
    });
    return items;
}

/**
 * 絞り込みと並び替えを終えた本から、一覧に出すものを作る。
 * @param {readonly BookRecord[]} books
 * @param {Object} options
 * @param {readonly SeriesInfo[]|null} options.seriesGroups - シリーズをまとめるなら、蔵書全体から判定したシリーズ。まとめないなら null
 * @param {readonly string[]|null} options.customOrder - 利用者が並べた順で出すなら、その本の ID。使わないなら null。
 *     シリーズをまとめるときは使わない
 * @returns {BookListItem[]}
 */
function buildBookListItems(books, { seriesGroups, customOrder }) {
    if (seriesGroups !== null) {
        return groupBooksBySeries(books, seriesGroups);
    }
    const orderedBooks = customOrder === null ? books : applyCustomOrder(books, customOrder);
    return orderedBooks.map(book => ({ type: 'book', data: book }));
}

/**
 * 一覧が何ページになるかを返す。
 * @param {number} itemCount - 一覧に出すものの数
 * @param {number|'all'} booksPerPage - 1 ページに出す数。正の整数か、すべてを 1 ページに出す 'all'
 * @returns {number} 1 以上。出すものがなくても 1 ページと数える
 */
function countPages(itemCount, booksPerPage) {
    if (booksPerPage === ALL_BOOKS_PER_PAGE) {
        return 1;
    }
    return Math.max(1, Math.ceil(itemCount / booksPerPage));
}

/**
 * 一覧から、1 ページ分を切り出す。
 * @param {readonly T[]} items - 一覧に出すもの
 * @param {number} page - 何ページ目か。1 から数える
 * @param {number|'all'} booksPerPage - 1 ページに出す数。正の整数か 'all'
 * @returns {T[]} ページが範囲の外なら空
 * @template T
 */
function getPageItems(items, page, booksPerPage) {
    if (booksPerPage === ALL_BOOKS_PER_PAGE) {
        return [...items];
    }
    return items.slice((page - 1) * booksPerPage, page * booksPerPage);
}

/**
 * 本棚の本を、共有ページに載せる順で返す。
 * @param {readonly BookRecord[]} books - 蔵書の本
 * @param {{books: readonly string[]}} bookshelf - 本棚。books は、本棚に足した順の本の ID
 * @param {readonly string[]} customOrder - 利用者がその本棚で並べた本の ID。並べていなければ空の配列
 * @returns {BookRecord[]} customOrder にある本をその順に並べ、ない本を、本棚に足した順のまま後ろに置く。
 *     本棚にあっても蔵書にない本は、載せない
 */
function listBookshelfBooks(books, bookshelf, customOrder) {
    const booksById = new Map(books.map(book => [book.bookId, book]));
    const bookshelfBooks = bookshelf.books.filter(bookId => booksById.has(bookId)).map(bookId => booksById.get(bookId));
    return applyCustomOrder(bookshelfBooks, customOrder);
}

export {
    applyCustomOrder, buildBookListItems, countPages, filterBooks, getPageItems, groupBooksBySeries, listBookshelfBooks,
    selectUnshelvedBooks, sortBooks
};
