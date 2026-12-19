import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { SeriesManager } from '../js/domain/series.js';
import { MAX_SEARCH_RESULTS, SeriesEditorSelection } from '../js/ui/series-editor-selection.js';

const BOOKS = [
    { bookId: 'A1', title: '冒険譚 1', authors: '著者A' },
    { bookId: 'A2', title: '冒険譚 2', authors: '著者A' },
    { bookId: 'B1', title: '単発の本', authors: '著者B' },
    { bookId: 'C1', title: '春の章', authors: '著者C' },
    { bookId: 'C2', title: '夏の章', authors: '著者C' }
];
const SERIES_OVERRIDES = {
    C1: { seriesName: '四季物語', volumeNumber: 1 },
    C2: { seriesName: '四季物語', volumeNumber: 2 },
    B1: { excluded: true }
};

/**
 * 蔵書のシリーズを判定し終えた状態で、選択の状態を作る。
 * @param {string[]} memberBookIds - はじめからチェックを入れる本
 */
function createSelection(memberBookIds = []) {
    const seriesManager = new SeriesManager();
    seriesManager.detectAndGroupSeries(BOOKS, SERIES_OVERRIDES);
    return new SeriesEditorSelection(memberBookIds, { seriesManager, seriesOverrides: SERIES_OVERRIDES });
}

describe('SeriesEditorSelection のチェック', () => {
    test('編集中のシリーズの巻は、はじめからチェックが入り、ほかの本は入っていない', () => {
        const selection = createSelection(['A1', 'A2']);

        assert.deepEqual(BOOKS.map(book => selection.isSelected(book.bookId)), [true, true, false, false, false]);
    });

    test('チェックを外した編集中の巻だけを、外す本として返す', () => {
        const selection = createSelection(['A1', 'A2']);

        selection.setSelected('A2', false);
        selection.setSelected('B1', true);
        selection.setSelected('B1', false);

        assert.deepEqual(selection.getRemovedBookIds(), ['A2']);
    });

    test('チェックをすべて外すと、チェックの入った本はないと答える', () => {
        const selection = createSelection(['A1']);
        assert.equal(selection.hasSelectedBook(), true);

        selection.setSelected('A1', false);

        assert.equal(selection.hasSelectedBook(), false);
    });
});

describe('SeriesEditorSelection の巻数欄', () => {
    test('タイトルから読み取った巻数を入れる', () => {
        assert.equal(createSelection().getVolumeInputValue(BOOKS[1]), '2');
    });

    test('手動で設定した巻数を、タイトルから読み取った巻数より優先する', () => {
        assert.equal(createSelection().getVolumeInputValue(BOOKS[4]), '2');
    });

    test('利用者が入れた値を、ほかのどれよりも優先する', () => {
        const selection = createSelection();

        selection.setVolumeInput('A2', '9');

        assert.equal(selection.getVolumeInputValue(BOOKS[1]), '9');
    });

    test('巻数を読み取れず、手動の設定もシリーズにしない設定の本は、空にする', () => {
        assert.equal(createSelection().getVolumeInputValue(BOOKS[2]), '');
    });
});

describe('SeriesEditorSelection の一覧', () => {
    test('検索語が空なら、編集中の巻とチェックした本だけを、巻数の順に出す', () => {
        const selection = createSelection(['A2', 'A1']);

        const { books, isTruncated } = selection.findListedBooks(BOOKS, '');

        assert.deepEqual(books.map(book => book.bookId), ['A1', 'A2']);
        assert.equal(isTruncated, false);
    });

    test('検索に当てはまる本を、チェックした本の後ろに出し、チェックした本は重ねて出さない', () => {
        const selection = createSelection(['C1']);

        const { books } = selection.findListedBooks(BOOKS, '著者C');

        assert.deepEqual(books.map(book => book.bookId), ['C1', 'C2']);
    });

    test('チェックを外した編集中の巻も、一覧に残す', () => {
        const selection = createSelection(['A1']);

        selection.setSelected('A1', false);

        assert.deepEqual(selection.findListedBooks(BOOKS, '').books.map(book => book.bookId), ['A1']);
    });

    test('巻数のない本は、巻数のある本の後ろに並べる', () => {
        const selection = createSelection(['B1', 'A2', 'A1']);

        assert.deepEqual(selection.findListedBooks(BOOKS, '').books.map(book => book.bookId), ['A1', 'A2', 'B1']);
    });

    test('検索に当てはまる本が上限を超えたら、上限で切って、切ったことを伝える', () => {
        const manyBooks = Array.from({ length: MAX_SEARCH_RESULTS + 1 }, (_, index) =>
            ({ bookId: `M${index}`, title: `たくさんの本 その${index}`, authors: '著者M' }));

        const { books, isTruncated } = createSelection().findListedBooks(manyBooks, 'たくさん');

        assert.equal(books.length, MAX_SEARCH_RESULTS);
        assert.equal(isTruncated, true);
    });
});

describe('SeriesEditorSelection の今のシリーズの説明', () => {
    for (const [label, bookIndex, expected] of [
        ['自動判定でシリーズに入っている本', 0, '今: 冒険譚'],
        ['手動でシリーズに入れた本', 3, '今: 四季物語'],
        ['シリーズにしない設定の本', 2, '今: シリーズにしない']
    ]) {
        test(`${label}は「${expected}」と出す`, () => {
            assert.equal(createSelection().describeCurrentSeries(BOOKS[bookIndex]), expected);
        });
    }

    test('どのシリーズにも入っていない本は「今: シリーズなし」と出す', () => {
        const loneBook = { bookId: 'Z1', title: '別の単発の本', authors: '著者Z' };

        assert.equal(createSelection().describeCurrentSeries(loneBook), '今: シリーズなし');
    });
});
