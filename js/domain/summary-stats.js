/**
 * 記録の並びを集計して、サマリーの画面に出す結果を作る。
 *
 * 記録は、「いつ・どのもの・どのシリーズ・どの分類」だけを持つ。何の記録か（読んだ、買った、観た）を知らない。
 * ほかのアプリでも、ほかの種類の記録でも、同じ集計と同じ画面を使えるようにするためである。
 */

const MONTH_PATTERN = /^\d{4}-\d{2}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const YEAR_LENGTH = 'YYYY'.length;
const MONTH_LENGTH = 'YYYY-MM'.length;

/** ランキングに出す件数の、既定の上限 */
const DEFAULT_RANKING_LIMIT = 10;

/**
 * 集計の入力の、記録 1 件。
 * @typedef {Object} SummaryRecord
 * @property {string} month - 記録の月（YYYY-MM）。月と年の集計に使う
 * @property {string|null} date - 記録の日付（YYYY-MM-DD。month の中の日）。1 日に決まっていない記録は null で、日ごとの集計に入らない
 * @property {string} itemId - ものの ID
 * @property {string} itemTitle - ものの名前。シリーズに入らないものの、ランキングの名前に使う
 * @property {{id: string, title: string}|null} series - ものが入るシリーズ。入らなければ null
 * @property {readonly string[]} categoryIds - ものが入る分類の ID。複数に入れる。どれにも入らなければ空
 * @property {string|null} repeatUnitId - 繰り返しを数える単位の ID。同じ ID の記録が 2 件以上あれば、繰り返したと数える。
 *     繰り返しを見分けられない記録は null で、繰り返しのランキングに入らない
 */

/**
 * @typedef {Object} SummaryOverview
 * @property {number} totalCount - 延べの件数（記録の数）
 * @property {number} uniqueItems - ものの数
 * @property {number} uniqueSeries - シリーズの数。シリーズに入らないものは数えない
 * @property {string|null} trackingPeriodStart - 日付のある記録の、最初の日。なければ null
 * @property {string|null} trackingPeriodEnd - 日付のある記録の、最後の日。なければ null
 */

/**
 * @typedef {Object} SummaryTrend
 * @property {number|null} heatmapYear - ヒートマップに出す年。年を選んでいれば、記録がなくてもその年。全期間なら、記録のあるいちばん新しい年で、記録がなければ null
 * @property {{month: string, count: number}[]} monthly - 月ごとの件数。YYYY-MM の順。0 件の月は入らない
 * @property {{date: string, count: number}[]} daily - heatmapYear の中の、日ごとの件数。日付の順。0 件の日は入らない
 */

/**
 * @typedef {Object} SummaryRankingItem
 * @property {number} rank - 順位。1 から
 * @property {string|null} seriesId - シリーズの ID。シリーズに入らないものは null
 * @property {string} itemId - 代表のものの ID（まとまりの中で、ID の順がいちばん前のもの）
 * @property {string} title - シリーズの名前。シリーズに入らないものは、ものの名前
 * @property {number} count - 延べの件数
 */

/**
 * @typedef {Object} SummaryRepeatRankingItem
 * @property {number} rank
 * @property {string|null} seriesId
 * @property {string} itemId
 * @property {string} title
 * @property {number} averageCount - 平均の回数（totalCount ÷ uniqueUnitCount）。必ず 1 より大きい
 * @property {number} totalCount - 延べの回数
 * @property {number} uniqueUnitCount - 繰り返しを数える単位の数
 */

/**
 * @typedef {Object} Summary
 * @property {SummaryOverview} overview
 * @property {SummaryTrend} trend
 * @property {{items: SummaryRankingItem[]}} ranking - 件数の多い順
 * @property {{items: SummaryRepeatRankingItem[]}} repeatRanking - 繰り返しの度合いの順。1 度でも繰り返したまとまりだけ
 * @property {{items: {categoryId: string, count: number}[], uncategorizedCount: number}} categoryBreakdown -
 *     分類ごとの件数（多い順。0 件の分類は入らない）と、どの分類にも入らない記録の件数。
 *     複数の分類に入る記録は、それぞれで数えるので、合計が延べの件数を超えることがある
 * @property {number[]} availableYears - 選べる年。期間の指定に関わらず、すべての記録の、いちばん古い年からいちばん新しい年まで。間の年も入る
 */

/**
 * @param {string} left
 * @param {string} right
 * @returns {number} 文字の順で、left が前なら負、後なら正、同じなら 0
 */
function compareText(left, right) {
    if (left === right) {
        return 0;
    }
    return left < right ? -1 : 1;
}

/**
 * @param {SummaryRecord} record
 * @throws {RangeError} 月か日付が決められた形でないとき、日付が月の中にないとき
 */
function assertValidRecord(record) {
    if (!MONTH_PATTERN.test(record.month)) {
        throw new RangeError(`記録の月が YYYY-MM の形ではありません: ${record.month}`);
    }
    if (record.date !== null && (!DATE_PATTERN.test(record.date) || record.date.slice(0, MONTH_LENGTH) !== record.month)) {
        throw new RangeError(`記録の日付が、月（${record.month}）の中の YYYY-MM-DD ではありません: ${record.date}`);
    }
}

/**
 * @param {SummaryRecord} record
 * @returns {number} 記録の年
 */
function yearOf(record) {
    return Number(record.month.slice(0, YEAR_LENGTH));
}

/**
 * 値ごとの件数を数えて、キーの順に並べる。
 * @param {readonly string[]} keys
 * @returns {[string, number][]} キーと件数の組。キーの文字の順
 */
function countByKey(keys) {
    const counts = new Map();
    for (const key of keys) {
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts].sort(([left], [right]) => compareText(left, right));
}

/**
 * @param {readonly SummaryRecord[]} records - 期間の中の記録
 * @returns {SummaryOverview}
 */
function buildOverview(records) {
    const dates = records.map(record => record.date).filter(date => date !== null).sort();
    return {
        totalCount: records.length,
        uniqueItems: new Set(records.map(record => record.itemId)).size,
        uniqueSeries: new Set(records.filter(record => record.series !== null).map(record => record.series.id)).size,
        trackingPeriodStart: dates.at(0) ?? null,
        trackingPeriodEnd: dates.at(-1) ?? null
    };
}

/**
 * @param {readonly SummaryRecord[]} records - 期間の中の記録
 * @param {number|null} year - 選んでいる年。全期間なら null
 * @returns {SummaryTrend}
 */
function buildTrend(records, year) {
    const heatmapYear = year ?? (records.length === 0 ? null : Math.max(...records.map(yearOf)));
    const datesInHeatmapYear = records.filter(record => record.date !== null && yearOf(record) === heatmapYear).map(record => record.date);
    return {
        heatmapYear,
        monthly: countByKey(records.map(record => record.month)).map(([month, count]) => ({ month, count })),
        daily: countByKey(datesInHeatmapYear).map(([date, count]) => ({ date, count }))
    };
}

/**
 * 記録を、ランキングのまとまり（シリーズ。シリーズに入らないものは、もの）に分ける。
 * @param {readonly SummaryRecord[]} records
 * @returns {{seriesId: string|null, itemId: string, title: string, records: SummaryRecord[]}[]} itemId は、まとまりの中で、ID の順がいちばん前のもの
 */
function groupForRanking(records) {
    const groups = new Map();
    for (const record of records) {
        const key = record.series === null ? `item:${record.itemId}` : `series:${record.series.id}`;
        const group = groups.get(key);
        if (group === undefined) {
            groups.set(key, {
                seriesId: record.series?.id ?? null,
                itemId: record.itemId,
                title: record.series?.title ?? record.itemTitle,
                records: [record]
            });
        } else {
            group.records.push(record);
            // 記録の並びの順で、代表が変わらないようにする
            group.itemId = compareText(record.itemId, group.itemId) < 0 ? record.itemId : group.itemId;
        }
    }
    return [...groups.values()];
}

/**
 * @param {readonly SummaryRecord[]} records - 期間の中の記録
 * @param {number} rankingLimit
 * @returns {SummaryRankingItem[]} 件数の多い順。同数は名前の順、それも同じなら代表の ID の順
 */
function buildRanking(records, rankingLimit) {
    return groupForRanking(records)
        .map(({ seriesId, itemId, title, records: grouped }) => ({ seriesId, itemId, title, count: grouped.length }))
        .sort((left, right) => right.count - left.count || compareText(left.title, right.title) || compareText(left.itemId, right.itemId))
        .slice(0, rankingLimit)
        .map((item, index) => ({ rank: index + 1, ...item }));
}

/**
 * @param {readonly SummaryRecord[]} records - 期間の中の記録
 * @param {number} rankingLimit
 * @returns {SummaryRepeatRankingItem[]} 平均の回数の多い順。同じなら名前の順、それも同じなら代表の ID の順
 */
function buildRepeatRanking(records, rankingLimit) {
    return groupForRanking(records.filter(record => record.repeatUnitId !== null))
        .map(({ seriesId, itemId, title, records: grouped }) => {
            const uniqueUnitCount = new Set(grouped.map(record => record.repeatUnitId)).size;
            return { seriesId, itemId, title, averageCount: grouped.length / uniqueUnitCount, totalCount: grouped.length, uniqueUnitCount };
        })
        .filter(item => item.totalCount > item.uniqueUnitCount)
        .sort((left, right) => right.averageCount - left.averageCount || compareText(left.title, right.title) || compareText(left.itemId, right.itemId))
        .slice(0, rankingLimit)
        .map((item, index) => ({ rank: index + 1, ...item }));
}

/**
 * @param {readonly SummaryRecord[]} records - 期間の中の記録
 * @returns {{items: {categoryId: string, count: number}[], uncategorizedCount: number}} items は、件数の多い順。同数は、分類の ID の順
 */
function buildCategoryBreakdown(records) {
    return {
        items: countByKey(records.flatMap(record => record.categoryIds))
            .map(([categoryId, count]) => ({ categoryId, count }))
            .sort((left, right) => right.count - left.count),
        uncategorizedCount: records.filter(record => record.categoryIds.length === 0).length
    };
}

/**
 * @param {readonly SummaryRecord[]} records - すべての記録
 * @returns {number[]} いちばん古い年から、いちばん新しい年まで。記録がなければ空
 */
function listAvailableYears(records) {
    if (records.length === 0) {
        return [];
    }
    const years = records.map(yearOf);
    const firstYear = Math.min(...years);
    return Array.from({ length: Math.max(...years) - firstYear + 1 }, (_, index) => firstYear + index);
}

/**
 * 記録の並びを集計する。
 * @param {readonly SummaryRecord[]} records - すべての記録。並びの順は、結果に関わらない
 * @param {{year: number|null, rankingLimit: number}} options - year は、集計する年。null なら全期間。rankingLimit は、ランキングに出す件数の上限
 * @returns {Summary} 期間に記録がなくても、どの項目も、0 件の形で入る
 * @throws {RangeError} 記録の月か日付が決められた形でないとき、日付が月の中にないとき
 */
function summarizeRecords(records, { year, rankingLimit }) {
    records.forEach(assertValidRecord);
    const scoped = year === null ? records : records.filter(record => yearOf(record) === year);
    return {
        overview: buildOverview(scoped),
        trend: buildTrend(scoped, year),
        ranking: { items: buildRanking(scoped, rankingLimit) },
        repeatRanking: { items: buildRepeatRanking(scoped, rankingLimit) },
        categoryBreakdown: buildCategoryBreakdown(scoped),
        availableYears: listAvailableYears(records)
    };
}

export { DEFAULT_RANKING_LIMIT, summarizeRecords };
