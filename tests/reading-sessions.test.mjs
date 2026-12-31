import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { InvalidReadingLogFileError } from '../js/domain/errors.js';
import { parseReadingLogFile } from '../js/domain/reading-log-file.js';
import { buildReadingLogFileName, findReadingLogFileKindOrNull } from '../js/domain/reading-log.js';
import { createSessionImport, parseSessionImport } from '../js/domain/reading-sessions.js';

const CAPTURE = { captureId: '3f9a1c2e', fetchedAt: new Date('2026-12-31T03:00:02.345Z') };
const FILE_NAME = '20261231T030002Z-3f9a1c2e.sessions.json';
const TIMED = {
    asin: 'B0A', startedAt: '2026-12-01T10:00:00.000Z', endedAt: '2026-12-01T10:30:00.000Z', readingMillis: 1500000,
    deviceId: 'aaaaaaaaaaaa', deviceFamily: 'Kindle for PC'
};
const UNTIMED = { asin: 'B0B', startedAt: null, endedAt: '2019-05-01T10:30:00.000Z', readingMillis: null, deviceId: null, deviceFamily: null };

/**
 * @param {Object} [overrides] - 記録の項目のうち、変えるもの
 * @returns {Object} JSON として読んだ、読書のセッションの記録
 */
function stored(overrides = {}) {
    return { ...JSON.parse(JSON.stringify(createSessionImport(CAPTURE, [TIMED, UNTIMED], { B0A: '本 A' }))), ...overrides };
}

describe('読書のセッションの記録のファイルの名前（R-過去-1）', () => {
    test('名前は、控えと同じ形で、種類が sessions になる', () => {
        assert.equal(buildReadingLogFileName('sessions', CAPTURE.fetchedAt.toISOString(), CAPTURE.captureId), FILE_NAME);
        assert.equal(findReadingLogFileKindOrNull(FILE_NAME), 'sessions');
    });
});

describe('createSessionImport と parseSessionImport', () => {
    test('作った記録は、書いて読み直しても、同じ中身になる。取り出した日時は、秒に切りそろえる', () => {
        const created = createSessionImport(CAPTURE, [TIMED, UNTIMED], { B0A: '本 A' });

        assert.equal(created.fetchedAt, '2026-12-31T03:00:02.000Z');
        assert.deepEqual(parseSessionImport(JSON.parse(JSON.stringify(created)), FILE_NAME), created);
    });

    test('読んだ時間・始まりの日時・端末は、記録がなければ null で持てる', () => {
        const parsed = parseSessionImport(stored(), FILE_NAME);

        assert.deepEqual(parsed.sessions[1], UNTIMED);
    });

    test('知らない項目は、読んだ結果に入れない', () => {
        const parsed = parseSessionImport(stored({ sessions: [{ ...TIMED, serial: 'G000' }] }), FILE_NAME);

        assert.deepEqual(parsed.sessions, [TIMED]);
    });

    const invalidCases = [
        ['知らない版', { formatVersion: 2 }],
        ['sessions が配列でない', { sessions: {} }],
        ['asin が空', { sessions: [{ ...TIMED, asin: '' }] }],
        ['終わりの日時がない', { sessions: [{ ...TIMED, endedAt: null }] }],
        ['始まりの日時が、日時として読めない', { sessions: [{ ...TIMED, startedAt: 'きのう' }] }],
        ['読んだ時間が負', { sessions: [{ ...TIMED, readingMillis: -1 }] }],
        ['読んだ時間が整数でない', { sessions: [{ ...TIMED, readingMillis: 1.5 }] }],
        ['端末を見分ける名前が文字列でない', { sessions: [{ ...TIMED, deviceId: 12 }] }],
        ['titles がオブジェクトでない', { titles: [] }],
        ['題名が文字列でない', { titles: { B0A: null } }]
    ];
    for (const [label, overrides] of invalidCases) {
        test(`${label}ときは、読まずに、ファイルの名前を持つ例外にする（R-過去-12）`, () => {
            assert.throws(() => parseSessionImport(stored(overrides), FILE_NAME), error => {
                assert.ok(error instanceof InvalidReadingLogFileError);
                assert.match(error.message, new RegExp(`^${FILE_NAME}: `));
                return true;
            });
        });
    }

    test('ファイルの名前と、中身の取り込みの ID が合わなければ、例外にする', () => {
        assert.throws(() => parseSessionImport(stored({ captureId: 'ffffffff' }), FILE_NAME), InvalidReadingLogFileError);
    });
});

describe('parseReadingLogFile', () => {
    test('名前の種類に合う形として読み、種類と中身を返す', () => {
        const file = parseReadingLogFile(stored(), FILE_NAME);

        assert.equal(file.kind, 'sessions');
        assert.deepEqual(file.content.sessions, [TIMED, UNTIMED]);
    });

    test('読書のセッションの記録を、控えの名前で読むと、形の誤りになる', () => {
        assert.throws(() => parseReadingLogFile(stored(), '20261231T030002Z-3f9a1c2e.snapshot.json'), InvalidReadingLogFileError);
    });

    test('控えのフォルダに置くファイルの形でない名前は、受け付けない', () => {
        assert.throws(() => parseReadingLogFile(stored(), 'memo.json'), TypeError);
    });
});
