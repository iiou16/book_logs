import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
    applyCustomOrder, buildBookListItems, countPages, filterBooks, getPageItems, groupBooksBySeries, selectUnshelvedBooks,
    sortBooks
} from '../js/domain/book-list.js';
import { selectSeriesCoverBook } from '../js/domain/series.js';

function createBook(bookId, fields = {}) {
    return { bookId, title: `本 ${bookId}`, authors: '著者', acquiredTime: 1000, ...fields };
}

function createSeries(seriesId, books) {
    return {
        seriesId, seriesName: `シリーズ ${seriesId}`, authors: '著者', totalVolumes: books.length,
        volumes: books.map((book, index) => ({ book, volumeNumber: index + 1 }))
    };
}

const ids = books => books.map(book => book.bookId);
const NO_FILTER = { bookshelfBookIds: null, searchQuery: '' };
const BOOKS = Object.freeze([
    createBook('A', { title: 'Zebra の本', authors: '山田', acquiredTime: 3000 }),
    createBook('B', { title: 'apple の本', authors: '佐藤', acquiredTime: 1000 }),
    createBook('C', { title: 'Mango の本', authors: '田中', acquiredTime: 2000 })
]);

describe('selectUnshelvedBooks', () => {
    test('どの本棚にも入っていない本だけを、元の順で返す', () => {
        const bookshelves = [{ books: ['B'] }, { books: [] }];

        assert.deepEqual(ids(selectUnshelvedBooks(BOOKS, bookshelves)), ['A', 'C']);
    });

    test('本棚が 1 つもなければ、すべての本を返す', () => {
        assert.deepEqual(ids(selectUnshelvedBooks(BOOKS, [])), ['A', 'B', 'C']);
    });

    test('2 つの本棚に入っている本も、1 つだけに入っている本も返さない', () => {
        const bookshelves = [{ books: ['A', 'B'] }, { books: ['B', 'C'] }];

        assert.deepEqual(selectUnshelvedBooks(BOOKS, bookshelves), []);
    });

    test('本棚が蔵書にない本を指していても、蔵書の本だけから選ぶ', () => {
        const bookshelves = [{ books: ['A', '蔵書にない本'] }];

        assert.deepEqual(ids(selectUnshelvedBooks(BOOKS, bookshelves)), ['B', 'C']);
    });
});

describe('filterBooks', () => {
    test('条件がなければ、すべての本を元の順で返す', () => {
        assert.deepEqual(ids(filterBooks(BOOKS, NO_FILTER)), ['A', 'B', 'C']);
    });

    test('タイトルに検索の文字を含む本だけを返す。大文字と小文字は区別しない', () => {
        assert.deepEqual(ids(filterBooks(BOOKS, { ...NO_FILTER, searchQuery: 'APPLE' })), ['B']);
    });

    test('著者に検索の文字を含む本も返す', () => {
        assert.deepEqual(ids(filterBooks(BOOKS, { ...NO_FILTER, searchQuery: '田' })), ['A', 'C']);
    });

    test('本棚の本だけを返す。順は蔵書の順のまま', () => {
        assert.deepEqual(ids(filterBooks(BOOKS, { ...NO_FILTER, bookshelfBookIds: ['C', 'A', 'なくなった本'] })), ['A', 'C']);
    });

    test('空の本棚なら、何も返さない', () => {
        assert.deepEqual(filterBooks(BOOKS, { ...NO_FILTER, bookshelfBookIds: [] }), []);
    });

    test('条件を重ねると、すべてに合う本だけを返す', () => {
        const filter = { bookshelfBookIds: ['A', 'B'], searchQuery: '田' };

        assert.deepEqual(ids(filterBooks(BOOKS, filter)), ['A']);
    });
});

describe('sortBooks', () => {
    test("'custom' のときは、元の順のまま返す", () => {
        assert.deepEqual(ids(sortBooks(BOOKS, { sortOrder: 'custom', sortDirection: 'asc' })), ['A', 'B', 'C']);
    });

    test('タイトルの昇順と降順に並べる。大文字と小文字は区別しない', () => {
        assert.deepEqual(ids(sortBooks(BOOKS, { sortOrder: 'title', sortDirection: 'asc' })), ['B', 'C', 'A']);
        assert.deepEqual(ids(sortBooks(BOOKS, { sortOrder: 'title', sortDirection: 'desc' })), ['A', 'C', 'B']);
    });

    test('著者の昇順に並べる', () => {
        const books = [createBook('A', { authors: 'c' }), createBook('B', { authors: 'A' }), createBook('C', { authors: 'b' })];

        assert.deepEqual(ids(sortBooks(books, { sortOrder: 'authors', sortDirection: 'asc' })), ['B', 'C', 'A']);
    });

    test('購入日の昇順と降順に並べる。数字の文字列も数として比べる', () => {
        const books = [createBook('A', { acquiredTime: '900' }), createBook('B', { acquiredTime: 1000 }), createBook('C', { acquiredTime: 50 })];

        assert.deepEqual(ids(sortBooks(books, { sortOrder: 'acquiredTime', sortDirection: 'asc' })), ['C', 'A', 'B']);
        assert.deepEqual(ids(sortBooks(books, { sortOrder: 'acquiredTime', sortDirection: 'desc' })), ['B', 'A', 'C']);
    });

    test('同じ値の本どうしは、昇順でも降順でも元の順を保つ', () => {
        const books = [createBook('A', { authors: '同じ' }), createBook('B', { authors: '同じ' }), createBook('C', { authors: 'あ' })];

        assert.deepEqual(ids(sortBooks(books, { sortOrder: 'authors', sortDirection: 'asc' })), ['C', 'A', 'B']);
        assert.deepEqual(ids(sortBooks(books, { sortOrder: 'authors', sortDirection: 'desc' })), ['A', 'B', 'C']);
    });

    test('著者のない本は、著者が空の本と同じ位置に並べる', () => {
        const books = [createBook('A', { authors: 'あ' }), createBook('B', { authors: undefined })];

        assert.deepEqual(ids(sortBooks(books, { sortOrder: 'authors', sortDirection: 'asc' })), ['B', 'A']);
    });

    test('受け取った配列を書き換えない', () => {
        sortBooks(BOOKS, { sortOrder: 'title', sortDirection: 'asc' });

        assert.deepEqual(ids(BOOKS), ['A', 'B', 'C']);
    });
});

describe('applyCustomOrder', () => {
    test('並べた順にある本をその順に並べ、ない本を元の順のまま後ろに置く', () => {
        const books = [createBook('A'), createBook('B'), createBook('C'), createBook('D')];

        assert.deepEqual(ids(applyCustomOrder(books, ['D', 'なくなった本', 'B'])), ['D', 'B', 'A', 'C']);
    });

    test('並べた順が空なら、元の順のまま返す', () => {
        assert.deepEqual(ids(applyCustomOrder(BOOKS, [])), ['A', 'B', 'C']);
    });
});

describe('groupBooksBySeries', () => {
    const [v1, v2, v3, single, other] = ['V1', 'V2', 'V3', 'S', 'O'].map(bookId => createBook(bookId));
    const series = createSeries('series1', [v1, v2, v3]);

    test('同じシリーズの本を 1 つにまとめ、最初に出てくる本の位置に置く', () => {
        const items = groupBooksBySeries([single, v2, other, v1, v3], [series]);

        assert.deepEqual(items.map(item => [item.type, item.data.bookId ?? item.data.seriesId]),
            [['book', 'S'], ['series', 'series1'], ['book', 'O']]);
    });

    test('シリーズには、絞り込みに残った巻を、巻の順で持たせる', () => {
        const [, item] = groupBooksBySeries([single, v3, v1], [series]);

        assert.deepEqual(item.data.filteredVolumes.map(volume => volume.book.bookId), ['V1', 'V3']);
        assert.equal(item.data.totalVolumes, 3);
    });

    test('絞り込みで巻が減っても、シリーズの表紙の本は全巻から選べる', () => {
        const [, item] = groupBooksBySeries([single, v3, v2], [series]);

        assert.equal(selectSeriesCoverBook(item.data, 'first').bookId, 'V1');
    });

    test('絞り込みに 1 冊しか残っていないシリーズは、まとめずに本として出す', () => {
        assert.deepEqual(groupBooksBySeries([v2, single], [series]),
            [{ type: 'book', data: v2 }, { type: 'book', data: single }]);
    });

    test('シリーズがなければ、すべて本として出す', () => {
        assert.deepEqual(groupBooksBySeries([v1, v2], []), [{ type: 'book', data: v1 }, { type: 'book', data: v2 }]);
    });

    test('シリーズが 2 つあれば、それぞれをまとめる', () => {
        const otherSeries = createSeries('series2', [single, other]);

        const items = groupBooksBySeries([single, v1, other, v2], [series, otherSeries]);

        assert.deepEqual(items.map(item => item.data.seriesId), ['series2', 'series1']);
    });
});

describe('buildBookListItems', () => {
    const [v1, v2, single] = ['V1', 'V2', 'S'].map(bookId => createBook(bookId));
    const series = createSeries('series1', [v1, v2]);

    test('シリーズをまとめず、並べた順も使わないなら、本をそのままの順で出す', () => {
        const items = buildBookListItems([v1, single, v2], { seriesGroups: null, customOrder: null });

        assert.deepEqual(items, [v1, single, v2].map(book => ({ type: 'book', data: book })));
    });

    test('シリーズをまとめないなら、利用者が並べた順にする', () => {
        const items = buildBookListItems([v1, single, v2], { seriesGroups: null, customOrder: ['V2', 'S'] });

        assert.deepEqual(items.map(item => item.data.bookId), ['V2', 'S', 'V1']);
    });

    test('シリーズをまとめるなら、利用者が並べた順は使わない', () => {
        const items = buildBookListItems([v1, single, v2], { seriesGroups: [series], customOrder: ['S', 'V2'] });

        assert.deepEqual(items.map(item => item.type), ['series', 'book']);
    });
});

describe('countPages と getPageItems', () => {
    const items = [1, 2, 3, 4, 5];

    for (const [itemCount, booksPerPage, expected] of [
        [5, 2, 3], [4, 2, 2], [5, 5, 1], [5, 10, 1], [0, 2, 1], [5, 'all', 1], [0, 'all', 1]
    ]) {
        test(`${itemCount} 件を ${booksPerPage} 件ずつ出すと ${expected} ページになる`, () => {
            assert.equal(countPages(itemCount, booksPerPage), expected);
        });
    }

    test('ページの境目で切り出す。最後のページは残りだけを返す', () => {
        assert.deepEqual(getPageItems(items, 1, 2), [1, 2]);
        assert.deepEqual(getPageItems(items, 2, 2), [3, 4]);
        assert.deepEqual(getPageItems(items, 3, 2), [5]);
    });

    test('範囲の外のページは空を返す', () => {
        assert.deepEqual(getPageItems(items, 4, 2), []);
    });

    test("'all' のときと、1 ページに収まるときは、すべてを返す", () => {
        assert.deepEqual(getPageItems(items, 1, 'all'), items);
        assert.deepEqual(getPageItems(items, 1, 5), items);
    });
});
