// 控えの受け取り、履歴の組み立ての入口、取得についての知らせのテスト
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchReadingFetchStatusOrNull } from '../js/adapters/data-file-source.js';
import { DataFileReadError } from '../js/adapters/errors.js';
import { requestReadingFetch } from '../js/adapters/kindle-fetch-client.js';
import { toLocalDay } from '../js/adapters/local-day.js';
import { fetchReadingLogOrNull } from '../js/adapters/reading-log-client.js';
import { ReadingDayOutOfPeriodError } from '../js/domain/errors.js';
import { createLibrary } from '../js/domain/library.js';
import { createSessionImport } from '../js/domain/reading-sessions.js';
import { getReadingCorrections } from '../js/domain/user-data.js';
import { LibrarySession } from '../js/usecases/library-session.js';
import { describeFetchedReadingOrNull, describeReadingFetchState } from '../js/usecases/reading-fetch-report.js';
import { assembleReadingHistory, correctReadingEntry } from '../js/usecases/reading-history.js';

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const toJstDay = date => new Date(date.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);
const jst = (day, time = '00:30') => new Date(`${day}T${time}:00+09:00`).toISOString();

/**
 * @param {string} captureId
 * @param {string} fetchedAt
 * @param {Object<string, number>} positions - asin から、位置。どれも漫画とする
 */
function snapshot(captureId, fetchedAt, positions) {
    return {
        formatVersion: 1, captureId, fetchedAt, positionsReadAt: fetchedAt, listOrder: Object.keys(positions),
        books: Object.entries(positions).map(([asin, position]) => ({ asin, isManga: true, position, endPosition: null }))
    };
}

/** ファイルの名前を、控えの中身から作る */
const fileName = (capture, kind) => `${capture.fetchedAt.replace(/[-:]|\.\d+/g, '')}-${capture.captureId}.${kind}.json`;

/**
 * 決まった応答を返す、fetch の代わりの関数を作る。
 * @param {number} status
 * @param {Object} payload
 */
function createFetch(status, payload) {
    const fetchFunction = async (url, init) => {
        fetchFunction.requests.push({ url, init });
        return new Response(JSON.stringify(payload), { status });
    };
    fetchFunction.requests = [];
    return fetchFunction;
}

/**
 * @param {Object[]} books - 蔵書の本
 * @param {Object} [userData]
 */
function createSession(books, userData = {}) {
    const repository = { saved: [], load: async () => ({ library: null, userData: null }), save: async saved => { repository.saved.push(saved); } };
    const session = new LibrarySession(repository, {
        library: createLibrary(books, null), userData: { bookshelves: [], notes: {}, seriesOverrides: {}, ...userData }
    });
    return { session, repository };
}

describe('fetchReadingLogOrNull', () => {
    const first = snapshot('aaaaaaaa', jst('2026-12-28'), { B0A: 10 });
    const followup = { formatVersion: 1, captureId: 'aaaaaaaa', fetchedAt: first.fetchedAt, orderAfterFetch: null, daysRead: null };

    test('控えと、取得の後の記録を、名前の形で分けて読み、控えでない名前も返す', async () => {
        const fetchFunction = createFetch(200, {
            files: [{ name: fileName(first, 'snapshot'), text: JSON.stringify(first) }, { name: fileName(first, 'followup'), text: JSON.stringify(followup) }],
            otherNames: ['memo.txt']
        });

        const log = await fetchReadingLogOrNull(fetchFunction);

        assert.deepEqual(log, { snapshots: [first], followups: [followup], sessionImports: [], otherNames: ['memo.txt'] });
        assert.equal(fetchFunction.requests[0].url, 'api/reading-log');
        assert.equal(fetchFunction.requests[0].init.method, 'GET');
    });

    test('読書のセッションの記録を、控えとは別に読む（R-過去-8）', async () => {
        const sessionImport = createSessionImport({ captureId: 'dddddddd', fetchedAt: new Date('2026-12-31T03:00:00.000Z') }, [
            { asin: 'B0A', startedAt: null, endedAt: '2019-05-03T12:30:00.000Z', readingMillis: null, deviceId: null, deviceFamily: null }
        ], { B0A: '本 A' });
        const fetchFunction = createFetch(200, {
            files: [
                { name: fileName(first, 'snapshot'), text: JSON.stringify(first) },
                { name: fileName(sessionImport, 'sessions'), text: JSON.stringify(sessionImport) }
            ],
            otherNames: []
        });

        const log = await fetchReadingLogOrNull(fetchFunction);

        assert.deepEqual(log, { snapshots: [first], followups: [], sessionImports: [sessionImport], otherNames: [] });
    });

    test('読書のセッションの記録を読めないときも、読めたものだけを返さずに、そのファイルの名前を持つ例外を投げる（R-過去-12）', async () => {
        const brokenName = '20261231T030000Z-dddddddd.sessions.json';
        const fetchFunction = createFetch(200, {
            files: [{ name: fileName(first, 'snapshot'), text: JSON.stringify(first) }, { name: brokenName, text: JSON.stringify({ formatVersion: 1 }) }],
            otherNames: []
        });

        await assert.rejects(fetchReadingLogOrNull(fetchFunction), error => error instanceof DataFileReadError && error.message.includes(brokenName));
    });

    test('控えのフォルダがなければ（1 度も取得していなければ）、null を返す', async () => {
        const fetchFunction = createFetch(404, { error: { code: 'reading_log_not_found', message: '控えのフォルダがありません' } });

        assert.equal(await fetchReadingLogOrNull(fetchFunction), null);
    });

    test('サーバーが、ほかの失敗を返したら、理由を持つ DataFileReadError を投げる', async () => {
        const fetchFunction = createFetch(500, { error: { code: 'reading_log_error', message: '控えのフォルダを読めません' } });

        await assert.rejects(fetchReadingLogOrNull(fetchFunction), error => error instanceof DataFileReadError && /控えのフォルダを読めません/.test(error.message));
    });

    test('読めないファイルが 1 つでもあれば、読めたものだけを返さずに、読めないファイルの名前をすべて持つ例外を投げる（R-失敗-5）', async () => {
        const brokenName = '20261229T153000Z-bbbbbbbb.snapshot.json';
        const mismatchedName = '20261230T153000Z-cccccccc.followup.json';
        const fetchFunction = createFetch(200, {
            files: [
                { name: fileName(first, 'snapshot'), text: JSON.stringify(first) },
                { name: brokenName, text: '{' },
                { name: mismatchedName, text: JSON.stringify(followup) }
            ],
            otherNames: []
        });

        await assert.rejects(fetchReadingLogOrNull(fetchFunction), error => {
            assert.ok(error instanceof DataFileReadError);
            assert.ok(error.message.includes(brokenName) && error.message.includes(mismatchedName));
            return true;
        });
    });

    test('応答が、決められた形でなければ、DataFileReadError を投げる', async () => {
        await assert.rejects(fetchReadingLogOrNull(createFetch(200, { files: [{ name: 'x' }] })), DataFileReadError);
    });
});

describe('requestReadingFetch と fetchReadingFetchStatusOrNull', () => {
    test('読書の記録の取得は、api/reading-fetch へ、空のオブジェクトを POST して、結果を返す（R-即時-1）', async () => {
        const fetchFunction = createFetch(200, { succeeded: true, startedAt: '2026-12-01T04:00:00.123+00:00' });

        const outcome = await requestReadingFetch(fetchFunction);

        assert.deepEqual(outcome, { succeeded: true, startedAt: new Date('2026-12-01T04:00:00.123+00:00') });
        assert.equal(fetchFunction.requests[0].url, 'api/reading-fetch');
        assert.equal(fetchFunction.requests[0].init.method, 'POST');
        assert.deepEqual(JSON.parse(fetchFunction.requests[0].init.body), {});
    });

    test('取得の結果の記録を、キャッシュを使わずに読む。なければ null、形が違えば、場所を含む DataFileReadError', async t => {
        const status = { attemptedAt: jst('2026-12-29'), captureId: 'aaaaaaaa', succeeded: true, bookCount: 3, errorMessage: null, notices: [] };
        const responses = [{ status: 200, body: JSON.stringify(status) }, { status: 404, body: '' }, { status: 200, body: '{"succeeded":true}' }];
        const calls = [];
        t.mock.method(globalThis, 'fetch', async (url, options) => {
            calls.push([url, options]);
            const { status: code, body } = responses.shift();
            return new Response(body, { status: code });
        });

        assert.deepEqual(await fetchReadingFetchStatusOrNull(), status);
        assert.equal(await fetchReadingFetchStatusOrNull(), null);
        await assert.rejects(fetchReadingFetchStatusOrNull(), error => error instanceof DataFileReadError && error.message.includes('data/reading-fetch-status.json'));
        assert.deepEqual(calls[0], ['data/reading-fetch-status.json', { cache: 'no-store' }]);
    });

    test('toLocalDay は、その PC の時刻での日付を、YYYY-MM-DD で返す', () => {
        assert.equal(toLocalDay(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
        assert.equal(toLocalDay(new Date(2026, 11, 31, 0, 0)), '2026-12-31');
    });
});

describe('assembleReadingHistory と correctReadingEntry', () => {
    const log = {
        snapshots: [
            snapshot('aaaaaaaa', jst('2026-12-26'), { B0V1: 10, B0V2: 1 }),
            snapshot('bbbbbbbb', jst('2026-12-27'), { B0V1: 200, B0V2: 1 }),
            snapshot('cccccccc', jst('2026-12-28'), { B0NEW: 90, B0V1: 200, B0V2: 180 })
        ],
        followups: [],
        sessionImports: [],
        otherNames: []
    };
    const books = [
        { bookId: 'B0V1', title: '冒険譚 1', authors: '著者A', source: 'kindle_import' },
        { bookId: 'B0V2', title: '冒険譚 2', authors: '著者A', source: 'kindle_import' }
    ];
    const sources = overrides => ({
        fetchKindleBooksOrNull: async () => [{ bookId: 'B0NEW', acquiredTime: Date.parse(jst('2026-12-27', '20:00')) }],
        toLocalDay: toJstDay,
        ...overrides
    });
    const context = { updatedAt: new Date('2027-01-03T02:10:00.000Z'), toLocalDay: toJstDay };

    test('取得した本の一覧の買った日時と、蔵書のシリーズと巻数を合わせて、履歴を組み立てる', async () => {
        const { session } = createSession(books);

        const history = await assembleReadingHistory(log, sources(), session);

        const summary = history.entries.map(entry => [entry.asin, entry.fromPosition, entry.toPosition, entry.finished]);
        assert.deepEqual(summary, [['B0V1', 10, 200, 'estimated'], ['B0NEW', 1, 90, null], ['B0V2', 1, 180, null]]);
    });

    test('読書のセッションの記録からの履歴を、控えからの履歴と、期間の終わりの古い順に、1 つの並びにする。直しも重なる（R-過去-8）', async () => {
        const session = (asin, day) => (
            { asin, startedAt: jst(day, '21:00'), endedAt: jst(day, '21:30'), readingMillis: 600000, deviceId: null, deviceFamily: null }
        );
        const sessionImports = [createSessionImport(
            { captureId: 'dddddddd', fetchedAt: new Date('2026-12-31T03:00:00.000Z') }, [session('B0V2', '2026-12-27'), session('B0OLD', '2019-05-03')], {}
        )];
        const { session: librarySession } = createSession(books, {
            readingCorrections: { 'B0OLD:day:2019-05-03': { day: null, finished: true, dismissed: false, updatedAt: '2027-01-03T02:10:00.000Z' } }
        });

        const history = await assembleReadingHistory({ ...log, sessionImports }, sources(), librarySession);

        assert.deepEqual(history.entries.map(entry => [entry.asin, entry.basis, entry.day, entry.finished]), [
            ['B0OLD', 'sessions', '2019-05-03', 'manual'],
            ['B0V1', 'positions', '2026-12-26', 'estimated'],
            ['B0V2', 'sessions', '2026-12-27', null],
            ['B0NEW', 'positions', '2026-12-27', null],
            ['B0V2', 'positions', '2026-12-27', null]
        ]);
        assert.deepEqual(history.unmatchedCorrections, []);
    });

    test('取得した本の一覧がなければ、買った日時が分からないものとして組み立てる', async () => {
        const { session } = createSession(books);

        const history = await assembleReadingHistory(log, sources({ fetchKindleBooksOrNull: async () => null }), session);

        assert.deepEqual(history.entries.find(entry => entry.asin === 'B0NEW').fromPosition, null);
    });

    test('取得した本の一覧を読めなければ、空の一覧で組み立てずに、その例外で拒否する', async () => {
        const { session } = createSession(books);
        const failure = new DataFileReadError('data/kindle.json を読めません');

        await assert.rejects(assembleReadingHistory(log, sources({ fetchKindleBooksOrNull: async () => { throw failure; } }), session),
            error => error === failure);
    });

    test('手での直しを保存すると、次に組み立てた履歴に重なる。期間の外の日付は、保存せずに断る（R-直し-1、R-直し-2）', async () => {
        const { session, repository } = createSession(books);
        const [entry] = (await assembleReadingHistory(log, sources(), session)).entries;

        await correctReadingEntry(session, entry, { finished: false }, context);
        await correctReadingEntry(session, entry, { dismissed: true }, context);
        await assert.rejects(correctReadingEntry(session, entry, { day: '2026-12-30' }, context), ReadingDayOutOfPeriodError);

        assert.deepEqual(getReadingCorrections(session.userData)[entry.entryId],
            { day: null, finished: false, dismissed: true, updatedAt: '2027-01-03T02:10:00.000Z' });
        assert.equal(repository.saved.length, 2);
        const history = await assembleReadingHistory(log, sources(), session);
        assert.deepEqual(history.dismissedEntries.map(dismissed => [dismissed.asin, dismissed.finished]), [['B0V1', null]]);
        assert.equal(history.entries.some(remaining => remaining.asin === 'B0V1'), false);
    });

    test('前の直しの保存を待たずに、続けて別の項目を直しても、どちらの直しも残る', async () => {
        const { session } = createSession(books);
        const [entry] = (await assembleReadingHistory(log, sources(), session)).entries;

        await Promise.all([
            correctReadingEntry(session, entry, { finished: true }, context),
            correctReadingEntry(session, entry, { dismissed: true }, context)
        ]);

        const { finished, dismissed } = getReadingCorrections(session.userData)[entry.entryId];
        assert.deepEqual({ finished, dismissed }, { finished: true, dismissed: true });
    });

    test('1 件を直しても、消しても、ほかの履歴への直しと、当てはまらない直しは残る（R-直し-3）', async () => {
        const unmatched = { day: null, finished: true, dismissed: false, updatedAt: '2027-01-01T00:00:00.000Z' };
        const { session, repository } = createSession(books, { readingCorrections: { 'B0GONE:aaaaaaaa:bbbbbbbb': unmatched } });
        const [first, second] = (await assembleReadingHistory(log, sources(), session)).entries;

        await correctReadingEntry(session, first, { dismissed: true }, context);
        await correctReadingEntry(session, second, { finished: true }, context);
        await session.removeReadingCorrection(first.entryId);

        assert.deepEqual(Object.keys(getReadingCorrections(session.userData)).sort(), ['B0GONE:aaaaaaaa:bbbbbbbb', second.entryId].sort());
        assert.equal(repository.saved.length, 3);
        const history = await assembleReadingHistory(log, sources(), session);
        assert.deepEqual(history.unmatchedCorrections.map(({ entryId }) => entryId), ['B0GONE:aaaaaaaa:bbbbbbbb']);
        assert.deepEqual(history.dismissedEntries, []);
        const restored = history.entries.find(candidate => candidate.entryId === first.entryId);
        assert.deepEqual([restored.daySource, restored.finished], ['auto', 'estimated']);
        assert.equal(history.entries.find(candidate => candidate.entryId === second.entryId).finished, 'manual');
    });
});

describe('describeReadingFetchState', () => {
    const NOW = new Date(jst('2026-12-30', '10:00'));
    const formatDateTime = date => `<${toJstDay(date)}>`;
    const succeeded = { attemptedAt: jst('2026-12-30'), captureId: 'cccccccc', succeeded: true, bookCount: 3, errorMessage: null, notices: [] };
    const loaded = (snapshots, otherNames = []) => ({ snapshots, followups: [], sessionImports: [], otherNames });
    const latest = snapshot('cccccccc', jst('2026-12-30'), { B0A: 10 });
    const describe_ = overrides => describeReadingFetchState({
        statusOrNull: succeeded, logOrNull: loaded([latest]), isLogUnreadable: false, now: NOW, formatDateTime, ...overrides
    });

    test('成功していて、知らせることがなければ、何も出さない。記録も控えもなければ、何も出さない', () => {
        assert.deepEqual(describe_({}), []);
        assert.deepEqual(describe_({ statusOrNull: null, logOrNull: null }), []);
    });

    test('最後の取得が失敗していれば、日時と理由を出し、知らせがあれば、成功でも失敗でも出す（R-失敗-4）', () => {
        const failed = { attemptedAt: jst('2026-12-30'), captureId: null, succeeded: false, bookCount: null, errorMessage: 'サインインし直してください', notices: ['保存先へ写せませんでした'] };

        const messages = describe_({ statusOrNull: failed });

        assert.match(messages[0], /読書の記録を取得できませんでした（<2026-12-30>）: サインインし直してください/);
        assert.match(messages[1], /保存先へ写せませんでした/);
        assert.match(describe_({ statusOrNull: { ...succeeded, notices: ['2 冊の位置を読めませんでした'] } })[0], /2 冊の位置を読めませんでした/);
    });

    test('成功の記録があるのに、控えのフォルダがないか、その控えが受け取った中になければ、知らせる（R-失敗-7）', () => {
        const older = snapshot('aaaaaaaa', jst('2026-12-29'), { B0A: 10 });

        assert.match(describe_({ logOrNull: null })[0], /その控えを、アプリから読めません/);
        assert.match(describe_({ logOrNull: loaded([older]) })[0], /その控えを、アプリから読めません/);
    });

    test('いちばん新しい控えが、3 日より前なら、最後に控えた日を知らせる。記録がなくても知らせる（R-失敗-8）', () => {
        const old = snapshot('aaaaaaaa', jst('2026-12-27', '09:59'), { B0A: 10 });
        const recent = snapshot('aaaaaaaa', jst('2026-12-27', '10:01'), { B0A: 10 });

        assert.match(describe_({ statusOrNull: null, logOrNull: loaded([old]) })[0], /最後に控えたのは <2026-12-27> です/);
        assert.deepEqual(describe_({ statusOrNull: null, logOrNull: loaded([recent]) }), []);
    });

    test('控えのフォルダに、控えでないファイルがあれば、読んでいないことを知らせる', () => {
        assert.match(describe_({ logOrNull: loaded([latest], ['memo.txt', 'old']) })[0], /控えでないファイルがあります（読んでいません）: memo\.txt、old/);
    });

    test('控えを読めなかったときは、控えについての知らせ（合わない、抜けている）を出さない', () => {
        assert.deepEqual(describe_({ logOrNull: null, isLogUnreadable: true }), []);
    });
});

describe('describeFetchedReadingOrNull', () => {
    const status = { attemptedAt: jst('2026-12-30'), captureId: 'cccccccc', succeeded: true, bookCount: 2, errorMessage: null, notices: [] };
    const latest = snapshot('cccccccc', jst('2026-12-30'), { B0A: 10, B0B: 20 });
    const entry = (asin, periodEndedAt, fromPosition) => (
        { asin, basis: 'positions', kind: fromPosition === null ? 'opened' : 'read', periodEndedAt, fromPosition }
    );

    test('控えた冊数と、いちばん新しい控えで読み進めていた本の冊数を伝える。開いただけの本と、前の控えの分は数えない（R-即時-2）', () => {
        const entries = [entry('B0A', latest.fetchedAt, 5), entry('B0B', latest.fetchedAt, null), entry('B0C', jst('2026-12-29'), 1)];

        const message = describeFetchedReadingOrNull(status, { snapshots: [latest], followups: [], sessionImports: [], otherNames: [] }, entries);

        assert.match(message, /2 冊の位置を控え、前の控えから読み進めていた本は 1 冊でした/);
    });

    test('同じ日時に終わる、セッションからの履歴は、読み進めていた本に数えない', () => {
        const sessionEntry = { asin: 'B0S', basis: 'sessions', kind: 'read', periodEndedAt: latest.fetchedAt, fromPosition: null };

        const message = describeFetchedReadingOrNull(status, { snapshots: [latest], followups: [], sessionImports: [], otherNames: [] },
            [entry('B0A', latest.fetchedAt, 5), sessionEntry]);

        assert.match(message, /読み進めていた本は 1 冊でした/);
    });

    test('記録の控えが、受け取った中になければ、null を返す', () => {
        assert.equal(describeFetchedReadingOrNull(status, { snapshots: [], followups: [], sessionImports: [], otherNames: [] }, []), null);
    });
});
