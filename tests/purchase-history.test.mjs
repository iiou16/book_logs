// 蔵書の本の購入日から、購入の記録を作り、カレンダーに出す形にまとめる部品（js/domain/purchase-history.js）と、
// 出す記録の種類の読み方（js/domain/record-subject.js）のテスト
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
    groupPurchasesByDay, listPurchases, selectPurchasesInPeriod, summarizePurchaseMonth
} from '../js/domain/purchase-history.js';
import { DEFAULT_RECORD_SUBJECT, RECORD_SUBJECT, parseSubjectParam } from '../js/domain/record-subject.js';

const HOUR_MS = 60 * 60 * 1000;
/**
 * @param {number} offsetHours - UTC からのずれ（時間）
 * @returns {function(Date): string} その時間帯での日付にする変換
 */
const toDayAtOffset = offsetHours => date => new Date(date.getTime() + offsetHours * HOUR_MS).toISOString().slice(0, 10);
const toJstDay = toDayAtOffset(9);
const toPacificDay = toDayAtOffset(-8);

/**
 * @param {string} bookId
 * @param {string|null} acquiredAt - 買った日時（ISO 8601）。購入日を持たない本は null
 * @returns {import('../js/domain/book.js').BookRecord}
 */
function book(bookId, acquiredAt) {
    return {
        bookId, title: `本 ${bookId}`, authors: '著者A', acquiredTime: acquiredAt === null ? undefined : Date.parse(acquiredAt),
        readStatus: 'UNKNOWN', productImage: null, source: 'kindle_import', addedDate: 0
    };
}

const days = purchases => purchases.map(({ book: { bookId }, day }) => ({ bookId, day }));

describe('listPurchases（購入日を、日付にする。R-購入-1、R-購入-2）', () => {
    test('日本時間では、UTC の 15 時が、日付の境目になる。境目の直前は前の日、境目は次の日', () => {
        const books = [book('B0A', '2026-12-30T14:59:59.999Z'), book('B0B', '2026-12-30T15:00:00.000Z')];

        const { purchases } = listPurchases(books, toJstDay);

        assert.deepEqual(days(purchases), [{ bookId: 'B0A', day: '2026-12-30' }, { bookId: 'B0B', day: '2026-12-31' }]);
    });

    test('UTC より遅れた時間帯では、UTC の日付が変わった後の時刻が、前の日になる', () => {
        const books = [book('B0A', '2026-12-31T07:59:59.999Z'), book('B0B', '2026-12-31T08:00:00.000Z')];

        const { purchases } = listPurchases(books, toPacificDay);

        assert.deepEqual(days(purchases), [{ bookId: 'B0A', day: '2026-12-30' }, { bookId: 'B0B', day: '2026-12-31' }]);
    });

    test('同じ時刻でも、時間帯が違えば、年をまたいで、別の日付になる', () => {
        const books = [book('B0A', '2026-12-31T20:00:00.000Z')];

        assert.equal(listPurchases(books, toJstDay).purchases[0].day, '2027-01-01');
        assert.equal(listPurchases(books, toPacificDay).purchases[0].day, '2026-12-31');
    });

    test('買った日時の古い順に並べる。同じ日時なら、本の ID の順', () => {
        const books = [
            book('B0C', '2026-12-10T03:00:00.000Z'), book('B0B', '2026-12-01T03:00:00.000Z'), book('B0A', '2026-12-10T03:00:00.000Z')
        ];

        const { purchases } = listPurchases(books, toJstDay);

        assert.deepEqual(purchases.map(purchase => purchase.book.bookId), ['B0B', 'B0A', 'B0C']);
    });

    test('購入日を持たない本は、日付を作らず、記録に入れないで、別に返す', () => {
        const undated = [
            book('B0N', null), { ...book('B0M', null), acquiredTime: null }, { ...book('B0S', null), acquiredTime: '1700000000000' },
            { ...book('B0X', null), acquiredTime: Number.NaN }
        ];

        const { purchases, undatedBooks } = listPurchases([book('B0A', '2026-12-10T03:00:00.000Z'), ...undated], toJstDay);

        assert.deepEqual(days(purchases), [{ bookId: 'B0A', day: '2026-12-10' }]);
        assert.deepEqual(undatedBooks.map(({ bookId }) => bookId), ['B0N', 'B0M', 'B0S', 'B0X']);
    });

    test('本がなければ、記録も、購入日のない本もない', () => {
        assert.deepEqual(listPurchases([], toJstDay), { purchases: [], undatedBooks: [] });
    });

    test('購入日を日時にできない本と、年が扱う範囲の外になる本は、記録に入れないで、別に返す', () => {
        const unusable = [
            { ...book('B0HUGE', null), acquiredTime: 1e16 },
            { ...book('B0OLD', null), acquiredTime: Date.parse('0202-03-05T03:00:00.000Z') },
            { ...book('B0FAR', null), acquiredTime: Date.parse('+012026-03-05T03:00:00.000Z') },
            { ...book('B0EDGE', null), acquiredTime: Date.parse('1969-12-31T14:59:59.999Z') }
        ];

        const { purchases, undatedBooks } = listPurchases(
            [...unusable, book('B0FIRST', '1969-12-31T15:00:00.000Z'), book('B0LAST', '2999-12-31T14:59:59.999Z')], toJstDay
        );

        assert.deepEqual(days(purchases), [{ bookId: 'B0FIRST', day: '1970-01-01' }, { bookId: 'B0LAST', day: '2999-12-31' }]);
        assert.deepEqual(undatedBooks.map(({ bookId }) => bookId), ['B0HUGE', 'B0OLD', 'B0FAR', 'B0EDGE']);
    });
});

describe('selectPurchasesInPeriod（期間の中の記録）', () => {
    const { purchases } = listPurchases(
        [book('B0A', '2025-12-31T14:59:00.000Z'), book('B0B', '2025-12-31T15:00:00.000Z'), book('B0C', '2026-06-01T00:00:00.000Z')], toJstDay
    );

    test('年を選ぶと、その年の日付の記録だけになる。年の境目も、日付で決まる', () => {
        assert.deepEqual(selectPurchasesInPeriod(purchases, 2025).map(purchase => purchase.book.bookId), ['B0A']);
        assert.deepEqual(selectPurchasesInPeriod(purchases, 2026).map(purchase => purchase.book.bookId), ['B0B', 'B0C']);
    });

    test('全期間なら、すべての記録。記録のない年なら、空', () => {
        assert.equal(selectPurchasesInPeriod(purchases, null).length, 3);
        assert.deepEqual(selectPurchasesInPeriod(purchases, 2024), []);
    });
});

describe('groupPurchasesByDay と summarizePurchaseMonth（カレンダーに出す形。R-購入暦-1、R-購入暦-3）', () => {
    const { purchases } = listPurchases([
        book('B0A', '2026-11-30T14:00:00.000Z'), book('B0B', '2026-11-30T15:00:00.000Z'), book('B0C', '2026-12-01T01:00:00.000Z'),
        book('B0D', '2026-12-20T01:00:00.000Z'), book('B0E', '2026-12-31T14:59:00.000Z'), book('B0F', '2026-12-31T15:00:00.000Z')
    ], toJstDay);
    const dayPurchases = groupPurchasesByDay(purchases);

    test('その日に買った本を、買った順に並べる。買っていない日は、入らない', () => {
        assert.deepEqual([...dayPurchases].map(([day, books]) => [day, books.map(({ bookId }) => bookId)]), [
            ['2026-11-30', ['B0A']], ['2026-12-01', ['B0B', 'B0C']], ['2026-12-20', ['B0D']], ['2026-12-31', ['B0E']], ['2027-01-01', ['B0F']]
        ]);
    });

    test('月の見出しの冊数と、1 日の最大は、その月の日付の分だけを数える', () => {
        assert.deepEqual(summarizePurchaseMonth(dayPurchases, { from: '2026-12-01', to: '2026-12-31' }), { boughtBookCount: 4, maxDayCount: 2 });
        assert.deepEqual(summarizePurchaseMonth(dayPurchases, { from: '2026-11-01', to: '2026-11-30' }), { boughtBookCount: 1, maxDayCount: 1 });
    });

    test('買った本のない月は、どちらも 0', () => {
        assert.deepEqual(summarizePurchaseMonth(dayPurchases, { from: '2026-10-01', to: '2026-10-31' }), { boughtBookCount: 0, maxDayCount: 0 });
    });
});

describe('parseSubjectParam（出す記録の種類。R-購入-3）', () => {
    test('読んだ本と、買った本を読める', () => {
        assert.equal(parseSubjectParam('read'), RECORD_SUBJECT.read);
        assert.equal(parseSubjectParam('bought'), RECORD_SUBJECT.bought);
    });

    test('値がないときと、知らない名前のときは、読んだ本にする', () => {
        assert.equal(DEFAULT_RECORD_SUBJECT, RECORD_SUBJECT.read);
        [null, undefined, '', 'sold', 'BOUGHT'].forEach(value => assert.equal(parseSubjectParam(value), RECORD_SUBJECT.read));
    });
});
