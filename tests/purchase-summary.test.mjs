// 購入の記録を、サマリーの集計に渡す部品（js/domain/purchase-summary.js、js/usecases/purchase-summary.js）のテスト
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { listPurchases } from '../js/domain/purchase-history.js';
import { countBacklog, listReadBookIds, splitAuthors } from '../js/domain/purchase-summary.js';
import { buildAuthorRecords, buildPurchaseRecords, summarizePurchases } from '../js/usecases/purchase-summary.js';

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const toJstDay = date => new Date(date.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);
const ALL_TIME = { year: null, toLocalDay: toJstDay };

/**
 * 日本時間の正午に買った本を作る。
 * @param {string} bookId
 * @param {string|null} day - 買った日付（YYYY-MM-DD）。購入日を持たない本は null
 * @param {Partial<import('../js/domain/book.js').BookRecord>} [overrides]
 * @returns {import('../js/domain/book.js').BookRecord}
 */
function book(bookId, day, overrides = {}) {
    return {
        bookId, title: `本 ${bookId}`, authors: '著者A', acquiredTime: day === null ? undefined : Date.parse(`${day}T03:00:00.000Z`),
        readStatus: 'UNKNOWN', productImage: null, source: 'kindle_import', addedDate: 0, ...overrides
    };
}

/**
 * @param {string} asin
 * @param {Partial<import('../js/domain/reading-history.js').ReadingEntry>} [overrides]
 * @returns {import('../js/domain/reading-history.js').ReadingEntry} 12/10 に読んだ履歴
 */
function entry(asin, overrides = {}) {
    return {
        entryId: `${asin}:aaaaaaaa:ffffffff`, asin, basis: 'positions', kind: 'read', isManga: true,
        periodStartedAt: '2026-12-09T15:30:00.000Z', periodEndedAt: '2026-12-10T15:30:00.000Z',
        candidateDays: ['2026-12-10'], day: '2026-12-10', daySource: 'auto', fromPosition: 10, toPosition: 200, readingMillis: null, finished: null,
        ...overrides
    };
}

const history = entries => ({ entries, dismissedEntries: [], unmatchedCorrections: [] });
const purchasesOf = books => listPurchases(books, toJstDay).purchases;

const library = {
    bookshelves: [{ id: 'shelf-manga', books: ['B0A', 'B0B'] }, { id: 'shelf-favorite', books: ['B0A'] }],
    describeBook: bookId => ({
        title: `本 ${bookId}`,
        series: bookId === 'B0A' || bookId === 'B0B' ? { id: 'series-adventure', title: '冒険譚' } : null
    })
};

describe('splitAuthors（著者名の並びを、1 人ずつに分ける。R-購入集計-3）', () => {
    test('1 人の著者は、そのまま。名前の中の空白は、区切りにしない', () => {
        assert.deepEqual(splitAuthors('川原 礫'), ['川原 礫']);
    });

    test('読点で並んだ共著を、1 人ずつに分けて、前後の空白を除く', () => {
        assert.deepEqual(splitAuthors('稲垣理一郎, 村田雄介'), ['稲垣理一郎', '村田雄介']);
        assert.deepEqual(splitAuthors('著者A、著者B ,著者C'), ['著者A', '著者B', '著者C']);
    });

    test('同じ名前が重なっていれば、1 人にする', () => {
        assert.deepEqual(splitAuthors('著者A, 著者A'), ['著者A']);
    });

    test('著者名がない本と、著者を決めていない本は、著者なしにする', () => {
        ['', ' , ', '著者未設定', undefined, null].forEach(authors => assert.deepEqual(splitAuthors(authors), []));
    });
});

describe('listReadBookIds と countBacklog（積読。R-購入集計-4）', () => {
    test('「読んだ」履歴のある本と、利用者が読了を付けた本を、読んだ本にする。「開いた」だけの履歴は、読んだ本にしない', () => {
        const readBookIds = listReadBookIds([
            entry('B0A'), entry('B0B', { kind: 'opened', fromPosition: null }), entry('B0C', { kind: 'opened', fromPosition: null, finished: 'manual' })
        ]);

        assert.deepEqual([...readBookIds], ['B0A', 'B0C']);
    });

    test('読書の記録がなく、Kindle の読書の状態が READ でない本を、読んでいない本として数える', () => {
        const purchases = purchasesOf([
            book('B0A', '2026-01-10'), book('B0B', '2026-01-11', { readStatus: 'READ' }),
            book('B0C', '2026-01-12', { readStatus: 'UNREAD' }), book('B0D', '2026-01-13')
        ]);

        const backlog = countBacklog(purchases, new Set(['B0A']));

        assert.deepEqual(backlog, { boughtCount: 4, unreadCount: 2, years: [{ year: 2026, boughtCount: 4, readCount: 2 }] });
    });

    test('読書の記録があって、Kindle の読書の状態も READ の本は、1 冊に数える', () => {
        const backlog = countBacklog(purchasesOf([book('B0A', '2026-01-10', { readStatus: 'READ' })]), new Set(['B0A']));

        assert.deepEqual(backlog.years, [{ year: 2026, boughtCount: 1, readCount: 1 }]);
        assert.equal(backlog.unreadCount, 0);
    });

    test('買った年ごとに、買った冊数と、読んだ冊数を、古い順に返す。買っていない年は、入らない', () => {
        const purchases = purchasesOf([
            book('B0C', '2026-03-01'), book('B0A', '2023-05-01', { readStatus: 'READ' }), book('B0B', '2023-06-01'),
            book('B0D', '2026-04-01', { readStatus: 'READ' }), book('B0E', '2026-05-01', { readStatus: 'READ' })
        ]);

        const backlog = countBacklog(purchases, new Set());

        assert.deepEqual(backlog.years, [{ year: 2023, boughtCount: 2, readCount: 1 }, { year: 2026, boughtCount: 3, readCount: 2 }]);
        assert.equal(backlog.unreadCount, 2);
    });

    test('記録がなければ、どの数も 0 で、年もない', () => {
        assert.deepEqual(countBacklog([], new Set(['B0A'])), { boughtCount: 0, unreadCount: 0, years: [] });
    });
});

describe('buildPurchaseRecords と buildAuthorRecords（集計の入力）', () => {
    test('本は「もの」、いまのシリーズ判定のシリーズ、本棚は「分類」になり、月と日付は、買った日付になる', () => {
        const records = buildPurchaseRecords(purchasesOf([book('B0A', '2026-12-10'), book('B0C', '2025-01-02')]), library);

        assert.deepEqual(records, [
            { month: '2025-01', date: '2025-01-02', repeatUnitId: null, itemId: 'B0C', itemTitle: '本 B0C', series: null, categoryIds: [] },
            {
                month: '2026-12', date: '2026-12-10', repeatUnitId: null, itemId: 'B0A', itemTitle: '本 B0A',
                series: { id: 'series-adventure', title: '冒険譚' }, categoryIds: ['shelf-manga', 'shelf-favorite']
            }
        ]);
    });

    test('著者の記録は、著者が「もの」になる。共著の本は、著者の数だけ記録になり、著者名のない本は、記録にならない', () => {
        const records = buildAuthorRecords(purchasesOf([
            book('B0A', '2026-12-10', { authors: '著者A, 著者B' }), book('B0B', '2026-12-11', { authors: '著者未設定' })
        ]));

        assert.deepEqual(records.map(({ itemId, itemTitle, date, series, categoryIds }) => ({ itemId, itemTitle, date, series, categoryIds })), [
            { itemId: '著者A', itemTitle: '著者A', date: '2026-12-10', series: null, categoryIds: [] },
            { itemId: '著者B', itemTitle: '著者B', date: '2026-12-10', series: null, categoryIds: [] }
        ]);
    });
});

describe('summarizePurchases（購入の集計。R-購入-2、R-購入-4、R-購入集計-1〜5）', () => {
    const books = [
        book('B0A', '2025-11-03', { authors: '著者A, 著者B', readStatus: 'READ' }), book('B0B', '2026-12-10', { authors: '著者A' }),
        book('B0C', '2026-12-10', { authors: '著者C' }), book('B0D', '2026-12-12', { authors: '著者A' }),
        book('B0N', null, { authors: '著者Z' })
    ];

    test('読書の記録が 1 つもなくても、概況、推移、内訳、ランキング、積読が埋まる', () => {
        const purchase = summarizePurchases({ books, history: history([]) }, library, ALL_TIME);

        assert.deepEqual(purchase.summary.overview, {
            totalCount: 4, uniqueItems: 4, uniqueSeries: 1, trackingPeriodStart: '2025-11-03', trackingPeriodEnd: '2026-12-12'
        });
        assert.deepEqual(purchase.summary.trend.monthly, [{ month: '2025-11', count: 1 }, { month: '2026-12', count: 3 }]);
        assert.deepEqual(purchase.summary.trend.daily, [{ date: '2026-12-10', count: 2 }, { date: '2026-12-12', count: 1 }]);
        assert.deepEqual(purchase.summary.categoryBreakdown, {
            items: [{ categoryId: 'shelf-manga', count: 2 }, { categoryId: 'shelf-favorite', count: 1 }], uncategorizedCount: 2
        });
        assert.deepEqual(purchase.summary.ranking.items.map(({ title, count }) => ({ title, count })), [
            { title: '冒険譚', count: 2 }, { title: '本 B0C', count: 1 }, { title: '本 B0D', count: 1 }
        ]);
        assert.deepEqual(purchase.backlog, {
            boughtCount: 4, unreadCount: 3,
            years: [{ year: 2025, boughtCount: 1, readCount: 1 }, { year: 2026, boughtCount: 3, readCount: 0 }]
        });
        assert.deepEqual(purchase.availableYears, [2025, 2026]);
        assert.equal(purchase.heatmapYear, 2026);
    });

    test('購入日を持たない本は、日付のある本として数えず、冊数だけを返す。著者の数にも入れない', () => {
        const purchase = summarizePurchases({ books, history: history([]) }, library, ALL_TIME);

        assert.equal(purchase.undatedBookCount, 1);
        assert.equal(purchase.summary.overview.totalCount, 4);
        assert.equal(purchase.authorCount, 3);
        assert.equal(purchase.authorRanking.some(({ title }) => title === '著者Z'), false);
    });

    test('著者ごとのランキングは、買った冊数の多い順。共著の本は、著者のそれぞれで数え、同数は名前の順', () => {
        const purchase = summarizePurchases({ books, history: history([]) }, library, ALL_TIME);

        assert.deepEqual(purchase.authorRanking.map(({ rank, title, count }) => ({ rank, title, count })), [
            { rank: 1, title: '著者A', count: 3 }, { rank: 2, title: '著者B', count: 1 }, { rank: 3, title: '著者C', count: 1 }
        ]);
    });

    test('年を選ぶと、その年に買った本だけを数える。購入日の分からない本の冊数と、選べる年は、期間に関わらない', () => {
        const purchase = summarizePurchases({ books, history: history([]) }, library, { year: 2025, toLocalDay: toJstDay });

        assert.equal(purchase.summary.overview.totalCount, 1);
        assert.equal(purchase.authorCount, 2);
        assert.deepEqual(purchase.backlog, { boughtCount: 1, unreadCount: 0, years: [{ year: 2025, boughtCount: 1, readCount: 1 }] });
        assert.equal(purchase.undatedBookCount, 1);
        assert.deepEqual(purchase.availableYears, [2025, 2026]);
        assert.equal(purchase.heatmapYear, 2025);
    });

    test('読書の記録のある本は、Kindle の読書の状態に関わらず、積読から外れる。期間の外に読んだ記録でも、外れる', () => {
        const purchase = summarizePurchases({ books, history: history([entry('B0B'), entry('B0C', { kind: 'opened', fromPosition: null })]) }, library, ALL_TIME);

        assert.equal(purchase.backlog.unreadCount, 2);
        assert.deepEqual(purchase.backlog.years, [{ year: 2025, boughtCount: 1, readCount: 1 }, { year: 2026, boughtCount: 3, readCount: 1 }]);
    });

    test('年を選んでも、その年の外に読んだ記録のある本は、積読から外れる', () => {
        const boughtLastYear = [book('B0X', '2025-06-01')];

        // entry の履歴は、2026-12-10 に読んだもの
        const purchase = summarizePurchases(
            { books: boughtLastYear, history: history([entry('B0X')]) }, library, { year: 2025, toLocalDay: toJstDay }
        );

        assert.deepEqual(purchase.backlog, { boughtCount: 1, unreadCount: 0, years: [{ year: 2025, boughtCount: 1, readCount: 1 }] });
    });

    test('著者の数は、ランキングに出す件数を超えても、すべての著者を数える', () => {
        const authorNames = Array.from({ length: 11 }, (_, index) => `著者${String(index).padStart(2, '0')}`);
        const manyAuthors = authorNames.map((authors, index) => book(`B1${String(index).padStart(2, '0')}`, '2026-12-10', { authors }));

        const purchase = summarizePurchases({ books: manyAuthors, history: history([]) }, library, ALL_TIME);

        assert.equal(purchase.authorCount, 11);
        assert.equal(purchase.authorRanking.length, 10);
    });

    test('読書の履歴を読めていなければ、積読だけを数えず、ほかの集計は返す', () => {
        const purchase = summarizePurchases({ books, history: null }, library, ALL_TIME);

        assert.equal(purchase.backlog, null);
        assert.equal(purchase.summary.overview.totalCount, 4);
        assert.equal(purchase.authorCount, 3);
    });

    test('日付の境目は、渡した時間帯で決まる。日本時間の 0 時ちょうどに買った本は、その日と、その年に入る', () => {
        const atBoundary = [
            book('B0A', null, { acquiredTime: Date.parse('2025-12-31T14:59:59.999Z') }),
            book('B0B', null, { acquiredTime: Date.parse('2025-12-31T15:00:00.000Z') })
        ];

        const purchase = summarizePurchases({ books: atBoundary, history: history([]) }, library, { year: 2026, toLocalDay: toJstDay });

        assert.equal(purchase.undatedBookCount, 0);
        assert.deepEqual(purchase.summary.trend.daily, [{ date: '2026-01-01', count: 1 }]);
        assert.deepEqual(purchase.availableYears, [2025, 2026]);
    });

    test('本がなければ、どの項目も、0 件の形で返す', () => {
        const purchase = summarizePurchases({ books: [], history: history([]) }, library, ALL_TIME);

        assert.equal(purchase.summary.overview.totalCount, 0);
        assert.deepEqual(purchase.authorRanking, []);
        assert.deepEqual(purchase.backlog, { boughtCount: 0, unreadCount: 0, years: [] });
        assert.deepEqual(purchase.availableYears, []);
        assert.equal(purchase.heatmapYear, null);
    });
});
