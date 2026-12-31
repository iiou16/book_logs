// 読書の履歴の組み立て（js/domain/reading-history.js）のテスト
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReadingHistory } from '../js/domain/reading-history.js';

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 日時を、日本時間の日付にする。テストの間、日付の境目を固定する */
const toJstDay = date => new Date(date.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);

/**
 * 日本時間の日時を、ISO 8601（UTC）にする。
 * @param {string} day - YYYY-MM-DD
 * @param {string} [time] - HH:MM。省けば、毎日の取得の時刻（0 時 30 分）
 */
const jst = (day, time = '00:30') => new Date(`${day}T${time}:00+09:00`).toISOString();

/**
 * 控えを作る。位置の読み取りは、取得を始めた 1 分後に終わったものとする。
 * @param {string} captureId
 * @param {string} fetchedAt - ISO 8601
 * @param {Object<string, number|null|{position: number|null, endPosition?: number|null, isManga?: boolean}>} positions - asin から、位置。null は、読めなかった本
 * @param {string[]} [listOrder] - 「最近の順」。省けば、positions の順
 */
function snapshot(captureId, fetchedAt, positions, listOrder = Object.keys(positions)) {
    const books = Object.entries(positions).map(([asin, value]) => {
        const detail = value !== null && typeof value === 'object' ? value : { position: value };
        return { asin, isManga: detail.isManga ?? false, position: detail.position, endPosition: detail.endPosition ?? null };
    });
    return {
        formatVersion: 1, captureId, fetchedAt, positionsReadAt: new Date(Date.parse(fetchedAt) + 60 * 1000).toISOString(), listOrder, books
    };
}

/**
 * 読んだ日を持つ、取得の後の記録を作る。
 * @param {string} captureId
 * @param {string} fetchedAt
 * @param {string[]} days
 * @param {string|null} [since]
 */
function followup(captureId, fetchedAt, days, since = null) {
    return { formatVersion: 1, captureId, fetchedAt, orderAfterFetch: null, daysRead: { fetchedAt, since, days } };
}

/**
 * @param {Object[]} snapshots
 * @param {{followups?: Object[], acquiredTimes?: Object<string, string>, seriesVolumes?: Object<string, {seriesId: string, volume: number}>}} [rest]
 */
function build(snapshots, rest = {}) {
    return buildReadingHistory({
        snapshots,
        followups: rest.followups ?? [],
        acquiredTimes: new Map(Object.entries(rest.acquiredTimes ?? {}).map(([asin, at]) => [asin, Date.parse(at)])),
        seriesVolumes: new Map(Object.entries(rest.seriesVolumes ?? {}))
    }, toJstDay);
}

describe('buildReadingHistory: 読んだ本', () => {
    test('前の控えより位置が進んだ本を、読んだ本にする（R-履歴-1）', () => {
        const entries = build([
            snapshot('aaaaaaaa', jst('2026-12-28'), { B0A: 100, B0B: 5 }),
            snapshot('bbbbbbbb', jst('2026-12-29'), { B0A: 150, B0B: 5 })
        ]);

        assert.deepEqual(entries, [{
            entryId: 'B0A:aaaaaaaa:bbbbbbbb', asin: 'B0A', basis: 'positions', kind: 'read', isManga: false,
            periodStartedAt: jst('2026-12-28'), periodEndedAt: jst('2026-12-29'),
            day: '2026-12-28', candidateDays: ['2026-12-28'], daySource: 'auto',
            fromPosition: 100, toPosition: 150, readingMillis: null, finished: null
        }]);
    });

    test('位置が同じ本と、戻った本は、履歴にしない（R-履歴-2）', () => {
        const entries = build([
            snapshot('aaaaaaaa', jst('2026-12-28'), { B0SAME: 100, B0BACK: 100 }),
            snapshot('bbbbbbbb', jst('2026-12-29'), { B0SAME: 100, B0BACK: 40 })
        ]);

        assert.deepEqual(entries, []);
    });

    test('戻った後に進んだら、戻った位置から読んだ履歴にする', () => {
        const entries = build([
            snapshot('aaaaaaaa', jst('2026-12-27'), { B0A: 100 }),
            snapshot('bbbbbbbb', jst('2026-12-28'), { B0A: 40 }),
            snapshot('cccccccc', jst('2026-12-29'), { B0A: 80 })
        ]);

        assert.deepEqual(entries.map(entry => [entry.fromPosition, entry.toPosition, entry.day]), [[40, 80, '2026-12-28']]);
    });

    test('1 つ目の控えからは、履歴を作らない（R-履歴-3）', () => {
        assert.deepEqual(build([snapshot('aaaaaaaa', jst('2026-12-28'), { B0A: 500 })]), []);
        assert.deepEqual(build([]), []);
    });

    test('読めなかった控えをはさんだら、読めた最後の位置と比べ、期間は、位置が分かっている最後の控えから', () => {
        const entries = build([
            snapshot('aaaaaaaa', jst('2026-12-26'), { B0A: 100 }),
            snapshot('bbbbbbbb', jst('2026-12-27'), { B0A: null }),
            snapshot('cccccccc', jst('2026-12-28'), { B0A: 130 })
        ]);

        assert.deepEqual(entries.map(entry => [entry.entryId, entry.fromPosition, entry.toPosition]), [['B0A:aaaaaaaa:cccccccc', 100, 130]]);
        assert.deepEqual(entries[0].candidateDays, ['2026-12-26', '2026-12-27']);
    });

    test('上位になかった控えが、毎日続いていれば、位置は変わっていないものとして、その最後の控えからを期間にする', () => {
        const entries = build([
            snapshot('aaaaaaaa', jst('2026-12-25'), { B0A: 100, B0X: 1 }),
            snapshot('bbbbbbbb', jst('2026-12-26'), { B0X: 2 }),
            snapshot('cccccccc', jst('2026-12-27'), { B0X: 3 }),
            snapshot('dddddddd', jst('2026-12-28'), { B0A: 130, B0X: 3 })
        ]);

        const entry = entries.find(candidate => candidate.asin === 'B0A');
        assert.equal(entry.entryId, 'B0A:cccccccc:dddddddd');
        assert.equal(entry.day, '2026-12-27');
    });

    test('上位になかった控えの前の間が、36 時間より空いていれば、その控えからを期間にしない', () => {
        const entries = build([
            snapshot('aaaaaaaa', jst('2026-12-22'), { B0A: 100, B0X: 1 }),
            snapshot('bbbbbbbb', jst('2026-12-26'), { B0X: 2 }),
            snapshot('cccccccc', jst('2026-12-27'), { B0A: 130, B0X: 2 })
        ]);

        assert.equal(entries.find(candidate => candidate.asin === 'B0A').entryId, 'B0A:aaaaaaaa:cccccccc');
    });

    test('読めなかった控えの後の、上位になかった控えは、期間の始まりにしない', () => {
        const entries = build([
            snapshot('aaaaaaaa', jst('2026-12-25'), { B0A: 100, B0X: 1 }),
            snapshot('bbbbbbbb', jst('2026-12-26'), { B0A: null, B0X: 1 }),
            snapshot('cccccccc', jst('2026-12-27'), { B0X: 1 }),
            snapshot('dddddddd', jst('2026-12-28'), { B0A: 130, B0X: 1 })
        ]);

        assert.equal(entries[0].entryId, 'B0A:aaaaaaaa:dddddddd');
    });

    test('取得の時間が、前の控えと重なった控えは、使わない', () => {
        const first = snapshot('aaaaaaaa', jst('2026-12-28'), { B0A: 100 });
        const slow = { ...snapshot('bbbbbbbb', jst('2026-12-29', '00:30'), { B0A: 150 }), positionsReadAt: jst('2026-12-29', '00:40') };
        const overlapping = snapshot('cccccccc', jst('2026-12-29', '00:35'), { B0A: 120 });

        const entries = build([overlapping, slow, first]);

        assert.deepEqual(entries.map(entry => entry.entryId), ['B0A:aaaaaaaa:bbbbbbbb']);
    });
});

describe('buildReadingHistory: 初めて控えた本（R-履歴-4）', () => {
    const before = snapshot('aaaaaaaa', jst('2026-12-28'), { B0X: 10, B0Y: 20 });

    test('前の控えと今回の控えの間に買って、買ったままの位置より先にある本は、買ったままの位置から読んだ履歴にする', () => {
        const entries = build([before, snapshot('bbbbbbbb', jst('2026-12-29'), { B0NEW: 300, B0X: 10, B0Y: 20 })],
            { acquiredTimes: { B0NEW: jst('2026-12-28', '20:00') } });

        assert.deepEqual(entries.map(entry => [entry.asin, entry.fromPosition, entry.toPosition]), [['B0NEW', 1, 300]]);
    });

    test('買ったままの位置の本は、履歴にしない', () => {
        const entries = build([before, snapshot('bbbbbbbb', jst('2026-12-29'), { B0NEW: 1, B0X: 10, B0Y: 20 })],
            { acquiredTimes: { B0NEW: jst('2026-12-28', '20:00') } });

        assert.deepEqual(entries, []);
    });

    test('前から持っていて、並びでほかの本を追い越した本は、前の位置のない「開いた」履歴にする', () => {
        const entries = build([
            snapshot('aaaaaaaa', jst('2026-12-28'), { B0X: 10, B0Y: 20 }, ['B0X', 'B0Y', 'B0OLD']),
            snapshot('bbbbbbbb', jst('2026-12-29'), { B0OLD: 300, B0X: 10, B0Y: 20 }, ['B0OLD', 'B0X', 'B0Y'])
        ], { acquiredTimes: { B0OLD: jst('2026-01-05') } });

        assert.deepEqual(entries.map(entry => [entry.asin, entry.fromPosition, entry.toPosition, entry.finished]), [['B0OLD', null, 300, null]]);
    });

    test('前の並びになかった本は、前の並びのどれかの本より上にあれば、開いた履歴にする。買った日時が今回の控えより後なら、分からないものとする', () => {
        const entries = build([before, snapshot('bbbbbbbb', jst('2026-12-29'), { B0NEW: 300, B0X: 10, B0Y: 20 })],
            { acquiredTimes: { B0NEW: jst('2026-12-30') } });

        assert.deepEqual(entries.map(entry => [entry.asin, entry.fromPosition]), [['B0NEW', null]]);
    });

    test('どの本も追い越していない本（下のほうにいたまま、初めて位置を取得した）は、履歴にしない', () => {
        const entries = build([
            snapshot('aaaaaaaa', jst('2026-12-28'), { B0X: 10 }, ['B0X', 'B0Y', 'B0OLD']),
            snapshot('bbbbbbbb', jst('2026-12-29'), { B0X: 10, B0Y: 20, B0OLD: 300 }, ['B0X', 'B0Y', 'B0OLD'])
        ]);

        assert.deepEqual(entries, []);
    });

    test('並びからなくなった本は、追い越した相手に数えない', () => {
        const entries = build([
            snapshot('aaaaaaaa', jst('2026-12-28'), { B0X: 10 }, ['B0GONE', 'B0X', 'B0OLD']),
            snapshot('bbbbbbbb', jst('2026-12-29'), { B0X: 10, B0OLD: 300 }, ['B0X', 'B0OLD'])
        ]);

        assert.deepEqual(entries, []);
    });

    test('開いた日に位置を読めず、次に読めた日には並びが元に戻っていても、読めなかった間の並びで追い越していれば、開いた履歴にする', () => {
        const entries = build([
            snapshot('aaaaaaaa', jst('2026-12-27'), { B0X: 10 }, ['B0X', 'B0OLD']),
            snapshot('bbbbbbbb', jst('2026-12-28'), { B0OLD: null, B0X: 10 }, ['B0OLD', 'B0X']),
            snapshot('cccccccc', jst('2026-12-29'), { B0X: 11, B0OLD: 300 }, ['B0X', 'B0OLD'])
        ]);

        const entry = entries.find(candidate => candidate.asin === 'B0OLD');
        assert.equal(entry.entryId, 'B0OLD:aaaaaaaa:cccccccc');
        assert.equal(entry.fromPosition, null);
    });

    test('1 つ目の控えから読めなかった本は、1 つ目の控えを、前の控えにする', () => {
        const entries = build([
            snapshot('aaaaaaaa', jst('2026-12-28'), { B0X: 10, B0OLD: null }, ['B0X', 'B0OLD']),
            snapshot('bbbbbbbb', jst('2026-12-29'), { B0OLD: 300, B0X: 10 }, ['B0OLD', 'B0X'])
        ]);

        assert.deepEqual(entries.map(entry => entry.entryId), ['B0OLD:aaaaaaaa:bbbbbbbb']);
    });
});

describe('buildReadingHistory: 読んだ日付', () => {
    /**
     * 1 冊の本が、前の控えから今回の控えまでに進んだときの、日付の決まり方を返す。
     * @param {string} startedAt
     * @param {string} endedAt
     * @param {Object[]} followups
     */
    function decide(startedAt, endedAt, followups) {
        const [entry] = build([snapshot('aaaaaaaa', startedAt, { B0A: 100 }), snapshot('bbbbbbbb', endedAt, { B0A: 150 })], { followups });
        return { day: entry.day, candidateDays: entry.candidateDays };
    }

    test('期間が 1 日だけなら、読んだ日と突き合わせずに、その日に決める（R-履歴-5）', () => {
        assert.deepEqual(decide(jst('2026-12-28'), jst('2026-12-29'), []), { day: '2026-12-28', candidateDays: ['2026-12-28'] });
    });

    test('日付が変わってから 1 時間のうちの取得は、前の日までとする。1 時間を過ぎた取得は、その日もかかる（R-履歴-8）', () => {
        assert.deepEqual(decide(jst('2026-12-28'), jst('2026-12-29', '00:59'), []).candidateDays, ['2026-12-28']);
        assert.deepEqual(decide(jst('2026-12-28'), jst('2026-12-29', '01:01'), []).candidateDays, ['2026-12-28', '2026-12-29']);
    });

    test('同じ日の 2 つの控えの期間は、その日になる（前の控えの日付より前には、ならない）', () => {
        assert.deepEqual(decide(jst('2026-12-28', '00:10'), jst('2026-12-28', '00:50'), []), { day: '2026-12-28', candidateDays: ['2026-12-28'] });
    });

    test('2 日にかかり、読んだ日がまだ出そろっていなければ、決めずに、かかる日付のすべてを候補にする（R-履歴-7）', () => {
        const result = decide(jst('2026-12-28'), jst('2026-12-29', '09:00'), [followup('bbbbbbbb', jst('2026-12-29', '09:00'), ['2026-12-28'])]);

        assert.deepEqual(result, { day: null, candidateDays: ['2026-12-28', '2026-12-29'] });
    });

    test('2 日にかかり、後の取得の読んだ日に、片方の日だけがあれば、その日に決める（R-履歴-6）', () => {
        const result = decide(jst('2026-12-28'), jst('2026-12-29', '09:00'), [followup('cccccccc', jst('2026-12-31'), ['2026-12-28'])]);

        assert.deepEqual(result, { day: '2026-12-28', candidateDays: ['2026-12-28'] });
    });

    test('日付が変わった直後に取得した読んだ日は、前の日に取得したものとして数えるので、その日が終わりの期間には、まだ使わない', () => {
        const result = decide(jst('2026-12-28'), jst('2026-12-29', '09:00'), [followup('cccccccc', jst('2026-12-30'), ['2026-12-28'])]);

        assert.equal(result.day, null);
    });

    test('2 日にかかり、読んだ日に両方の日があれば、決めずに、その 2 日を候補にする', () => {
        const result = decide(jst('2026-12-28'), jst('2026-12-29', '09:00'), [followup('cccccccc', jst('2026-12-31'), ['2026-12-28', '2026-12-29'])]);

        assert.deepEqual(result, { day: null, candidateDays: ['2026-12-28', '2026-12-29'] });
    });

    test('取得が 3 日抜けた期間は、読んだ日に 1 日だけあれば、その日に決め、2 日あれば、その 2 日を候補にする', () => {
        const started = jst('2026-12-25');
        const ended = jst('2026-12-29');

        assert.deepEqual(decide(started, ended, [followup('cccccccc', jst('2026-12-30'), ['2026-12-26'])]),
            { day: '2026-12-26', candidateDays: ['2026-12-26'] });
        assert.deepEqual(decide(started, ended, [followup('cccccccc', jst('2026-12-30'), ['2026-12-26', '2026-12-28'])]),
            { day: null, candidateDays: ['2026-12-26', '2026-12-28'] });
    });

    test('読んだ日に、期間の日付が 1 つもなければ、決めずに、かかる日付のすべてを候補にする', () => {
        const result = decide(jst('2026-12-25'), jst('2026-12-29'), [followup('cccccccc', jst('2026-12-30'), ['2026-12-01'])]);

        assert.deepEqual(result, { day: null, candidateDays: ['2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28'] });
    });

    test('読んだ日の範囲が、期間の始まりを含まない記録しかなければ、出そろったとは数えない', () => {
        const partial = followup('cccccccc', jst('2026-12-30'), ['2026-12-28'], '2026-12-27');

        assert.equal(decide(jst('2026-12-25'), jst('2026-12-29'), [partial]).day, null);
        assert.deepEqual(decide(jst('2026-12-25'), jst('2026-12-29'), [partial]).candidateDays.length, 4);
    });

    test('出そろった記録が 1 つあれば、前の記録にだけある読んだ日も、合わせて突き合わせる（R-控え-5）', () => {
        const result = decide(jst('2026-12-25'), jst('2026-12-29'), [
            followup('bbbbbbbb', jst('2026-12-27'), ['2026-12-26']),
            followup('cccccccc', jst('2026-12-30'), ['2026-12-28'], '2026-12-20')
        ]);

        assert.deepEqual(result, { day: null, candidateDays: ['2026-12-26', '2026-12-28'] });
    });

    test('読んだ日を取得できなかった記録（daysRead が null）は、使わない', () => {
        const failed = { formatVersion: 1, captureId: 'cccccccc', fetchedAt: jst('2026-12-31'), orderAfterFetch: null, daysRead: null };

        assert.equal(decide(jst('2026-12-28'), jst('2026-12-29', '09:00'), [failed]).day, null);
    });
});

describe('buildReadingHistory: 読み終えたこと', () => {
    const novel = (position, endPosition = 1000) => ({ position, endPosition });
    const manga = position => ({ position, isManga: true });

    test('小説が、終わりの位置の 98 % より手前から、98 % 以上に進んだら、読み終えたとする（R-履歴-9）', () => {
        const entries = build([
            snapshot('aaaaaaaa', jst('2026-12-27'), { B0A: novel(500) }),
            snapshot('bbbbbbbb', jst('2026-12-28'), { B0A: novel(979) }),
            snapshot('cccccccc', jst('2026-12-29'), { B0A: novel(980) }),
            snapshot('dddddddd', jst('2026-12-30'), { B0A: novel(1000) })
        ]);

        assert.deepEqual(entries.map(entry => entry.finished), [null, 'reached-end', null]);
    });

    test('今回の控えに終わりの位置がなければ、読み終えたとしない。前の位置のない履歴にも、付けない', () => {
        const withoutEnd = build([
            snapshot('aaaaaaaa', jst('2026-12-28'), { B0A: novel(500, null) }),
            snapshot('bbbbbbbb', jst('2026-12-29'), { B0A: novel(1000, null) })
        ]);
        const reopened = build([
            snapshot('aaaaaaaa', jst('2026-12-28'), { B0X: novel(10) }, ['B0X', 'B0OLD']),
            snapshot('bbbbbbbb', jst('2026-12-29'), { B0OLD: novel(1000), B0X: novel(10) }, ['B0OLD', 'B0X'])
        ]);

        assert.deepEqual(withoutEnd.map(entry => entry.finished), [null]);
        assert.deepEqual(reopened.map(entry => [entry.fromPosition, entry.finished]), [[null, null]]);
    });

    /**
     * 12/20 に進んだ後、決めた日から毎日、同じ位置の控えが続く漫画の、控えの並びを作る。
     * @param {string[]} stoppedDays - 位置が変わらなかった控えの日付（取得は 0 時 30 分）
     * @param {boolean} inList - その控えで、位置を取得する本に入っていたか
     */
    function stoppedManga(stoppedDays, inList) {
        return [
            snapshot('aaaaaaaa', jst('2026-12-19'), { B0M: manga(10), B0X: 1 }),
            snapshot('bbbbbbbb', jst('2026-12-20'), { B0M: manga(200), B0X: 1 }),
            ...stoppedDays.map((day, index) => snapshot(`c${String(index).padStart(7, '0')}`, jst(day), inList ? { B0M: manga(200), B0X: 1 } : { B0X: 1 }))
        ];
    }
    const daysFrom = (first, count) => Array.from({ length: count }, (unused, index) => `2026-12-${String(first + index).padStart(2, '0')}`);

    test('漫画の位置が、毎日続く控えの中で、7 日にわたって変わらなければ、最後に進んだ履歴を、読み終えたと推定する（R-履歴-10）', () => {
        assert.deepEqual(build(stoppedManga(daysFrom(21, 6), true)).map(entry => entry.finished), [null]);
        assert.deepEqual(build(stoppedManga(daysFrom(21, 7), true)).map(entry => entry.finished), ['estimated']);
    });

    test('上位になかった控えも、毎日続いていれば、位置が変わらなかった日に数える', () => {
        assert.deepEqual(build(stoppedManga(daysFrom(21, 7), false)).map(entry => entry.finished), ['estimated']);
    });

    test('控えの間が 36 時間より空いたら、数え直す。両端で同じ位置でも、空いた間は、止まっていた証拠にしない', () => {
        const withGap = stoppedManga(['2026-12-21', '2026-12-22', '2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28'], true);

        assert.deepEqual(build(withGap).map(entry => entry.finished), [null]);
        assert.deepEqual(build([...withGap, ...daysFrom(29, 3).map((day, index) => snapshot(`d000000${index}`, jst(day), { B0M: manga(200), B0X: 1 }))])
            .map(entry => entry.finished), [null]);
        const longEnough = [...withGap, ...['2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01']
            .map((day, index) => snapshot(`d000000${index}`, jst(day), { B0M: manga(200), B0X: 1 }))];
        assert.deepEqual(build(longEnough).map(entry => entry.finished), ['estimated']);
    });

    test('止まった後に、また進んだら、前の履歴の推定は残り、後の履歴は、止まるまで推定しない', () => {
        const entries = build([
            ...stoppedManga(daysFrom(21, 7), true),
            snapshot('eeeeeeee', jst('2026-12-28'), { B0M: manga(260), B0X: 1 })
        ]);

        assert.deepEqual(entries.map(entry => [entry.toPosition, entry.finished]), [[200, 'estimated'], [260, null]]);
    });

    test('同じシリーズの先の巻を、その後に読み進めたら、読み終えたと推定する。前の巻や、ほかのシリーズでは、推定しない', () => {
        const snapshots = [
            snapshot('aaaaaaaa', jst('2026-12-26'), { B0V1: manga(10), B0V2: manga(1), B0OTHER: manga(1) }),
            snapshot('bbbbbbbb', jst('2026-12-27'), { B0V1: manga(200), B0V2: manga(1), B0OTHER: manga(1) }),
            snapshot('cccccccc', jst('2026-12-28'), { B0V1: manga(200), B0V2: manga(180), B0OTHER: manga(50) })
        ];
        const seriesVolumes = { B0V1: { seriesId: 's1', volume: 1 }, B0V2: { seriesId: 's1', volume: 2 }, B0OTHER: { seriesId: 's2', volume: 5 } };

        const finished = Object.fromEntries(build(snapshots, { seriesVolumes }).map(entry => [entry.asin, entry.finished]));

        assert.deepEqual(finished, { B0V1: 'estimated', B0V2: null, B0OTHER: null });
        assert.deepEqual(build(snapshots).map(entry => entry.finished), [null, null, null]);
    });

    test('先の巻を読み進めたのが、その本の次の履歴より後なら、前の履歴には、推定を付けない', () => {
        const entries = build([
            snapshot('aaaaaaaa', jst('2026-12-25'), { B0V1: manga(10), B0V2: manga(1) }),
            snapshot('bbbbbbbb', jst('2026-12-26'), { B0V1: manga(100), B0V2: manga(1) }),
            snapshot('cccccccc', jst('2026-12-27'), { B0V1: manga(200), B0V2: manga(1) }),
            snapshot('dddddddd', jst('2026-12-28'), { B0V1: manga(200), B0V2: manga(180) })
        ], { seriesVolumes: { B0V1: { seriesId: 's1', volume: 1 }, B0V2: { seriesId: 's1', volume: 2 } } });

        assert.deepEqual(entries.filter(entry => entry.asin === 'B0V1').map(entry => [entry.toPosition, entry.finished]), [[100, null], [200, 'estimated']]);
    });

    test('「開いた」だけの漫画の履歴には、位置が 7 日止まっても、推定を付けない（R-履歴-10）', () => {
        const manga = position => ({ position, isManga: true });
        const days = ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05'];
        const entries = build([
            snapshot('aaaaaaaa', jst('2026-12-28'), { B0X: manga(5) }, ['B0X', 'B0OLD']),
            snapshot('bbbbbbbb', jst('2026-12-29'), { B0OLD: manga(300), B0X: manga(5) }),
            ...days.map((day, index) => snapshot(`c000000${index}`, jst(day), { B0OLD: manga(300), B0X: manga(5) }))
        ]);

        assert.deepEqual(entries.map(entry => [entry.asin, entry.fromPosition, entry.finished]), [['B0OLD', null, null]]);
    });

    test('同じシリーズの先の巻を、開いただけなら、前の巻を、読み終えたと推定しない', () => {
        const manga = position => ({ position, isManga: true });
        const entries = build([
            snapshot('aaaaaaaa', jst('2026-12-26'), { B0V1: manga(10) }, ['B0V1', 'B0V2']),
            snapshot('bbbbbbbb', jst('2026-12-27'), { B0V1: manga(200) }, ['B0V1', 'B0V2']),
            snapshot('cccccccc', jst('2026-12-28'), { B0V2: manga(180), B0V1: manga(200) })
        ], { seriesVolumes: { B0V1: { seriesId: 's1', volume: 1 }, B0V2: { seriesId: 's1', volume: 2 } } });

        assert.deepEqual(entries.map(entry => [entry.asin, entry.fromPosition, entry.finished]), [['B0V1', 10, null], ['B0V2', null, null]]);
    });

    test('前へ戻ってから、同じ位置まで読み直して止まったら、読み直した履歴にだけ、推定を付ける（R-履歴-10）', () => {
        const positions = [10, 200, 100, 200, 200, 200, 200, 200, 200, 200, 200];
        const entries = build(positions.map((position, index) =>
            snapshot(`a00000${String(index).padStart(2, '0')}`, jst(`2026-12-${19 + index}`), { B0A: { position, isManga: true } })));

        assert.deepEqual(entries.map(entry => [entry.fromPosition, entry.toPosition, entry.finished]), [[10, 200, null], [100, 200, 'estimated']]);
    });
});
