// 読書の履歴の、手での直し（js/domain/reading-corrections.js と、ユーザーデータへの保存）のテスト
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { InvalidReadingCorrectionError, InvalidUserDataError, ReadingDayOutOfPeriodError } from '../js/domain/errors.js';
import { parseLibraryFile, serializeLibraryFile } from '../js/domain/library-file.js';
import { applyReadingCorrections, readStoredReadingCorrections, reviseReadingCorrection } from '../js/domain/reading-corrections.js';
import {
    createDefaultUserData, createUserDataFromLibraryFile, getReadingCorrections, readStoredUserData, removeReadingCorrection, setReadingCorrection
} from '../js/domain/user-data.js';

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const toJstDay = date => new Date(date.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);
const UPDATED_AT = new Date('2027-01-03T02:10:00.000Z');
const CONTEXT = { updatedAt: UPDATED_AT, toLocalDay: toJstDay };

/**
 * 12/25 の 0 時 30 分から 12/29 の 0 時 30 分（日本時間）までの期間の、日付が決まっていない履歴を作る。
 * @param {Partial<import('../js/domain/reading-history.js').ReadingEntry>} [overrides]
 */
function entry(overrides = {}) {
    return {
        entryId: 'B0A:aaaaaaaa:bbbbbbbb', asin: 'B0A', basis: 'positions', kind: 'read', isManga: true,
        periodStartedAt: '2026-12-24T15:30:00.000Z', periodEndedAt: '2026-12-28T15:30:00.000Z',
        candidateDays: ['2026-12-26', '2026-12-28'], day: null, daySource: 'auto', fromPosition: 10, toPosition: 200, readingMillis: null, finished: 'estimated',
        ...overrides
    };
}

describe('reviseReadingCorrection', () => {
    test('変えたい項目だけを、今の直しに重ね、直した日時を入れる', () => {
        const first = reviseReadingCorrection(entry(), null, { day: '2026-12-26' }, CONTEXT);
        const second = reviseReadingCorrection(entry(), first, { finished: false }, { ...CONTEXT, updatedAt: new Date('2027-01-04T00:00:00.000Z') });

        assert.deepEqual(first, { day: '2026-12-26', finished: null, dismissed: false, updatedAt: '2027-01-03T02:10:00.000Z' });
        assert.deepEqual(second, { day: '2026-12-26', finished: false, dismissed: false, updatedAt: '2027-01-04T00:00:00.000Z' });
    });

    test('日付は、読んだ日の候補でなくても、履歴の期間にかかる日付なら選べる（R-直し-1）', () => {
        assert.equal(reviseReadingCorrection(entry(), null, { day: '2026-12-27' }, CONTEXT).day, '2026-12-27');
    });

    for (const day of ['2026-12-24', '2026-12-29']) {
        test(`期間にかからない日付（${day}）は、選べる期間を伝える例外で断る`, () => {
            assert.throws(() => reviseReadingCorrection(entry(), null, { day }, CONTEXT), error => {
                assert.ok(error instanceof ReadingDayOutOfPeriodError);
                assert.match(error.message, /2026-12-25〜2026-12-28/);
                return true;
            });
        });
    }

    test('day と finished に null を渡すと、決まりで決めた結果に戻す直しになる', () => {
        const current = { day: '2026-12-26', finished: true, dismissed: false, updatedAt: '2027-01-01T00:00:00.000Z' };

        const revised = reviseReadingCorrection(entry(), current, { day: null, finished: null }, CONTEXT);

        assert.deepEqual(revised, { day: null, finished: null, dismissed: false, updatedAt: '2027-01-03T02:10:00.000Z' });
    });

    test('今の直しの日付が、期間にかからなくなっていても、直せる。そのとき、履歴に重なっていなかった今の直しは、どの項目も引き継がない', () => {
        const stale = { day: '2026-12-31', finished: true, dismissed: true, updatedAt: '2027-01-01T00:00:00.000Z' };

        const revised = reviseReadingCorrection(entry(), stale, { finished: false }, CONTEXT);

        assert.deepEqual(revised, { day: null, finished: false, dismissed: false, updatedAt: '2027-01-03T02:10:00.000Z' });
    });
});

describe('applyReadingCorrections（R-直し-2）', () => {
    const correction = changes => ({ day: null, finished: null, dismissed: false, updatedAt: UPDATED_AT.toISOString(), ...changes });

    test('直しがなければ、履歴をそのまま返す', () => {
        assert.deepEqual(applyReadingCorrections([entry()], {}, toJstDay), { entries: [entry()], dismissedEntries: [], unmatchedCorrections: [] });
    });

    test('手で決めた日付を重ね、手で決めたことが分かるようにする', () => {
        const { entries } = applyReadingCorrections([entry()], { 'B0A:aaaaaaaa:bbbbbbbb': correction({ day: '2026-12-27' }) }, toJstDay);

        assert.deepEqual([entries[0].day, entries[0].daySource, entries[0].finished], ['2026-12-27', 'manual', 'estimated']);
    });

    test('手で付けた読了は manual に、手で外した読了は、推定が付いていても、なしにする', () => {
        const attach = applyReadingCorrections([entry({ finished: null })], { 'B0A:aaaaaaaa:bbbbbbbb': correction({ finished: true }) }, toJstDay);
        const detach = applyReadingCorrections([entry()], { 'B0A:aaaaaaaa:bbbbbbbb': correction({ finished: false }) }, toJstDay);

        assert.equal(attach.entries[0].finished, 'manual');
        assert.equal(detach.entries[0].finished, null);
        assert.equal(detach.entries[0].daySource, 'auto');
    });

    test('取り消した履歴は、履歴の並びから外して、別に返す', () => {
        const other = entry({ entryId: 'B0B:aaaaaaaa:bbbbbbbb', asin: 'B0B' });

        const result = applyReadingCorrections([entry(), other], { 'B0A:aaaaaaaa:bbbbbbbb': correction({ dismissed: true }) }, toJstDay);

        assert.deepEqual(result.entries.map(candidate => candidate.asin), ['B0B']);
        assert.deepEqual(result.dismissedEntries.map(candidate => candidate.asin), ['B0A']);
    });

    test('指す履歴がない直しは、重ねずに、当てはまらない直しとして返す（R-直し-3）', () => {
        const orphan = correction({ day: '2026-12-20' });

        const result = applyReadingCorrections([entry()], { 'B0A:aaaaaaaa:cccccccc': orphan }, toJstDay);

        assert.deepEqual(result.entries, [entry()]);
        assert.deepEqual(result.unmatchedCorrections, [{ entryId: 'B0A:aaaaaaaa:cccccccc', correction: orphan }]);
    });

    test('決めた日付が、履歴の期間に入らなくなった直しは、読了や取り消しも含めて重ねずに、当てはまらない直しとして返す', () => {
        const outdated = correction({ day: '2026-12-29', finished: true, dismissed: true });

        const result = applyReadingCorrections([entry()], { 'B0A:aaaaaaaa:bbbbbbbb': outdated }, toJstDay);

        assert.deepEqual(result.entries, [entry()]);
        assert.deepEqual(result.dismissedEntries, []);
        assert.deepEqual(result.unmatchedCorrections.map(unmatched => unmatched.entryId), ['B0A:aaaaaaaa:bbbbbbbb']);
    });
});

describe('readStoredReadingCorrections', () => {
    const valid = { day: '2026-12-29', finished: true, dismissed: false, updatedAt: '2027-01-03T02:10:00.000Z' };

    test('セッションからの履歴の ID（本と日付）の直しを、受け付ける。日付の形でない ID は、受け付けない', () => {
        const correction = { day: null, finished: true, dismissed: false, updatedAt: '2027-01-03T02:10:00.000Z' };

        assert.deepEqual(readStoredReadingCorrections({ 'B0A:day:2026-12-01': correction }), { 'B0A:day:2026-12-01': correction });
        assert.throws(() => readStoredReadingCorrections({ 'B0A:day:きのう': correction }), InvalidReadingCorrectionError);
    });

    test('決められた形の直しを、そのまま返す', () => {
        const stored = { 'B0AAAAAAAA:9b20d4f7:3f9a1c2e': valid, 'B0B:9b20d4f7:3f9a1c2e': { ...valid, day: null, finished: null } };

        assert.deepEqual(readStoredReadingCorrections(stored), stored);
    });

    for (const [problem, stored] of [
        ['全体がオブジェクトでない', []],
        ['履歴の ID の形が違う', { 'B0A:xyz': valid }],
        ['直しがオブジェクトでない', { 'B0A:aaaaaaaa:bbbbbbbb': 'x' }],
        ['day が日付でない', { 'B0A:aaaaaaaa:bbbbbbbb': { ...valid, day: '12/29' } }],
        ['finished が真偽の値でない', { 'B0A:aaaaaaaa:bbbbbbbb': { ...valid, finished: 'yes' } }],
        ['dismissed がない', { 'B0A:aaaaaaaa:bbbbbbbb': { day: null, finished: null, updatedAt: valid.updatedAt } }],
        ['updatedAt が日時でない', { 'B0A:aaaaaaaa:bbbbbbbb': { ...valid, updatedAt: 'きのう' } }]
    ]) {
        test(`${problem}ときは、InvalidReadingCorrectionError を投げる`, () => {
            assert.throws(() => readStoredReadingCorrections(stored), InvalidReadingCorrectionError);
        });
    }
});

describe('ユーザーデータの、読書の履歴の直し', () => {
    const correction = { day: '2026-12-26', finished: null, dismissed: false, updatedAt: UPDATED_AT.toISOString() };
    const ENTRY_ID = 'B0A:aaaaaaaa:bbbbbbbb';

    test('直しを足し、置き換え、消せる。元のユーザーデータは書き換えない', () => {
        const empty = createDefaultUserData(UPDATED_AT);

        const added = setReadingCorrection(empty, ENTRY_ID, correction);
        const replaced = setReadingCorrection(added, ENTRY_ID, { ...correction, dismissed: true });
        const removed = removeReadingCorrection(replaced, ENTRY_ID);

        assert.deepEqual(getReadingCorrections(empty), {});
        assert.deepEqual(getReadingCorrections(added), { [ENTRY_ID]: correction });
        assert.equal(getReadingCorrections(replaced)[ENTRY_ID].dismissed, true);
        assert.deepEqual(getReadingCorrections(removed), {});
        assert.equal(removeReadingCorrection(empty, ENTRY_ID), empty);
    });

    test('決められた形でない直しは、保存せずに、例外で断る', () => {
        assert.throws(() => setReadingCorrection(createDefaultUserData(UPDATED_AT), ENTRY_ID, { ...correction, day: 'あした' }), InvalidReadingCorrectionError);
    });

    test('保存されていたユーザーデータの直しを読む。項目がなければ、ないままにする', () => {
        assert.deepEqual(getReadingCorrections(readStoredUserData({ readingCorrections: { [ENTRY_ID]: correction } })), { [ENTRY_ID]: correction });
        assert.equal(Object.hasOwn(readStoredUserData({}), 'readingCorrections'), false);
    });

    test('保存されていた直しの形が違えば、ユーザーデータの読み込みの失敗（InvalidUserDataError）にする', () => {
        assert.throws(() => readStoredUserData({ readingCorrections: { [ENTRY_ID]: { day: 1 } } }), error => {
            assert.ok(error instanceof InvalidUserDataError);
            assert.match(error.message, /readingCorrections/);
            return true;
        });
    });

    test('直しは、蔵書ファイルへの書き出しに入り、読み込みで戻る', () => {
        const content = {
            books: [], notes: {}, bookshelves: [], bookOrder: {}, seriesOverrides: {}, settings: {},
            bookshelfAutoAssign: { rules: [], assignments: {}, exclusions: {} }, readingCorrections: { [ENTRY_ID]: correction }
        };

        const file = JSON.parse(JSON.stringify(serializeLibraryFile(content, UPDATED_AT)));
        const restored = createUserDataFromLibraryFile(parseLibraryFile(file), UPDATED_AT);

        assert.deepEqual(getReadingCorrections(restored), { [ENTRY_ID]: correction });
    });
});
