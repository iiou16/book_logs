// 読書の履歴を、カレンダーに出す形にまとめる部品（js/domain/reading-calendar.js）のテスト
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { BookshelfNotFoundError } from '../js/domain/errors.js';
import {
    ALL_BOOKS_SELECTION, UNSHELVED_SELECTION, countBooks, createBookshelfMatcher, groupReadingByDay, isReadEntry, listBooksInProgress,
    listUnknownReadDays, selectEntriesInMonth, summarizeReadingMonth
} from '../js/domain/reading-calendar.js';
import { listInsightReadDays, readBookIdOfEntryId } from '../js/domain/reading-history.js';

const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };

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

describe('isReadEntry（R-読書暦-7）', () => {
    test('前の位置がある履歴は、読んだ履歴である', () => {
        assert.equal(isReadEntry(entry()), true);
    });

    test('前の位置がない履歴は、開いただけの履歴である', () => {
        assert.equal(isReadEntry(opened()), false);
    });

    test('セッションからの履歴は、位置がなくても、読んだ履歴か、開いただけの履歴かを、決まりでの分け方で決める', () => {
        const session = { basis: 'sessions', fromPosition: null, toPosition: null, isManga: null };

        assert.equal(isReadEntry(entry({ ...session, kind: 'read' })), true);
        assert.equal(isReadEntry(entry({ ...session, kind: 'opened' })), false);
    });

    test('開いただけの履歴でも、手で読了を付けたものは、読んだ履歴として数える', () => {
        assert.equal(isReadEntry(opened({ finished: 'manual' })), true);
    });
});

describe('groupReadingByDay', () => {
    test('読んだ履歴と、開いただけの履歴を、日ごとに分けて持つ（R-読書暦-1、R-読書暦-7）', () => {
        const read = entry();
        const openedOnly = opened({ asin: 'B0B' });
        const anotherDay = entry({ asin: 'B0C', day: '2026-12-11' });

        const days = groupReadingByDay([read, openedOnly, anotherDay]);

        assert.deepEqual([...days.keys()], ['2026-12-10', '2026-12-11']);
        assert.deepEqual(days.get('2026-12-10'), { read: [read], opened: [openedOnly], pending: [] });
        assert.deepEqual(days.get('2026-12-11'), { read: [anotherDay], opened: [], pending: [] });
    });

    test('日付が決まっていない履歴は、候補のすべての日に、読んだ履歴とは分けて持つ（R-読書暦-4）', () => {
        const undecided = pending();

        const days = groupReadingByDay([undecided]);

        assert.deepEqual(days.get('2026-12-11'), { read: [], opened: [], pending: [undecided] });
        assert.deepEqual(days.get('2026-12-12'), { read: [], opened: [], pending: [undecided] });
    });

    test('同じ日に、同じ本の履歴が 2 件あっても、冊数は 1 冊に数える（R-読書暦-1）', () => {
        const days = groupReadingByDay([entry(), entry(), entry({ asin: 'B0B' })]);

        assert.equal(days.get('2026-12-10').read.length, 3);
        assert.equal(countBooks(days.get('2026-12-10').read), 2);
    });
});

describe('summarizeReadingMonth（R-読書暦-9）', () => {
    test('読んだ日数、読んだ冊数、読み終えた冊数、1 日の冊数の最大を数える', () => {
        const days = groupReadingByDay([
            entry(), entry({ asin: 'B0B', finished: 'reached-end' }), entry({ asin: 'B0C', finished: 'estimated' }),
            entry({ day: '2026-12-11' }), entry({ asin: 'B0D', day: '2026-12-11', finished: 'manual' })
        ]);

        assert.deepEqual(summarizeReadingMonth(days, [], DECEMBER), {
            readDayCount: 2, readBookCount: 4, finishedBookCount: 3, maxDayCount: 3, hasAnyRecord: true
        });
    });

    test('開いただけの履歴と、日付が決まっていない履歴は、どの数にも入れない（R-読書暦-4、R-読書暦-7）', () => {
        const days = groupReadingByDay([opened(), pending({ finished: 'estimated' })]);

        assert.deepEqual(summarizeReadingMonth(days, [], DECEMBER), {
            readDayCount: 0, readBookCount: 0, finishedBookCount: 0, maxDayCount: 0, hasAnyRecord: true
        });
    });

    test('ほかの月の履歴は、数えない', () => {
        const days = groupReadingByDay([entry({ day: '2026-11-30' }), entry({ day: '2027-01-01' })]);

        assert.deepEqual(summarizeReadingMonth(days, [], DECEMBER), {
            readDayCount: 0, readBookCount: 0, finishedBookCount: 0, maxDayCount: 0, hasAnyRecord: false
        });
    });

    test('どの本かが分からない読んだ日は、読んだ日数にだけ入れる（R-読書暦-5）', () => {
        const summary = summarizeReadingMonth(groupReadingByDay([entry()]), ['2026-11-30', '2026-12-05'], DECEMBER);

        assert.equal(summary.readDayCount, 2);
        assert.equal(summary.readBookCount, 1);
        assert.equal(summary.maxDayCount, 1);
    });

    test('月に、どの本かが分からない読んだ日しかなくても、記録があるとする', () => {
        assert.equal(summarizeReadingMonth(new Map(), ['2026-12-05'], DECEMBER).hasAnyRecord, true);
    });
});

describe('listUnknownReadDays（R-読書暦-5）', () => {
    test('読書インサイトの読んだ日のうち、日付の決まった履歴がない日だけを返す', () => {
        const entries = [entry(), opened({ day: '2026-12-11' }), pending({ candidateDays: ['2026-12-12', '2026-12-13'] })];

        assert.deepEqual(listUnknownReadDays(['2026-12-05', '2026-12-10', '2026-12-11', '2026-12-12'], entries), ['2026-12-05', '2026-12-12']);
    });

    test('読んだ日は、取得の後の記録のどれかにあれば入り、重なりなく、古い順に並ぶ', () => {
        const followup = days => ({ daysRead: days === null ? null : { fetchedAt: '2026-12-20T00:00:00.000Z', since: null, days } });

        assert.deepEqual(
            listInsightReadDays([followup(['2026-12-10', '2026-12-12']), followup(null), followup(['2026-12-05', '2026-12-10'])]),
            ['2026-12-05', '2026-12-10', '2026-12-12']
        );
    });
});

describe('readBookIdOfEntryId', () => {
    test('履歴の ID から、本の ID を取り出す', () => {
        assert.equal(readBookIdOfEntryId('B0A:aaaaaaaa:ffffffff'), 'B0A');
    });
});

describe('selectEntriesInMonth', () => {
    test('日付が月に入る履歴と、候補の日のどれかが月に入る、日付が決まっていない履歴を選ぶ', () => {
        const inMonth = entry();
        const lastMonth = entry({ day: '2026-11-30' });
        const acrossMonths = pending({ candidateDays: ['2026-11-30', '2026-12-01'] });
        const nextMonth = pending({ candidateDays: ['2027-01-01', '2027-01-02'] });

        assert.deepEqual(selectEntriesInMonth([inMonth, lastMonth, acrossMonths, nextMonth], DECEMBER), [inMonth, acrossMonths]);
    });
});

describe('createBookshelfMatcher（R-読書暦-3）', () => {
    const bookshelves = [{ id: 'bookshelf_1', books: ['B0A', 'B0B'] }, { id: 'bookshelf_2', books: ['B0B'] }];
    const select = selection => ['B0A', 'B0B', 'B0C'].filter(createBookshelfMatcher(selection, bookshelves));

    test('すべての本は、どの本も通す', () => {
        assert.deepEqual(select(ALL_BOOKS_SELECTION), ['B0A', 'B0B', 'B0C']);
    });

    test('本棚を選ぶと、その本棚に入っている本だけを通す', () => {
        assert.deepEqual(select('bookshelf_1'), ['B0A', 'B0B']);
        assert.deepEqual(select('bookshelf_2'), ['B0B']);
    });

    test('どの本棚にも入っていない本は、どの本棚にもない本だけを通す', () => {
        assert.deepEqual(select(UNSHELVED_SELECTION), ['B0C']);
    });

    test('ない本棚を選ぶと、すべての本に読み替えずに、例外にする', () => {
        assert.throws(() => createBookshelfMatcher('bookshelf_9', bookshelves), BookshelfNotFoundError);
    });
});

describe('listBooksInProgress（R-読書暦-8）', () => {
    const TODAY = '2026-12-30';

    test('本ごとの、いちばん新しい読んだ履歴に、読了が付いていない本を、新しい順に返す', () => {
        const older = entry({ periodEndedAt: '2026-12-10T15:30:00.000Z' });
        const latest = entry({ day: '2026-12-20', periodEndedAt: '2026-12-20T15:30:00.000Z' });
        const another = entry({ asin: 'B0B', day: '2026-12-25', periodEndedAt: '2026-12-25T15:30:00.000Z' });

        assert.deepEqual(listBooksInProgress([older, latest, another], TODAY), [another, latest]);
    });

    test('いちばん新しい読んだ履歴に読了が付いた本は、入れない。読了の後に、また読み進めた本は、入れる', () => {
        const finished = entry({ finished: 'estimated' });
        const rereadFirst = entry({ asin: 'B0B', finished: 'reached-end' });
        const rereadAgain = entry({ asin: 'B0B', day: '2026-12-20', periodEndedAt: '2026-12-20T15:30:00.000Z' });

        assert.deepEqual(listBooksInProgress([finished, rereadFirst, rereadAgain], TODAY), [rereadAgain]);
    });

    test('セッションからの履歴は、読書中の本にしない（位置がなく、読み終えたかを決められない。R-過去-7）', () => {
        const session = entry({ basis: 'sessions', fromPosition: null, toPosition: null, day: '2026-12-28', periodEndedAt: '2026-12-28T12:00:00.000Z' });
        const tracked = entry({ asin: 'B0B', day: '2026-12-20', periodEndedAt: '2026-12-20T15:30:00.000Z' });

        assert.deepEqual(listBooksInProgress([session, tracked], TODAY), [tracked]);
    });

    test('セッションからの履歴に、手で読了を付けた本は、同じ期間の控えからの履歴があっても、読書中の本から外す。後の期間に読み直せば、また入る', () => {
        const tracked = entry({ day: '2026-12-20', periodStartedAt: '2026-12-19T15:30:00.000Z', periodEndedAt: '2026-12-20T15:30:00.000Z' });
        const finishedSession = entry({
            basis: 'sessions', fromPosition: null, toPosition: null, finished: 'manual', day: '2026-12-20',
            periodStartedAt: '2026-12-20T12:00:00.000Z', periodEndedAt: '2026-12-20T12:30:00.000Z'
        });
        const rereadLater = entry({ day: '2026-12-25', periodStartedAt: '2026-12-24T15:30:00.000Z', periodEndedAt: '2026-12-25T15:30:00.000Z' });

        const other = entry({ asin: 'B0B', day: '2026-12-20', periodStartedAt: '2026-12-19T15:30:00.000Z', periodEndedAt: '2026-12-20T15:30:00.000Z' });

        assert.deepEqual(listBooksInProgress([tracked, finishedSession], TODAY), []);
        assert.deepEqual(listBooksInProgress([tracked, other, finishedSession], TODAY), [other]);
        assert.deepEqual(listBooksInProgress([tracked, finishedSession, rereadLater], TODAY), [rereadLater]);
    });

    test('読んだ位置の控えで読み終えた本を、その後のセッションからの履歴で、読書中に戻さない', () => {
        const finished = entry({ finished: 'reached-end' });
        const sessionLater = entry({ basis: 'sessions', fromPosition: null, toPosition: null, day: '2026-12-28', periodEndedAt: '2026-12-28T12:00:00.000Z' });

        assert.deepEqual(listBooksInProgress([finished, sessionLater], TODAY), []);
    });

    test('開いただけの履歴は、読書中の本にしない。読了の後に開いただけでも、読書中に戻さない', () => {
        const finished = entry({ finished: 'reached-end' });
        const reopened = opened({ day: '2026-12-20', periodEndedAt: '2026-12-20T15:30:00.000Z' });

        assert.deepEqual(listBooksInProgress([finished, reopened, opened({ asin: 'B0B' })], TODAY), []);
    });

    test('いちばん新しい読んだ履歴が、今日から 30 日より前の本は、入れない', () => {
        const onEdge = entry({ day: '2026-11-30' });
        const tooOld = entry({ asin: 'B0B', day: '2026-11-29' });

        assert.deepEqual(listBooksInProgress([onEdge, tooOld], TODAY), [onEdge]);
    });

    test('日付が決まっていない履歴は、候補のいちばん後の日で比べる', () => {
        const undecided = pending({ candidateDays: ['2026-11-28', '2026-11-30'] });

        assert.deepEqual(listBooksInProgress([undecided], TODAY), [undecided]);
    });
});
