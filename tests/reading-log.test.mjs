import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { InvalidReadingLogFileError } from '../js/domain/errors.js';
import {
    buildReadingLogFileName, createDaysRead, createReadingFollowup, createReadingSnapshot, decideDaysReadSince,
    decideNextPositionFetch, findReadingLogFileKindOrNull, parseReadingFollowup, parseReadingSnapshot, sortByCapture,
    summarizePositionBaseline
} from '../js/domain/reading-log.js';

const FETCHED_AT = new Date('2026-12-30T15:30:02.345Z');
const CAPTURE = { captureId: '3f9a1c2e', fetchedAt: FETCHED_AT, positionsReadAt: new Date('2026-12-30T15:30:41.000Z') };
const SNAPSHOT_NAME = '20261230T153002Z-3f9a1c2e.snapshot.json';
const FOLLOWUP_NAME = '20261230T153002Z-3f9a1c2e.followup.json';

/**
 * 控えを作る。
 * @param {string} day - 取得した日（YYYY-MM-DD）
 * @param {{asin: string, position: number|null}[]} books
 */
function snapshotOn(day, books) {
    const fetchedAt = new Date(`${day}T15:30:00.000Z`);
    return createReadingSnapshot(
        { captureId: '00000000', fetchedAt, positionsReadAt: fetchedAt }, books.map(book => book.asin),
        books.map(book => ({ ...book, isManga: false, endPosition: null }))
    );
}

/**
 * 候補の上から、決まりがやめるまで取得したときの、取得した本の番号を返す。
 * @param {string[]} candidateAsins
 * @param {Object<string, number|null>} currentPositions - 今の位置。null は読めない本
 * @param {{baseline: import('../js/domain/reading-log.js').PositionBaseline, bookLimit: number}} rule
 */
function fetchUntilStopped(candidateAsins, currentPositions, rule) {
    const results = [];
    const fetchedIndexes = [];
    let decision = decideNextPositionFetch(candidateAsins, results, rule);
    while (decision.nextIndex !== null) {
        const asin = candidateAsins[decision.nextIndex];
        fetchedIndexes.push(decision.nextIndex);
        results.push({ asin, position: currentPositions[asin] });
        decision = decideNextPositionFetch(candidateAsins, results, rule);
    }
    return { fetchedIndexes, reachedLimitWhileMoving: decision.reachedLimitWhileMoving };
}

describe('ファイルの名前', () => {
    test('buildReadingLogFileName は、秒に切りそろえた協定世界時の日時と、取得の ID から名前を作る', () => {
        assert.equal(buildReadingLogFileName('snapshot', FETCHED_AT.toISOString(), '3f9a1c2e'), SNAPSHOT_NAME);
        assert.equal(buildReadingLogFileName('followup', FETCHED_AT.toISOString(), '3f9a1c2e'), FOLLOWUP_NAME);
    });

    test('findReadingLogFileKindOrNull は、形に合う名前の種類を返し、合わない名前には null を返す', () => {
        assert.equal(findReadingLogFileKindOrNull(SNAPSHOT_NAME), 'snapshot');
        assert.equal(findReadingLogFileKindOrNull(FOLLOWUP_NAME), 'followup');
        assert.equal(findReadingLogFileKindOrNull('20261230T153002Z-3f9a1c2e.snapshot (conflict).json'), null);
        assert.equal(findReadingLogFileKindOrNull(`.${SNAPSHOT_NAME}.tmp`), null);
    });
});

describe('控えを読む', () => {
    const snapshot = createReadingSnapshot(CAPTURE, ['B0A', 'B0B'], [
        { asin: 'B0A', isManga: true, position: 461, endPosition: null },
        { asin: 'B0B', isManga: false, position: null, endPosition: null }
    ]);

    test('書き出した控えを JSON にして読むと、元に戻る', () => {
        assert.deepEqual(parseReadingSnapshot(JSON.parse(JSON.stringify(snapshot)), SNAPSHOT_NAME), snapshot);
    });

    test('控えの取得を始めた日時は、秒に切りそろえてある', () => {
        assert.equal(snapshot.fetchedAt, '2026-12-30T15:30:02.000Z');
    });

    for (const [description, broken] of [
        ['知らない版の', { ...snapshot, formatVersion: 2 }],
        ['listOrder が配列でない', { ...snapshot, listOrder: null }],
        ['位置が整数でない', { ...snapshot, books: [{ asin: 'B0A', isManga: true, position: '461', endPosition: null }] }],
        ['名前と取得の ID が合わない', { ...snapshot, captureId: 'ffffffff' }]
    ]) {
        test(`${description}控えは、InvalidReadingLogFileError で断る`, () => {
            assert.throws(() => parseReadingSnapshot(broken, SNAPSHOT_NAME), InvalidReadingLogFileError);
        });
    }
});

describe('取得の後の記録を読む', () => {
    test('書き出した記録を JSON にして読むと、元に戻る', () => {
        const followup = createReadingFollowup(CAPTURE, ['B0A'], createDaysRead(['2026-12-29'], null, FETCHED_AT));
        assert.deepEqual(parseReadingFollowup(JSON.parse(JSON.stringify(followup)), FOLLOWUP_NAME), followup);
    });

    test('後の並びも、読んだ日も取得できなかった記録を、読める', () => {
        const followup = createReadingFollowup(CAPTURE, null, null);
        assert.deepEqual(parseReadingFollowup(JSON.parse(JSON.stringify(followup)), FOLLOWUP_NAME), followup);
    });

    test('読んだ日が日付の形でない記録は、InvalidReadingLogFileError で断る', () => {
        const followup = {
            ...createReadingFollowup(CAPTURE, null, null), daysRead: { fetchedAt: FETCHED_AT.toISOString(), since: null, days: ['12/29'] }
        };
        assert.throws(() => parseReadingFollowup(followup, FOLLOWUP_NAME), InvalidReadingLogFileError);
    });
});

describe('sortByCapture', () => {
    test('取得を始めた日時の古い順に並べ、日時が同じなら取得の ID の順にする', () => {
        const captures = [
            { fetchedAt: '2026-12-30T00:00:00.000Z', captureId: 'bbbbbbbb' },
            { fetchedAt: '2026-12-29T00:00:00.000Z', captureId: 'cccccccc' },
            { fetchedAt: '2026-12-30T00:00:00.000Z', captureId: 'aaaaaaaa' }
        ];
        assert.deepEqual(sortByCapture(captures).map(capture => capture.captureId), ['cccccccc', 'aaaaaaaa', 'bbbbbbbb']);
    });
});

describe('位置を取得する本を決める', () => {
    const candidateAsins = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
    const previousPositions = { A: 10, B: 20, C: 30, D: 40, E: 50, F: 60, G: 70 };
    const allBooks = Object.entries(previousPositions).map(([asin, position]) => ({ asin, position }));
    const baseline = summarizePositionBaseline([snapshotOn('2026-12-29', allBooks)]);

    test('前の控えから位置が変わっていない本が 3 冊続いたら、そこでやめる', () => {
        const { fetchedIndexes, reachedLimitWhileMoving } = fetchUntilStopped(candidateAsins, previousPositions, { baseline, bookLimit: 50 });
        assert.deepEqual(fetchedIndexes, [0, 1, 2]);
        assert.equal(reachedLimitWhileMoving, false);
    });

    test('位置が変わった本が間にあれば、続いた冊数を数え直して、先へ進む', () => {
        const { fetchedIndexes } = fetchUntilStopped(candidateAsins, { ...previousPositions, C: 35 }, { baseline, bookLimit: 50 });
        assert.deepEqual(fetchedIndexes, [0, 1, 2, 3, 4, 5]);
    });

    test('前の控えにない本と、読めなかった本は、変わっていない本に数えない', () => {
        const { fetchedIndexes } = fetchUntilStopped(
            ['NEW', 'A', 'B', 'X', 'C', 'D', 'E', 'F'], { ...previousPositions, NEW: 1, X: null }, { baseline, bookLimit: 50 }
        );
        assert.deepEqual(fetchedIndexes, [0, 1, 2, 3, 4, 5, 6]);
    });

    test('動いた本が上限まで続いたら、上限でやめて、そのことを返す', () => {
        const moved = Object.fromEntries(candidateAsins.map(asin => [asin, previousPositions[asin] + 1]));
        const { fetchedIndexes, reachedLimitWhileMoving } = fetchUntilStopped(candidateAsins, moved, { baseline, bookLimit: 4 });
        assert.deepEqual(fetchedIndexes, [0, 1, 2, 3]);
        assert.equal(reachedLimitWhileMoving, true);
    });

    test('受け取った並びが上限ちょうどの冊数でも、動いた本が上限まで続いたら、そのことを返す', () => {
        const moved = Object.fromEntries(candidateAsins.map(asin => [asin, previousPositions[asin] + 1]));
        const { fetchedIndexes, reachedLimitWhileMoving } = fetchUntilStopped(
            candidateAsins, moved, { baseline, bookLimit: candidateAsins.length }
        );
        assert.equal(fetchedIndexes.length, candidateAsins.length);
        assert.equal(reachedLimitWhileMoving, true);
    });

    test('受け取った並びが上限より短ければ、すべて動いていても、上限まで進んだとは返さない', () => {
        const moved = Object.fromEntries(candidateAsins.map(asin => [asin, previousPositions[asin] + 1]));
        const { fetchedIndexes, reachedLimitWhileMoving } = fetchUntilStopped(candidateAsins, moved, { baseline, bookLimit: 50 });
        assert.equal(fetchedIndexes.length, candidateAsins.length);
        assert.equal(reachedLimitWhileMoving, false);
    });

    test('控えが 1 つもなければ、上から 20 冊を取得する', () => {
        const manyAsins = Array.from({ length: 30 }, (unused, index) => `N${index}`);
        const positions = Object.fromEntries(manyAsins.map(asin => [asin, 1]));
        const { fetchedIndexes, reachedLimitWhileMoving } = fetchUntilStopped(
            manyAsins, positions, { baseline: summarizePositionBaseline([]), bookLimit: 50 }
        );
        assert.equal(fetchedIndexes.length, 20);
        assert.equal(reachedLimitWhileMoving, false);
    });

    test('控えが 1 つもなく、上限が 20 より小さければ、上限まで取得する', () => {
        const { fetchedIndexes } = fetchUntilStopped(candidateAsins, previousPositions, { baseline: summarizePositionBaseline([]), bookLimit: 5 });
        assert.equal(fetchedIndexes.length, 5);
    });

    test('やめた位置より下に、前に読めなかった本があれば、その本だけを取得する', () => {
        const withUnread = summarizePositionBaseline([
            snapshotOn('2026-12-28', [{ asin: 'F', position: null }]),
            snapshotOn('2026-12-29', allBooks.filter(book => book.asin !== 'F'))
        ]);
        const { fetchedIndexes } = fetchUntilStopped(candidateAsins, { ...previousPositions, F: 65 }, { baseline: withUnread, bookLimit: 50 });
        assert.deepEqual(fetchedIndexes, [0, 1, 2, 5]);
    });

    test('前に読めなかった本でも、上限の外にあれば、取得しない', () => {
        const withUnread = summarizePositionBaseline([
            snapshotOn('2026-12-28', [{ asin: 'E', position: null }, { asin: 'G', position: null }]),
            snapshotOn('2026-12-29', allBooks.filter(book => book.asin !== 'E' && book.asin !== 'G'))
        ]);
        const { fetchedIndexes } = fetchUntilStopped(
            candidateAsins, { ...previousPositions, E: 55, G: 75 }, { baseline: withUnread, bookLimit: 5 }
        );
        assert.deepEqual(fetchedIndexes, [0, 1, 2, 4]);
    });

    test('前に読めなかった本も、その後に位置を読めていれば、取り直さない', () => {
        const readLater = summarizePositionBaseline([snapshotOn('2026-12-28', [{ asin: 'F', position: null }]), snapshotOn('2026-12-29', allBooks)]);
        const { fetchedIndexes } = fetchUntilStopped(candidateAsins, previousPositions, { baseline: readLater, bookLimit: 50 });
        assert.deepEqual(fetchedIndexes, [0, 1, 2]);
    });

    test('比べる位置は、位置を読めた、いちばん新しい控えのものを使う', () => {
        const twoDays = summarizePositionBaseline([
            snapshotOn('2026-12-29', [{ asin: 'A', position: 15 }, { asin: 'B', position: null }]),
            snapshotOn('2026-12-28', [{ asin: 'A', position: 10 }, { asin: 'B', position: 20 }])
        ]);
        assert.equal(twoDays.latestPositions.get('A'), 15);
        assert.equal(twoDays.latestPositions.get('B'), 20);
        assert.deepEqual([...twoDays.unreadAsins], ['B']);
    });
});

describe('読んだ日の範囲', () => {
    const now = new Date('2026-12-30T15:31:10.000Z');
    /**
     * @param {string} fetchedDay
     * @param {string|null} since
     */
    const followupWithDaysRead = (fetchedDay, since) => createReadingFollowup(
        { captureId: '00000000', fetchedAt: new Date(`${fetchedDay}T15:30:00.000Z`) }, null,
        createDaysRead([], since, new Date(`${fetchedDay}T15:31:00.000Z`))
    );

    test('全期間を持つ記録がなければ、全期間を書く', () => {
        assert.equal(decideDaysReadSince([], now), null);
        assert.equal(decideDaysReadSince([followupWithDaysRead('2026-12-29', '2026-09-20')], now), null);
    });

    test('全期間を持つ記録があり、きのうも読んだ日を取得できていれば、100 日前からを書く', () => {
        const followups = [followupWithDaysRead('2026-06-01', null), followupWithDaysRead('2026-12-29', '2026-09-20')];
        assert.equal(decideDaysReadSince(followups, now), '2026-09-21');
    });

    test('いちばん新しい読んだ日の記録が、100 日前より古ければ、全期間を書き直す', () => {
        assert.equal(decideDaysReadSince([followupWithDaysRead('2026-09-01', null)], now), null);
    });

    test('読んだ日を取得できなかった記録は、数えない', () => {
        const withoutDaysRead = createReadingFollowup({ captureId: '00000000', fetchedAt: now }, null, null);
        assert.equal(decideDaysReadSince([withoutDaysRead], now), null);
    });

    test('createDaysRead は、範囲の中の日付を、重なりを除いて、古い順に持つ', () => {
        assert.deepEqual(createDaysRead(['2026-12-30', '2026-09-20', '2026-09-21', '2026-12-30'], '2026-09-21', now), {
            fetchedAt: '2026-12-30T15:31:10.000Z', since: '2026-09-21', days: ['2026-09-21', '2026-12-30']
        });
    });
});
