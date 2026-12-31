import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { ReadingDayOutOfPeriodError } from '../js/domain/errors.js';
import { applyReadingCorrections, reviseReadingCorrection } from '../js/domain/reading-corrections.js';
import { listCorrectableDays } from '../js/domain/reading-history.js';
import { createSessionImport } from '../js/domain/reading-sessions.js';
import { buildSessionHistory, findSessionTitleOrNull } from '../js/domain/session-history.js';

const MINUTE_MS = 60 * 1000;
const JST_OFFSET_MS = 9 * 60 * MINUTE_MS;
/** 日時を、日本時間の日付にする */
const toJstDay = date => new Date(date.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);
/** 読んだ時間を記録する端末と、記録しない端末 */
const TIMING_DEVICE = 'aaaaaaaaaaaa';
const OLD_DEVICE = 'bbbbbbbbbbbb';

/**
 * 日本時間の日時を、ISO 8601 にする。
 * @param {string} day - YYYY-MM-DD
 * @param {string} time - HH:MM
 */
function jst(day, time) {
    return new Date(`${day}T${time}:00+09:00`).toISOString();
}

/**
 * 読んだ時間のあるセッションを作る。
 * @param {string} asin
 * @param {string} day - 日本時間の日付
 * @param {{from?: string, to?: string, minutes?: number, deviceId?: string|null}} [options]
 */
function timed(asin, day, { from = '21:00', to = '21:30', minutes = 20, deviceId = TIMING_DEVICE } = {}) {
    return { asin, startedAt: jst(day, from), endedAt: jst(day, to), readingMillis: minutes * MINUTE_MS, deviceId, deviceFamily: 'Kindle for PC' };
}

/**
 * 読んだ時間の記録がないセッションを作る。始まりの日時もない。
 * @param {string} asin
 * @param {string} day - 日本時間の日付
 * @param {{at?: string, deviceId?: string|null}} [options]
 */
function untimed(asin, day, { at = '21:30', deviceId = OLD_DEVICE } = {}) {
    return { asin, startedAt: null, endedAt: jst(day, at), readingMillis: null, deviceId, deviceFamily: 'Kindle for PC' };
}

/**
 * @param {Object[]} sessions
 * @param {{captureId?: string, fetchedAt?: string, titles?: Object<string, string>}} [options]
 */
function imported(sessions, { captureId = 'aaaaaaaa', fetchedAt = '2026-12-31T03:00:00.000Z', titles = {} } = {}) {
    return createSessionImport({ captureId, fetchedAt: new Date(fetchedAt) }, sessions, titles);
}

const build = (...sessionImports) => buildSessionHistory(sessionImports, toJstDay);

describe('buildSessionHistory: 1 冊を、ある日に読んだ履歴にする（R-過去-4、R-過去-5）', () => {
    test('読んだ時間のあるセッションは、始まりの日付の「読んだ」履歴になる。読了は付けない（R-過去-7）', () => {
        const entries = build(imported([timed('B0A', '2026-12-01')]));

        assert.deepEqual(entries, [{
            entryId: 'B0A:day:2026-12-01', asin: 'B0A', basis: 'sessions', kind: 'read', isManga: null,
            periodStartedAt: jst('2026-12-01', '21:00'), periodEndedAt: jst('2026-12-01', '21:30'),
            candidateDays: ['2026-12-01'], day: '2026-12-01', daySource: 'auto',
            fromPosition: null, toPosition: null, readingMillis: 20 * MINUTE_MS, finished: null
        }]);
    });

    test('同じ日に、同じ本を何度開いても、1 件にする。期間は、最初の始まりから、最後の終わりまで。読んだ時間は、合計する', () => {
        const entries = build(imported([
            timed('B0A', '2026-12-01', { from: '21:00', to: '21:30', minutes: 20 }),
            timed('B0A', '2026-12-01', { from: '08:00', to: '08:10', minutes: 5 })
        ]));

        assert.equal(entries.length, 1);
        assert.deepEqual(
            [entries[0].periodStartedAt, entries[0].periodEndedAt, entries[0].readingMillis],
            [jst('2026-12-01', '08:00'), jst('2026-12-01', '21:30'), 25 * MINUTE_MS]
        );
    });

    test('日付は、履歴を見る PC の時間帯で数える。協定世界時では前の日でも、日本時間の日付になる', () => {
        const entries = build(imported([timed('B0A', '2026-12-02', { from: '00:30', to: '01:00' })]));

        assert.equal(entries[0].periodStartedAt.slice(0, 10), '2026-12-01');
        assert.equal(entries[0].day, '2026-12-02');
    });

    test('日付をまたぐセッションは、始まりの日付に数える', () => {
        const session = { ...timed('B0A', '2026-12-01', { from: '23:30' }), endedAt: jst('2026-12-02', '02:00') };

        assert.deepEqual(build(imported([session])).map(entry => entry.day), ['2026-12-01']);
    });

    test('始まりの日時がないセッションは、終わりの日時の日付に数える', () => {
        assert.deepEqual(build(imported([untimed('B0A', '2019-05-03')])).map(entry => entry.day), ['2019-05-03']);
    });

    test('別の日、別の本は、別の履歴になる。期間の終わりの古い順、同じなら asin の順に並べる', () => {
        const entries = build(imported([timed('B0B', '2026-12-02'), timed('B0B', '2026-12-01'), timed('B0A', '2026-12-01')]));

        assert.deepEqual(entries.map(entry => entry.entryId), ['B0A:day:2026-12-01', 'B0B:day:2026-12-01', 'B0B:day:2026-12-02']);
    });
});

describe('buildSessionHistory: 読んだ時間の記録がないセッション（R-過去-6）', () => {
    test('読んだ時間を 1 度も記録していない端末のセッションは、「読んだ」履歴にする。読んだ時間は null', () => {
        const [entry] = build(imported([untimed('B0A', '2019-05-03')]));

        assert.deepEqual([entry.kind, entry.readingMillis], ['read', null]);
    });

    test('端末が分からないセッションも、「読んだ」履歴にする', () => {
        assert.equal(build(imported([untimed('B0A', '2019-05-03', { deviceId: null })]))[0].kind, 'read');
    });

    test('端末が読んだ時間を記録し始めるより前のセッションは「読んだ」、後のセッションは「開いた」だけの履歴にする', () => {
        const entries = build(imported([
            untimed('B0A', '2022-12-01', { deviceId: TIMING_DEVICE }),
            timed('B0B', '2023-03-03'),
            untimed('B0C', '2023-03-04', { deviceId: TIMING_DEVICE })
        ]));

        assert.deepEqual(entries.map(entry => [entry.asin, entry.kind]), [['B0A', 'read'], ['B0B', 'read'], ['B0C', 'opened']]);
    });

    test('ほかの端末が読んだ時間を記録していても、記録しない端末のセッションは「読んだ」履歴にする', () => {
        const entries = build(imported([timed('B0B', '2023-03-03'), untimed('B0A', '2023-03-04')]));

        assert.equal(entries.find(entry => entry.asin === 'B0A').kind, 'read');
    });

    test('読んだ時間が 0 のセッションは、「開いた」だけの履歴にする。読んだ時間は、記録がないのとは区別して、0 で持つ', () => {
        const [entry] = build(imported([timed('B0A', '2026-12-01', { minutes: 0 })]));

        assert.deepEqual([entry.kind, entry.readingMillis], ['opened', 0]);
    });

    test('読んだ時間を 0 と記録した端末は、読んだ時間を記録し始めたものとして、その後の記録のないセッションを「開いた」にする', () => {
        const entries = build(imported([timed('B0A', '2023-03-03', { minutes: 0 }), untimed('B0B', '2023-03-04', { deviceId: TIMING_DEVICE })]));

        assert.deepEqual(entries.map(entry => entry.kind), ['opened', 'opened']);
    });

    test('同じ日に、開いただけのセッションと、読んだ時間のあるセッションがあれば、「読んだ」履歴にする', () => {
        const entries = build(imported([untimed('B0A', '2026-12-01', { deviceId: TIMING_DEVICE }), timed('B0A', '2026-12-01')]));

        assert.deepEqual(entries.map(entry => [entry.kind, entry.readingMillis]), [['read', 20 * MINUTE_MS]]);
    });
});

describe('buildSessionHistory: 複数の取り込み（R-過去-2）', () => {
    test('同じセッションが複数の取り込みにあっても、1 つに数える', () => {
        const older = imported([timed('B0A', '2026-12-01')], { captureId: 'aaaaaaaa', fetchedAt: '2026-12-31T03:00:00.000Z' });
        const newer = imported([timed('B0A', '2026-12-01'), timed('B0A', '2027-01-05')], { captureId: 'bbbbbbbb', fetchedAt: '2027-06-01T03:00:00.000Z' });

        const entries = build(newer, older);

        assert.deepEqual(entries.map(entry => [entry.entryId, entry.readingMillis]),
            [['B0A:day:2026-12-01', 20 * MINUTE_MS], ['B0A:day:2027-01-05', 20 * MINUTE_MS]]);
    });

    test('同じ本の、終わりの日時が違うセッションは、同じ日でも、別のセッションとして、読んだ時間を合計する', () => {
        const entries = build(imported([
            timed('B0A', '2026-12-01', { from: '20:00', to: '20:10', minutes: 5 }),
            timed('B0A', '2026-12-01', { from: '21:00', to: '21:10', minutes: 7 })
        ]));

        assert.deepEqual(entries.map(entry => entry.readingMillis), [12 * MINUTE_MS]);
    });

    test('同じセッションの中身が、取り込みによって違えば、新しい取り込みのものを使う', () => {
        const older = imported([timed('B0A', '2026-12-01', { minutes: 5 })], { captureId: 'aaaaaaaa', fetchedAt: '2026-12-31T03:00:00.000Z' });
        const newer = imported([timed('B0A', '2026-12-01', { minutes: 9 })], { captureId: 'bbbbbbbb', fetchedAt: '2027-06-01T03:00:00.000Z' });

        assert.deepEqual(build(newer, older).map(entry => entry.readingMillis), [9 * MINUTE_MS]);
    });

    test('取り込みが 1 つもなければ、履歴は空になる', () => {
        assert.deepEqual(build(), []);
    });
});

describe('セッションからの履歴への、手での直し（R-過去-7）', () => {
    const context = { updatedAt: new Date('2027-01-03T02:10:00.000Z'), toLocalDay: toJstDay };

    test('読了を付けた直しと、取り消した直しが、履歴の ID で重なる', () => {
        const entries = build(imported([timed('B0A', '2026-12-01'), timed('B0B', '2026-12-01')]));
        const corrections = {
            [entries[0].entryId]: reviseReadingCorrection(entries[0], null, { finished: true }, context),
            [entries[1].entryId]: reviseReadingCorrection(entries[1], null, { dismissed: true }, context)
        };

        const corrected = applyReadingCorrections(entries, corrections, toJstDay);

        assert.deepEqual(corrected.entries.map(entry => [entry.asin, entry.finished]), [['B0A', 'manual']]);
        assert.deepEqual(corrected.dismissedEntries.map(entry => entry.asin), ['B0B']);
        assert.deepEqual(corrected.unmatchedCorrections, []);
    });

    test('日付をまたぐセッションの履歴でも、選べる日付は、その履歴の日だけ。次の日には動かせない（R-過去-4）', () => {
        const session = { ...timed('B0A', '2026-12-01', { from: '23:30' }), endedAt: jst('2026-12-02', '02:00') };
        const [entry] = build(imported([session]));

        assert.deepEqual(listCorrectableDays(entry, toJstDay), ['2026-12-01']);
        assert.throws(() => reviseReadingCorrection(entry, null, { day: '2026-12-02' }, context), ReadingDayOutOfPeriodError);
    });

    test('取り込み直しても、履歴の ID は変わらず、直しは外れない', () => {
        const first = build(imported([timed('B0A', '2026-12-01')], { captureId: 'aaaaaaaa' }));
        const corrections = { [first[0].entryId]: reviseReadingCorrection(first[0], null, { finished: true }, context) };

        const again = build(imported([timed('B0A', '2026-12-01')], { captureId: 'bbbbbbbb', fetchedAt: '2027-06-01T03:00:00.000Z' }));

        assert.deepEqual(applyReadingCorrections(again, corrections, toJstDay).unmatchedCorrections, []);
    });
});

describe('findSessionTitleOrNull（R-過去-10）', () => {
    test('取り込みにあった題名を返す。複数の取り込みにあれば、新しい取り込みのもの。なければ null', () => {
        const older = imported([], { captureId: 'aaaaaaaa', fetchedAt: '2026-12-31T03:00:00.000Z', titles: { B0A: '古い題名', B0B: '本 B' } });
        const newer = imported([], { captureId: 'bbbbbbbb', fetchedAt: '2027-06-01T03:00:00.000Z', titles: { B0A: '新しい題名' } });

        assert.equal(findSessionTitleOrNull([newer, older], 'B0A'), '新しい題名');
        assert.equal(findSessionTitleOrNull([newer, older], 'B0B'), '本 B');
        assert.equal(findSessionTitleOrNull([newer, older], 'B0C'), null);
        assert.equal(findSessionTitleOrNull([newer, older], 'toString'), null);
    });
});
