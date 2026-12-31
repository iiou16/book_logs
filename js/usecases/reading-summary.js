// 読書の履歴・蔵書・シリーズ・本棚から、サマリーの集計の入力を作って、集計する
import { listInsightReadDays } from '../domain/reading-history.js';
import {
    countReadingFigures, decideHeatmapYear, findSessionStartDayOrNull, findTrackingStartDayOrNull, listReadRecords, listReadingYears
} from '../domain/reading-summary.js';
import { DEFAULT_RANKING_LIMIT, summarizeRecords } from '../domain/summary-stats.js';

/**
 * 集計に使う、蔵書の見え方。
 * @typedef {Object} ReadingSummaryLibrary
 * @property {readonly import('../domain/user-data.js').Bookshelf[]} bookshelves - 本棚。内訳の分類にする
 * @property {function(string): {title: string, series: {id: string, title: string}|null}} describeBook -
 *     本の ID から、題名と、いまのシリーズ判定でのシリーズを返す。蔵書にない本でも、題名の代わりの文を返す
 */

/**
 * 読書のサマリー。
 * @typedef {Object} ReadingSummary
 * @property {import('../domain/summary-stats.js').Summary} summary - 「1 冊を、ある日に読んだ」記録の集計。ほかのアプリと同じ形
 * @property {import('../domain/reading-summary.js').ReadingFigures} figures - 本のアプリに固有の数
 * @property {number[]} availableYears - 期間に選べる年。読書インサイトの読んだ日しかない年も入る
 * @property {number|null} heatmapYear - ヒートマップに出す年。出せる年がなければ null
 * @property {string|null} trackingStartDay - 読んだ位置を控え始めた日付（いちばん古い控えの日付）。読書中の本と、手で付けていない読了は、この日からの分。控えがなければ null
 * @property {string|null} sessionStartDay - 取り込んだ読書のセッションの記録の、いちばん古い日付。取り込んだセッションが 1 つもなければ null
 */

/**
 * 履歴から、集計の入力の記録を作る。
 * @param {readonly import('../domain/reading-history.js').ReadingEntry[]} entries - 直しを重ねた、取り消していない履歴
 * @param {ReadingSummaryLibrary} library
 * @returns {import('../domain/summary-stats.js').SummaryRecord[]} もの は本（巻）、分類は本棚
 */
function buildReadingRecords(entries, { bookshelves, describeBook }) {
    return listReadRecords(entries).map(({ asin, month, date }) => {
        const { title, series } = describeBook(asin);
        return {
            month,
            date,
            itemId: asin,
            itemTitle: title,
            series,
            categoryIds: bookshelves.filter(bookshelf => bookshelf.books.includes(asin)).map(bookshelf => bookshelf.id),
            // 読んだ位置の変化から、再読を見分ける決まりが、まだない
            repeatUnitId: null
        };
    });
}

/**
 * 読書の履歴を集計する。
 * @param {{history: import('../domain/reading-corrections.js').CorrectedReadingHistory,
 *     log: import('./reading-history.js').ReadingLog|null}} reading - 直しを重ねた履歴と、読んだ控え。控えのフォルダがなければ log は null
 * @param {ReadingSummaryLibrary} library
 * @param {{year: number|null, today: string, toLocalDay: function(Date): string}} options - year は、集計する年。null なら全期間。
 *     today は、今日の日付（YYYY-MM-DD）。toLocalDay は、履歴を組み立てたときと同じ、日付への変換
 * @returns {ReadingSummary}
 */
function summarizeReading({ history, log }, library, { year, today, toLocalDay }) {
    const insightReadDays = log === null ? [] : listInsightReadDays(log.followups);
    const summary = summarizeRecords(buildReadingRecords(history.entries, library), { year, rankingLimit: DEFAULT_RANKING_LIMIT });
    const figures = countReadingFigures(history, insightReadDays, { year, today });
    return {
        summary,
        figures,
        availableYears: listReadingYears(summary.availableYears, insightReadDays),
        heatmapYear: decideHeatmapYear(summary.trend.heatmapYear, figures.unknownReadDays),
        trackingStartDay: log === null ? null : findTrackingStartDayOrNull(log.snapshots, toLocalDay),
        sessionStartDay: log === null ? null : findSessionStartDayOrNull(log.sessionImports, toLocalDay)
    };
}

export { buildReadingRecords, summarizeReading };
