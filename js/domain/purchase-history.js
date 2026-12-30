// 蔵書の本の購入日から、「1 冊を、ある日に買った」記録を作り、カレンダーに出す形（日ごとの本、月の見出しの数）にまとめる

import { MAX_YEAR, MIN_YEAR } from './summary-params.js';

const YEAR_LENGTH = 'YYYY'.length;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 「1 冊を、ある日に買った」記録。
 * @typedef {Object} Purchase
 * @property {import('./book.js').BookRecord} book - 買った本
 * @property {string} day - 買った日付（YYYY-MM-DD）
 */

/**
 * 蔵書の本を、購入日のある本と、ない本に分けたもの。
 * @typedef {Object} PurchaseHistory
 * @property {Purchase[]} purchases - 購入日のある本の記録。買った日時の古い順。同じ日時なら、本の ID の順
 * @property {import('./book.js').BookRecord[]} undatedBooks - 購入日を持たないか、購入日を日付にできない本。記録にしない
 */

/**
 * 月の見出しに出す、購入の数。
 * @typedef {Object} PurchaseMonthSummary
 * @property {number} boughtBookCount - その月に買った冊数
 * @property {number} maxDayCount - 1 日に買った冊数の、その月の最大。マスの濃さを決めるのに使う
 */

/**
 * 本の購入日を、日付にする。
 * @param {import('./book.js').BookRecord} book
 * @param {function(Date): string} toLocalDay - 日時を、日付（YYYY-MM-DD）にする
 * @returns {string|null} 買った日付（YYYY-MM-DD）。購入日（acquiredTime）が有限の数でないとき、日時にできないとき、
 *     年が MIN_YEAR〜MAX_YEAR の外のときは null
 */
function findPurchaseDayOrNull(book, toLocalDay) {
    if (!Number.isFinite(book.acquiredTime)) {
        return null;
    }
    const acquiredAt = new Date(book.acquiredTime);
    if (Number.isNaN(acquiredAt.getTime())) {
        return null;
    }
    const day = toLocalDay(acquiredAt);
    if (!DAY_PATTERN.test(day)) {
        return null;
    }
    const year = Number(day.slice(0, YEAR_LENGTH));
    return year < MIN_YEAR || year > MAX_YEAR ? null : day;
}

/**
 * 蔵書の本から、購入の記録を作る。
 * @param {readonly import('./book.js').BookRecord[]} books - 蔵書の本
 * @param {function(Date): string} toLocalDay - 日時を、日付（YYYY-MM-DD）にする。日付の境目は、この関数の時間帯で決まる
 * @returns {PurchaseHistory} 購入日（acquiredTime）が有限の数でない本、日時にできない本、購入日の年が、カレンダーとサマリーの扱う範囲
 *     （MIN_YEAR〜MAX_YEAR）の外になる本は、undatedBooks に入る。年を打ち間違えた 1 冊のために、集計の全体を止めない
 */
function listPurchases(books, toLocalDay) {
    const datedBooks = books.map(book => ({ book, day: findPurchaseDayOrNull(book, toLocalDay) }));
    const purchases = datedBooks
        .filter(({ day }) => day !== null)
        .toSorted(({ book: left }, { book: right }) =>
            left.acquiredTime - right.acquiredTime || (left.bookId < right.bookId ? -1 : 1));
    return { purchases, undatedBooks: datedBooks.filter(({ day }) => day === null).map(({ book }) => book) };
}

/**
 * @param {Purchase} purchase
 * @returns {number} 買った年
 */
function yearOfPurchase(purchase) {
    return Number(purchase.day.slice(0, YEAR_LENGTH));
}

/**
 * 期間の中の記録を選ぶ。
 * @param {readonly Purchase[]} purchases
 * @param {number|null} year - 集計する年。全期間なら null
 * @returns {Purchase[]} purchases の順
 */
function selectPurchasesInPeriod(purchases, year) {
    return year === null ? [...purchases] : purchases.filter(purchase => yearOfPurchase(purchase) === year);
}

/**
 * 記録を、日ごとにまとめる。
 * @param {readonly Purchase[]} purchases
 * @returns {Map<string, import('./book.js').BookRecord[]>} 日付（YYYY-MM-DD）から、その日に買った本。purchases の順。買っていない日は、入らない
 */
function groupPurchasesByDay(purchases) {
    const days = new Map();
    for (const { book, day } of purchases) {
        if (!days.has(day)) {
            days.set(day, []);
        }
        days.get(day).push(book);
    }
    return days;
}

/**
 * 月の見出しに出す、購入の数を数える。
 * @param {ReadonlyMap<string, readonly import('./book.js').BookRecord[]>} dayPurchases - groupPurchasesByDay の結果
 * @param {{from: string, to: string}} range - 月の初めと終わりの日付
 * @returns {PurchaseMonthSummary}
 */
function summarizePurchaseMonth(dayPurchases, { from, to }) {
    const counts = [...dayPurchases].filter(([day]) => day >= from && day <= to).map(([, books]) => books.length);
    return {
        boughtBookCount: counts.reduce((sum, count) => sum + count, 0),
        maxDayCount: Math.max(0, ...counts)
    };
}

export { listPurchases, yearOfPurchase, selectPurchasesInPeriod, groupPurchasesByDay, summarizePurchaseMonth };
