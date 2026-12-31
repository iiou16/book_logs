// 読書の履歴を、サマリーの集計に渡す部品（js/domain/reading-summary.js、js/usecases/reading-summary.js）のテスト
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
    countReadingFigures, decideHeatmapYear, findSessionStartDayOrNull, findTrackingStartDayOrNull, listReadRecords, listReadingYears
} from '../js/domain/reading-summary.js';
import { applyReadingCorrections } from '../js/domain/reading-corrections.js';
import { buildReadingRecords, summarizeReading } from '../js/usecases/reading-summary.js';

const TODAY = '2026-12-31';
const ALL_TIME = { year: null, today: TODAY };
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const toJstDay = date => new Date(date.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);

/**
 * 12/10 に読んだ履歴を作る。
 * @param {Partial<import('../js/domain/reading-history.js').ReadingEntry>} [overrides]
 */
function entry(overrides = {}) {
    const asin = overrides.asin ?? 'B0A';
    return {
        entryId: `${asin}:aaaaaaaa:ffffffff`, asin, basis: 'positions', kind: 'read', isManga: true,
        periodStartedAt: '2026-12-09T15:30:00.000Z', periodEndedAt: '2026-12-10T15:30:00.000Z',
        candidateDays: ['2026-12-10'], day: '2026-12-10', daySource: 'auto', fromPosition: 10, toPosition: 200, readingMillis: null, finished: null,
        ...overrides
    };
}

const opened = overrides => entry({ kind: 'opened', fromPosition: null, ...overrides });
const pending = overrides => entry({ day: null, candidateDays: ['2026-12-11', '2026-12-12'], ...overrides });

/** @param {import('../js/domain/reading-history.js').ReadingEntry[]} entries */
const history = (entries, unmatchedCorrections = []) => ({ entries, dismissedEntries: [], unmatchedCorrections });

describe('listReadRecords（1 冊を、ある日に読んだ記録）', () => {
    test('同じ本を 3 日かけて読むと、3 件になる', () => {
        const records = listReadRecords([
            entry({ day: '2026-12-10' }), entry({ day: '2026-12-11', candidateDays: ['2026-12-11'] }),
            entry({ day: '2026-12-12', candidateDays: ['2026-12-12'] })
        ]);

        assert.deepEqual(records.map(record => record.date), ['2026-12-10', '2026-12-11', '2026-12-12']);
        assert.ok(records.every(record => record.asin === 'B0A' && record.month === '2026-12'));
    });

    test('同じ日に、同じ本の履歴が 2 件あっても、1 件にする', () => {
        const records = listReadRecords([entry(), entry({ entryId: 'B0A:ffffffff:11111111' }), entry({ asin: 'B0B' })]);

        assert.deepEqual(records.map(record => record.asin), ['B0A', 'B0B']);
    });

    test('「開いた」だけの履歴は入れない。手で読了を付けたものは入れる', () => {
        const records = listReadRecords([opened({ asin: 'B0A' }), opened({ asin: 'B0B', finished: 'manual' })]);

        assert.deepEqual(records.map(record => record.asin), ['B0B']);
    });

    test('日付が決まっていない履歴は、日付を持たず、候補のいちばん後の日の月に入る', () => {
        const records = listReadRecords([pending({ candidateDays: ['2026-11-30', '2026-12-01'] })]);

        assert.deepEqual(records, [{ asin: 'B0A', month: '2026-12', date: null }]);
    });

    test('日付が決まっていない履歴は、同じ本でも、1 件にまとめない', () => {
        const records = listReadRecords([
            pending({ candidateDays: ['2026-11-10', '2026-11-11'] }),
            pending({ entryId: 'B0A:bbbbbbbb:cccccccc', candidateDays: ['2026-12-11', '2026-12-12'] })
        ]);

        assert.deepEqual(records, [{ asin: 'B0A', month: '2026-11', date: null }, { asin: 'B0A', month: '2026-12', date: null }]);
    });

    test('手で決めた日付は、その日の分になる', () => {
        const records = listReadRecords([pending({ day: '2026-12-11', daySource: 'manual' })]);

        assert.deepEqual(records, [{ asin: 'B0A', month: '2026-12', date: '2026-12-11' }]);
    });
});

describe('countReadingFigures', () => {
    test('読んだ日数は、読んだ履歴のある日と、どの本かが分からない読んだ日を、合わせて数える', () => {
        const entries = [entry(), entry({ asin: 'B0B' }), opened({ asin: 'B0C', day: '2026-12-15', candidateDays: ['2026-12-15'] })];
        // 12/10 は履歴がある。12/15 は「開いた」だけの履歴があるので、読んだ日にも、どの本かが分からない日にも数えない
        const insightReadDays = ['2024-05-01', '2026-12-10', '2026-12-15', '2026-12-20'];

        const figures = countReadingFigures(history(entries), insightReadDays, ALL_TIME);

        assert.equal(figures.readDayCount, 3);
        assert.deepEqual(figures.unknownReadDays, ['2024-05-01', '2026-12-20']);
    });

    test('年を選ぶと、その年の分だけを数える。毎日の取得を始める前の年も、読んだ日数は出る', () => {
        const figures = countReadingFigures(history([entry()]), ['2024-05-01', '2024-05-02', '2026-12-20'], { year: 2024, today: TODAY });

        assert.equal(figures.readDayCount, 2);
        assert.deepEqual(figures.unknownReadDays, ['2024-05-01', '2024-05-02']);
        assert.equal(figures.finishedBookCount, 0);
    });

    test('読み終えた冊数は、読了の付いた本を数える。推定と、手で付けた読了は数え、手で外した読了（読了なし）は数えない', () => {
        const entries = [
            entry({ asin: 'B0A', finished: 'reached-end' }), entry({ asin: 'B0B', finished: 'estimated' }),
            opened({ asin: 'B0C', finished: 'manual' }), entry({ asin: 'B0D', finished: null })
        ];

        const figures = countReadingFigures(history(entries), [], ALL_TIME);

        assert.equal(figures.finishedBookCount, 3);
        assert.deepEqual(figures.estimatedMonths, [{ month: '2026-12', count: 1 }]);
    });

    test('同じ本を 2 度読み終えても、読み終えた冊数は 1 冊', () => {
        const entries = [
            entry({ finished: 'reached-end' }),
            entry({ entryId: 'B0A:bbbbbbbb:cccccccc', day: '2026-12-11', candidateDays: ['2026-12-11'], finished: 'manual' })
        ];

        const figures = countReadingFigures(history(entries), [], ALL_TIME);

        assert.equal(figures.finishedBookCount, 1);
    });

    test('「開いた」だけの履歴の件数を、別に返す', () => {
        const figures = countReadingFigures(history([entry(), opened({ asin: 'B0B' }), opened({ asin: 'B0C' })]), [], ALL_TIME);

        assert.equal(figures.openedOnlyCount, 2);
    });

    test('日付が決まっていない履歴を、候補のいちばん後の日の月ごとに数える', () => {
        const entries = [
            pending({ asin: 'B0A' }), pending({ asin: 'B0B' }), pending({ asin: 'B0C', candidateDays: ['2026-11-29', '2026-11-30'] }),
            entry({ asin: 'B0D' })
        ];

        const figures = countReadingFigures(history(entries), [], ALL_TIME);

        assert.deepEqual(figures.pendingMonths, [{ month: '2026-11', count: 1 }, { month: '2026-12', count: 2 }]);
    });

    test('読書中の冊数は、いまの数で、期間の指定に関わらない', () => {
        const entries = [entry({ asin: 'B0A' }), entry({ asin: 'B0B', finished: 'reached-end' })];

        const figures = countReadingFigures(history(entries), [], { year: 2020, today: TODAY });

        assert.equal(figures.inProgressBookCount, 1);
    });

    test('当てはまらなくなった直しの件数を返す', () => {
        const unmatched = [{ entryId: 'B0Z:1:2', correction: { day: null, finished: true, dismissed: false, updatedAt: '2026-12-01T00:00:00.000Z' } }];

        assert.equal(countReadingFigures(history([], unmatched), [], ALL_TIME).unmatchedCount, 1);
    });

    test('取り消した履歴は、数えない', () => {
        const dismissed = entry({ finished: 'reached-end' });
        const corrections = { [dismissed.entryId]: { day: null, finished: null, dismissed: true, updatedAt: '2026-12-20T00:00:00.000Z' } };
        const corrected = applyReadingCorrections([dismissed, entry({ asin: 'B0B' })], corrections, toJstDay);

        const figures = countReadingFigures(corrected, [], ALL_TIME);

        assert.deepEqual(listReadRecords(corrected.entries).map(record => record.asin), ['B0B']);
        assert.equal(figures.readDayCount, 1);
        assert.equal(figures.finishedBookCount, 0);
    });
});

describe('選べる年と、ヒートマップの年', () => {
    test('選べる年は、記録の年と、読書インサイトの読んだ日の年を合わせ、間の年も抜かさずに並べる', () => {
        assert.deepEqual(listReadingYears([2026], ['2023-05-01', '2026-12-20']), [2023, 2024, 2025, 2026]);
        assert.deepEqual(listReadingYears([], []), []);
    });

    test('ヒートマップの年は、記録から決めた年を使い、記録がなければ、読んだ日のいちばん新しい年にする', () => {
        assert.equal(decideHeatmapYear(2026, ['2027-01-01']), 2026);
        assert.equal(decideHeatmapYear(null, ['2024-05-01', '2025-01-01']), 2025);
        assert.equal(decideHeatmapYear(null, []), null);
    });

    test('数え始めた日は、いちばん古い控えを取得した日付', () => {
        const snapshots = [{ fetchedAt: '2026-12-26T15:30:00.000Z' }, { fetchedAt: '2026-12-25T15:30:00.000Z' }];

        assert.equal(findTrackingStartDayOrNull(snapshots, toJstDay), '2026-12-26');
        assert.equal(findTrackingStartDayOrNull([], toJstDay), null);
    });

    test('取り込んだ読書の記録が、いつからの分かは、いちばん古いセッションの日付。始まりの日時がなければ、終わりの日時で数える（R-過去-11）', () => {
        const sessionImports = [
            { sessions: [{ startedAt: '2019-05-03T12:00:00.000Z', endedAt: '2019-05-03T12:30:00.000Z' }] },
            { sessions: [{ startedAt: null, endedAt: '2017-09-15T16:00:00.000Z' }, { startedAt: null, endedAt: '2018-01-01T00:00:00.000Z' }] }
        ];

        assert.equal(findSessionStartDayOrNull(sessionImports, toJstDay), '2017-09-16');
        assert.equal(findSessionStartDayOrNull([{ sessions: [] }], toJstDay), null);
    });

    test('取り込みがたまって、セッションが何十万件あっても、いちばん古い日付を返す', () => {
        const sessions = Array.from({ length: 200000 }, (_, index) => ({ startedAt: null, endedAt: new Date(Date.UTC(2020, 0, 1) + index * 60000).toISOString() }));

        assert.equal(findSessionStartDayOrNull([{ sessions }, { sessions }], toJstDay), '2020-01-01');
        assert.equal(findSessionStartDayOrNull([], toJstDay), null);
    });
});

describe('summarizeReading（履歴・蔵書・シリーズ・本棚から、集計する）', () => {
    const bookshelves = [
        { id: 'shelf-manga', name: '漫画', books: ['B0A', 'B0B'] },
        { id: 'shelf-favorite', name: 'お気に入り', books: ['B0A'] }
    ];
    const titles = { B0A: '冒険譚 1', B0B: '冒険譚 2', B0C: '単発の本' };
    const library = {
        bookshelves,
        describeBook: asin => ({
            title: titles[asin] ?? `蔵書にない本（${asin}）`,
            series: asin === 'B0A' || asin === 'B0B' ? { id: 'series-adventure', title: '冒険譚' } : null
        })
    };
    const options = { ...ALL_TIME, toLocalDay: toJstDay };

    test('本は「もの」、いまのシリーズ判定のシリーズ、本棚は「分類」になる', () => {
        const records = buildReadingRecords([entry({ asin: 'B0A' }), entry({ asin: 'B0C' }), entry({ asin: 'B0X' })], library);

        assert.deepEqual(records, [
            {
                month: '2026-12', date: '2026-12-10', itemId: 'B0A', itemTitle: '冒険譚 1', series: { id: 'series-adventure', title: '冒険譚' },
                categoryIds: ['shelf-manga', 'shelf-favorite'], repeatUnitId: null
            },
            { month: '2026-12', date: '2026-12-10', itemId: 'B0C', itemTitle: '単発の本', series: null, categoryIds: [], repeatUnitId: null },
            { month: '2026-12', date: '2026-12-10', itemId: 'B0X', itemTitle: '蔵書にない本（B0X）', series: null, categoryIds: [], repeatUnitId: null }
        ]);
    });

    test('本棚ごとの内訳と、どの本棚にも入っていない本の数、シリーズでまとめたランキングを返す', () => {
        const entries = [
            entry({ asin: 'B0A' }), entry({ asin: 'B0A', day: '2026-12-11', candidateDays: ['2026-12-11'] }),
            entry({ asin: 'B0B', day: '2026-12-11', candidateDays: ['2026-12-11'] }), entry({ asin: 'B0C' })
        ];

        const { summary } = summarizeReading({ history: history(entries), log: null }, library, options);

        assert.equal(summary.overview.totalCount, 4);
        assert.deepEqual(summary.categoryBreakdown, {
            items: [{ categoryId: 'shelf-manga', count: 3 }, { categoryId: 'shelf-favorite', count: 2 }], uncategorizedCount: 1
        });
        assert.deepEqual(summary.ranking.items.map(({ title, count }) => ({ title, count })), [
            { title: '冒険譚', count: 3 }, { title: '単発の本', count: 1 }
        ]);
        assert.deepEqual(summary.repeatRanking.items, []);
    });

    test('控えがなければ、読んだ日も、数え始めた日もない', () => {
        const reading = summarizeReading({ history: history([]), log: null }, library, options);

        assert.equal(reading.figures.readDayCount, 0);
        assert.deepEqual(reading.availableYears, []);
        assert.equal(reading.heatmapYear, null);
        assert.equal(reading.trackingStartDay, null);
        assert.equal(reading.sessionStartDay, null);
    });

    test('取り込んだ読書の記録があれば、そのいちばん古い日付を、控えを取り始めた日付とは別に返す（R-過去-11）', () => {
        const log = {
            snapshots: [{ fetchedAt: '2026-12-29T15:30:00.000Z' }],
            followups: [],
            sessionImports: [{ sessions: [{ startedAt: '2019-05-03T12:00:00.000Z', endedAt: '2019-05-03T12:30:00.000Z' }] }],
            otherNames: []
        };

        const reading = summarizeReading({ history: history([]), log }, library, options);

        assert.equal(reading.sessionStartDay, '2019-05-03');
        assert.equal(reading.trackingStartDay, '2026-12-30');
    });

    test('本ごとの記録がなくても、読書インサイトの読んだ日から、選べる年とヒートマップの年、読んだ日数が出る', () => {
        const log = {
            snapshots: [{ fetchedAt: '2026-12-25T15:30:00.000Z' }],
            followups: [{ daysRead: { fetchedAt: '2026-12-25T15:30:00.000Z', since: null, days: ['2024-05-01', '2025-03-01'] } }],
            sessionImports: [],
            otherNames: []
        };

        const reading = summarizeReading({ history: history([]), log }, library, options);

        assert.equal(reading.summary.overview.totalCount, 0);
        assert.equal(reading.figures.readDayCount, 2);
        assert.deepEqual(reading.availableYears, [2024, 2025]);
        assert.equal(reading.heatmapYear, 2025);
        assert.equal(reading.trackingStartDay, '2026-12-26');
    });
});
