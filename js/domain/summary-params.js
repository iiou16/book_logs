/**
 * サマリーの期間（年か、全期間）の、URL の `?year=` の読み方。
 * 何を集計するサマリーかを知らない。ほかのアプリでも、そのまま使えるようにするためである。
 */

// 桁数だけ合った、ありえない年（0000 など）を通さない。カレンダーの月（calendar-grid.js の parseMonthParam）と、同じ範囲にする
const MIN_YEAR = 1970;
const MAX_YEAR = 2999;

const YEAR_PATTERN = /^\d{4}$/;

/**
 * URL の `?year=` の値を読む。
 * @param {string|null|undefined} value - URL にあった値。なければ null か undefined
 * @returns {number|null} 年。値がない、4 桁の数でない、MIN_YEAR〜MAX_YEAR の外のときは null（全期間）。
 *     読めない値を、別の年に読み替えない
 */
function parseYearParam(value) {
    if (value === null || value === undefined || !YEAR_PATTERN.test(value)) {
        return null;
    }
    const year = Number(value);
    return year < MIN_YEAR || year > MAX_YEAR ? null : year;
}

/**
 * @param {number} year
 * @returns {number} MIN_YEAR〜MAX_YEAR に収めた年。前の年・次の年への移動が、範囲の外に出ないようにする
 */
function clampYear(year) {
    return Math.min(MAX_YEAR, Math.max(MIN_YEAR, year));
}

export { MIN_YEAR, MAX_YEAR, parseYearParam, clampYear };
