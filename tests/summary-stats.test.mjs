// 記録の並びの集計（js/domain/summary-stats.js）のテスト
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_RANKING_LIMIT, summarizeRecords } from '../js/domain/summary-stats.js';

const ALL_TIME = { year: null, rankingLimit: DEFAULT_RANKING_LIMIT };

/**
 * 2026-12-10 の、シリーズにも分類にも入らないものの記録を作る。
 * @param {Partial<import('../js/domain/summary-stats.js').SummaryRecord>} [overrides] - date を渡すと、month は、その日付の月になる
 */
function record(overrides = {}) {
    const date = overrides.date === undefined ? '2026-12-10' : overrides.date;
    return {
        month: date === null ? '2026-12' : date.slice(0, 7), date, itemId: 'item-a', itemTitle: 'もの A', series: null, categoryIds: [],
        repeatUnitId: null, ...overrides
    };
}

const SERIES_X = { id: 'series-x', title: 'シリーズ X' };

describe('summarizeRecords: 概況', () => {
    test('延べの件数、ものの数、シリーズの数、期間の最初の日と最後の日を返す', () => {
        const { overview } = summarizeRecords([
            record({ date: '2026-12-10', itemId: 'x1', series: SERIES_X }),
            record({ date: '2026-12-11', itemId: 'x1', series: SERIES_X }),
            record({ date: '2026-12-12', itemId: 'x2', series: SERIES_X }),
            record({ date: '2026-12-05', itemId: 'single' })
        ], ALL_TIME);

        assert.deepEqual(overview, {
            totalCount: 4, uniqueItems: 3, uniqueSeries: 1, trackingPeriodStart: '2026-12-05', trackingPeriodEnd: '2026-12-12'
        });
    });

    test('記録が 0 件なら、数は 0 で、期間はない', () => {
        const { overview } = summarizeRecords([], ALL_TIME);

        assert.deepEqual(overview, { totalCount: 0, uniqueItems: 0, uniqueSeries: 0, trackingPeriodStart: null, trackingPeriodEnd: null });
    });

    test('日付が決まっていない記録は、延べの件数には入るが、期間の最初の日と最後の日には使わない', () => {
        const { overview } = summarizeRecords([record({ date: null, month: '2026-11' }), record({ date: '2026-12-10' })], ALL_TIME);

        assert.equal(overview.totalCount, 2);
        assert.equal(overview.trackingPeriodStart, '2026-12-10');
        assert.equal(overview.trackingPeriodEnd, '2026-12-10');
    });
});

describe('summarizeRecords: 期間', () => {
    const records = [
        record({ date: '2025-12-31', itemId: 'old' }),
        record({ date: '2026-01-01', itemId: 'new' }),
        record({ date: '2026-12-31', itemId: 'new' })
    ];

    test('年を選ぶと、その年の記録だけを集計する（年の境目）', () => {
        const summary2025 = summarizeRecords(records, { year: 2025, rankingLimit: DEFAULT_RANKING_LIMIT });
        const summary2026 = summarizeRecords(records, { year: 2026, rankingLimit: DEFAULT_RANKING_LIMIT });

        assert.equal(summary2025.overview.totalCount, 1);
        assert.deepEqual(summary2025.trend.monthly, [{ month: '2025-12', count: 1 }]);
        assert.equal(summary2026.overview.totalCount, 2);
        assert.deepEqual(summary2026.trend.monthly, [{ month: '2026-01', count: 1 }, { month: '2026-12', count: 1 }]);
        assert.deepEqual(summary2026.ranking.items.map(item => item.itemId), ['new']);
    });

    test('全期間なら、すべての記録を集計する', () => {
        assert.equal(summarizeRecords(records, ALL_TIME).overview.totalCount, 3);
    });

    test('選べる年は、期間の指定に関わらず、いちばん古い年からいちばん新しい年まで、間の年も抜かさずに並ぶ', () => {
        const spread = [record({ date: '2023-05-01' }), record({ date: '2026-01-01' })];

        assert.deepEqual(summarizeRecords(spread, { year: 2026, rankingLimit: DEFAULT_RANKING_LIMIT }).availableYears, [2023, 2024, 2025, 2026]);
        assert.deepEqual(summarizeRecords([], ALL_TIME).availableYears, []);
    });

    test('記録のない年を選んでも、どの項目も、0 件の形で返る', () => {
        const summary = summarizeRecords(records, { year: 2024, rankingLimit: DEFAULT_RANKING_LIMIT });

        assert.equal(summary.overview.totalCount, 0);
        assert.deepEqual(summary.trend, { heatmapYear: 2024, monthly: [], daily: [] });
        assert.deepEqual(summary.ranking, { items: [] });
        assert.deepEqual(summary.repeatRanking, { items: [] });
        assert.deepEqual(summary.categoryBreakdown, { items: [], uncategorizedCount: 0 });
        assert.deepEqual(summary.availableYears, [2025, 2026]);
    });
});

describe('summarizeRecords: 推移', () => {
    test('月ごとの件数は、YYYY-MM の順で、0 件の月は入らない', () => {
        const { trend } = summarizeRecords([
            record({ date: '2026-12-10' }), record({ date: '2026-10-01' }), record({ date: '2026-12-11' })
        ], ALL_TIME);

        assert.deepEqual(trend.monthly, [{ month: '2026-10', count: 1 }, { month: '2026-12', count: 2 }]);
    });

    test('全期間のヒートマップの年は、記録のあるいちばん新しい年で、日ごとの件数は、その年の中だけになる', () => {
        const { trend } = summarizeRecords([
            record({ date: '2025-12-31' }), record({ date: '2026-01-02', itemId: 'a' }), record({ date: '2026-01-02', itemId: 'b' }),
            record({ date: '2026-01-01' })
        ], ALL_TIME);

        assert.equal(trend.heatmapYear, 2026);
        assert.deepEqual(trend.daily, [{ date: '2026-01-01', count: 1 }, { date: '2026-01-02', count: 2 }]);
    });

    test('記録が 0 件なら、ヒートマップの年はない', () => {
        assert.deepEqual(summarizeRecords([], ALL_TIME).trend, { heatmapYear: null, monthly: [], daily: [] });
    });

    test('日付が決まっていない記録は、月ごとの件数には入り、日ごとの件数には入らない', () => {
        const { trend } = summarizeRecords([record({ date: null, month: '2026-12' }), record({ date: '2026-12-10' })], ALL_TIME);

        assert.deepEqual(trend.monthly, [{ month: '2026-12', count: 2 }]);
        assert.deepEqual(trend.daily, [{ date: '2026-12-10', count: 1 }]);
    });
});

describe('summarizeRecords: ランキング', () => {
    test('シリーズに入るものは、シリーズでまとめ、入らないものは、ものごとに数える', () => {
        const { ranking } = summarizeRecords([
            record({ date: '2026-12-10', itemId: 'x2', series: SERIES_X }),
            record({ date: '2026-12-11', itemId: 'x1', series: SERIES_X }),
            record({ date: '2026-12-12', itemId: 'x1', series: SERIES_X }),
            record({ date: '2026-12-10', itemId: 'single', itemTitle: '単発' })
        ], ALL_TIME);

        assert.deepEqual(ranking.items, [
            { rank: 1, seriesId: 'series-x', itemId: 'x1', title: 'シリーズ X', count: 3 },
            { rank: 2, seriesId: null, itemId: 'single', title: '単発', count: 1 }
        ]);
    });

    test('件数の多い順に並べ、上限の件数で切る。名前の順が前でも、件数が少なければ後ろになる', () => {
        const records = [
            record({ itemId: 'a', itemTitle: 'あ' }),
            record({ date: '2026-12-10', itemId: 'n', itemTitle: 'ん' }), record({ date: '2026-12-11', itemId: 'n', itemTitle: 'ん' })
        ];

        const all = summarizeRecords(records, ALL_TIME);
        const top = summarizeRecords(records, { year: null, rankingLimit: 1 });

        assert.deepEqual(all.ranking.items.map(item => item.itemId), ['n', 'a']);
        assert.deepEqual(top.ranking.items.map(item => item.itemId), ['n']);
    });

    test('同数は名前の順、名前も同じなら代表の ID の順で、記録の並びに関わらず、同じ並びになる', () => {
        const records = [
            record({ itemId: 'id-2', itemTitle: '同じ名前' }),
            record({ itemId: 'id-1', itemTitle: '同じ名前' }),
            record({ itemId: 'id-3', itemTitle: 'あ' })
        ];

        const forward = summarizeRecords(records, ALL_TIME).ranking.items.map(item => item.itemId);
        const backward = summarizeRecords(records.toReversed(), ALL_TIME).ranking.items.map(item => item.itemId);

        assert.deepEqual(forward, ['id-3', 'id-1', 'id-2']);
        assert.deepEqual(backward, forward);
    });

    test('上限の件数までを返す', () => {
        const records = Array.from({ length: 5 }, (_, index) => record({ itemId: `id-${index}`, itemTitle: `もの ${index}` }));

        const { ranking } = summarizeRecords(records, { year: null, rankingLimit: 3 });

        assert.deepEqual(ranking.items.map(item => item.rank), [1, 2, 3]);
    });
});

describe('summarizeRecords: 繰り返しのランキング', () => {
    test('同じ単位の記録が 2 件以上あるまとまりだけを、平均の回数の多い順に返す', () => {
        const { repeatRanking } = summarizeRecords([
            record({ date: '2026-12-01', itemId: 'x1', series: SERIES_X, repeatUnitId: 'x1' }),
            record({ date: '2026-12-02', itemId: 'x1', series: SERIES_X, repeatUnitId: 'x1' }),
            record({ date: '2026-12-03', itemId: 'x2', series: SERIES_X, repeatUnitId: 'x2' }),
            record({ date: '2026-12-01', itemId: 'once', itemTitle: '1 度だけ', repeatUnitId: 'once' }),
            record({ date: '2026-12-01', itemId: 'thrice', itemTitle: '3 度', repeatUnitId: 'thrice' }),
            record({ date: '2026-12-02', itemId: 'thrice', itemTitle: '3 度', repeatUnitId: 'thrice' }),
            record({ date: '2026-12-03', itemId: 'thrice', itemTitle: '3 度', repeatUnitId: 'thrice' })
        ], ALL_TIME);

        assert.deepEqual(repeatRanking.items, [
            { rank: 1, seriesId: null, itemId: 'thrice', title: '3 度', averageCount: 3, totalCount: 3, uniqueUnitCount: 1 },
            { rank: 2, seriesId: 'series-x', itemId: 'x1', title: 'シリーズ X', averageCount: 1.5, totalCount: 3, uniqueUnitCount: 2 }
        ]);
    });

    test('繰り返しを見分けられない記録（単位がない）は、入らない', () => {
        const { repeatRanking } = summarizeRecords([record({ date: '2026-12-01' }), record({ date: '2026-12-02' })], ALL_TIME);

        assert.deepEqual(repeatRanking.items, []);
    });
});

describe('summarizeRecords: 内訳', () => {
    test('分類ごとの件数を、多い順に返す。複数の分類に入る記録は、それぞれで数える', () => {
        const { categoryBreakdown, overview } = summarizeRecords([
            record({ date: '2026-12-01', categoryIds: ['manga', 'favorite'] }),
            record({ date: '2026-12-02', categoryIds: ['manga'] }),
            record({ date: '2026-12-03', categoryIds: [] })
        ], ALL_TIME);

        assert.deepEqual(categoryBreakdown.items, [{ categoryId: 'manga', count: 2 }, { categoryId: 'favorite', count: 1 }]);
        assert.equal(overview.totalCount, 3);
    });

    test('どの分類にも入らない記録の件数を、別に返す', () => {
        const { categoryBreakdown } = summarizeRecords([
            record({ date: '2026-12-01', categoryIds: ['manga'] }), record({ date: '2026-12-02' }), record({ date: '2026-12-03' })
        ], ALL_TIME);

        assert.equal(categoryBreakdown.uncategorizedCount, 2);
    });

    test('同数の分類は、分類の ID の順で、記録の並びに関わらず、同じ並びになる', () => {
        const records = [record({ categoryIds: ['b'] }), record({ categoryIds: ['a'] })];

        assert.deepEqual(summarizeRecords(records, ALL_TIME).categoryBreakdown.items.map(item => item.categoryId), ['a', 'b']);
        assert.deepEqual(summarizeRecords(records.toReversed(), ALL_TIME).categoryBreakdown.items.map(item => item.categoryId), ['a', 'b']);
    });
});

describe('summarizeRecords: 入力の確かめ', () => {
    test('月が YYYY-MM の形でなければ、例外を投げる', () => {
        assert.throws(() => summarizeRecords([record({ date: null, month: '2026' })], ALL_TIME), RangeError);
    });

    test('日付が、月の中の日でなければ、例外を投げる', () => {
        assert.throws(() => summarizeRecords([record({ date: '2026-11-30', month: '2026-12' })], ALL_TIME), RangeError);
        assert.throws(() => summarizeRecords([record({ date: '2026-12-1', month: '2026-12' })], ALL_TIME), RangeError);
    });
});
