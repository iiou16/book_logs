// 蔵書の本の購入日・シリーズ・本棚・読書の履歴から、購入のサマリーの集計の入力を作って、集計する
import { listPurchases, selectPurchasesInPeriod } from '../domain/purchase-history.js';
import { countBacklog, listReadBookIds, splitAuthors } from '../domain/purchase-summary.js';
import { DEFAULT_RANKING_LIMIT, summarizeRecords } from '../domain/summary-stats.js';

const MONTH_LENGTH = 'YYYY-MM'.length;

/**
 * 購入のサマリー。
 * @typedef {Object} PurchaseSummary
 * @property {import('../domain/summary-stats.js').Summary} summary - 「1 冊を、ある日に買った」記録の集計。ほかのアプリと同じ形
 * @property {number} authorCount - 期間の中に買った本の、著者の数
 * @property {import('../domain/summary-stats.js').SummaryRankingItem[]} authorRanking - 著者ごとの、買った冊数の多い順（同数は、名前の順）の、上位 DEFAULT_RANKING_LIMIT 件。
 *     itemId と title は、著者名。共著の本は、著者のそれぞれで数える
 * @property {number} undatedBookCount - 購入日の分からない本の冊数。期間の指定に関わらない。集計には入っていない
 * @property {import('../domain/purchase-summary.js').Backlog|null} backlog - 積読の数。読書の履歴を読めていなければ null
 * @property {number[]} availableYears - 期間に選べる年
 * @property {number|null} heatmapYear - ヒートマップに出す年。出せる年がなければ null
 */

/**
 * @param {import('../domain/purchase-history.js').Purchase} purchase
 * @returns {{month: string, date: string, repeatUnitId: null}} 集計の入力の記録の、日付の部分。同じ本を 2 度買うことはないので、繰り返しは数えない
 */
function describeWhen({ day }) {
    return { month: day.slice(0, MONTH_LENGTH), date: day, repeatUnitId: null };
}

/**
 * 購入の記録から、集計の入力の記録を作る。
 * @param {readonly import('../domain/purchase-history.js').Purchase[]} purchases
 * @param {import('./reading-summary.js').ReadingSummaryLibrary} library
 * @returns {import('../domain/summary-stats.js').SummaryRecord[]} もの は本（巻）、分類は本棚
 */
function buildPurchaseRecords(purchases, { bookshelves, describeBook }) {
    return purchases.map(purchase => {
        const { bookId } = purchase.book;
        const { title, series } = describeBook(bookId);
        return {
            ...describeWhen(purchase),
            itemId: bookId,
            itemTitle: title,
            series,
            categoryIds: bookshelves.filter(bookshelf => bookshelf.books.includes(bookId)).map(bookshelf => bookshelf.id)
        };
    });
}

/**
 * 購入の記録から、著者ごとに数えるための、集計の入力の記録を作る。
 * @param {readonly import('../domain/purchase-history.js').Purchase[]} purchases
 * @returns {import('../domain/summary-stats.js').SummaryRecord[]} もの は著者。共著の本は、著者の数だけ記録になる。著者名のない本は、記録にならない
 */
function buildAuthorRecords(purchases) {
    return purchases.flatMap(purchase => splitAuthors(purchase.book.authors).map(author => ({
        ...describeWhen(purchase), itemId: author, itemTitle: author, series: null, categoryIds: []
    })));
}

/**
 * 蔵書の本の購入を集計する。
 * @param {{books: readonly import('../domain/book.js').BookRecord[],
 *     history: import('../domain/reading-corrections.js').CorrectedReadingHistory|null}} sources - 蔵書の本と、直しを重ねた読書の履歴。
 *     履歴を読めていなければ null で、積読を数えない
 * @param {import('./reading-summary.js').ReadingSummaryLibrary} library
 * @param {{year: number|null, toLocalDay: function(Date): string}} options - year は、集計する年。null なら全期間。
 *     toLocalDay は、購入日を、日付にする変換
 * @returns {PurchaseSummary}
 */
function summarizePurchases({ books, history }, library, { year, toLocalDay }) {
    const { purchases, undatedBooks } = listPurchases(books, toLocalDay);
    const options = { year, rankingLimit: DEFAULT_RANKING_LIMIT };
    const summary = summarizeRecords(buildPurchaseRecords(purchases, library), options);
    const authorSummary = summarizeRecords(buildAuthorRecords(purchases), options);
    return {
        summary,
        authorCount: authorSummary.overview.uniqueItems,
        authorRanking: authorSummary.ranking.items,
        undatedBookCount: undatedBooks.length,
        backlog: history === null ? null : countBacklog(selectPurchasesInPeriod(purchases, year), listReadBookIds(history.entries)),
        availableYears: summary.availableYears,
        heatmapYear: summary.trend.heatmapYear
    };
}

export { buildPurchaseRecords, buildAuthorRecords, summarizePurchases };
