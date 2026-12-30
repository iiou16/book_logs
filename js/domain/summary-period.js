/**
 * 集計した期間（記録の、最初の日から最後の日まで）の出し方。
 * 何を集計するサマリーかを知らない。ほかのアプリでも、そのまま使えるようにするためである。
 */

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * @param {string} date - YYYY-MM-DD
 * @returns {string} 例: 2026.3.9。YYYY-MM-DD の形でない値は、そのまま返す
 */
function formatPeriodDate(date) {
    const match = DATE_PATTERN.exec(date);
    return match === null ? date : `${match[1]}.${Number(match[2])}.${Number(match[3])}`;
}

/**
 * @param {string|null} start - 期間の最初の日（YYYY-MM-DD）。記録がなければ null
 * @param {string|null} end - 期間の最後の日（YYYY-MM-DD）。記録がなければ null
 * @returns {string|null} 例: 2026.3.9 〜 2026.12.30。最初と最後が同じ日なら、その日だけ。どちらかが null なら null
 */
function formatTrackingPeriod(start, end) {
    if (start === null || end === null) {
        return null;
    }
    return start === end ? formatPeriodDate(start) : `${formatPeriodDate(start)} 〜 ${formatPeriodDate(end)}`;
}

export { formatPeriodDate, formatTrackingPeriod };
