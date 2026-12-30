/**
 * 月のカレンダーを出すための、日付の計算。
 *
 * 日付は `YYYY-MM-DD` の文字列のまま扱い、時間帯の変換を挟まない。`new Date('YYYY-MM-DD')` は UTC の 0 時として読まれ、
 * 時間帯によっては前の日にずれるので、日付の組み立てと分解は、すべて UTC でそろえる。
 * 「今日」は、このファイルでは決めない。呼び出し元が、実際の時刻から決めた日付を渡す。
 *
 * 何の件数を出すカレンダーかを知らない。ほかのアプリでも、そのまま使えるようにするためである。
 */

/** 月曜始まりの、曜日のラベル。格子の見出しの行に使う */
const WEEKDAY_LABELS = Object.freeze(['月', '火', '水', '木', '金', '土', '日']);

const DAYS_PER_WEEK = 7;
const MONTHS_PER_YEAR = 12;
const DATE_PART_LENGTH = 2;
const MONTH_PARAM_PATTERN = /^(\d{4})-(\d{2})$/;
const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

// 桁数だけ合った、ありえない年を通さない。Date.UTC は、0〜99 年を 1900 年代として扱うので、0000 などは、見出しと違う年の格子を黙って作る
const MIN_YEAR = 1970;
const MAX_YEAR = 2999;

/** 濃さの段階の境目。件数の、その月の最大に対する割合が、これを超えると、段階が 1 つ上がる */
const INTENSITY_THRESHOLDS = Object.freeze([0.25, 0.5, 0.75]);

/**
 * 月を表す値。
 * @typedef {Object} YearMonth
 * @property {number} year
 * @property {number} month - 1〜12
 */

/**
 * 格子の 1 マス。
 * @typedef {Object} CalendarCell
 * @property {string} date - YYYY-MM-DD。件数と突き合わせるキー
 * @property {number} day - 日（1〜31）
 * @property {boolean} inMonth - 表示している月の日か。false は、前後の月にはみ出したマス
 */

/**
 * @param {number} value
 * @returns {string} 2 桁にそろえた文字
 */
function pad2(value) {
    return String(value).padStart(DATE_PART_LENGTH, '0');
}

/**
 * Date の曜日の番号（getUTCDay。0 が日曜）を、月曜始まりの格子の列（0 が月曜、6 が日曜）にする。
 * @param {number} jsWeekday
 * @returns {number}
 */
function mondayFirstIndex(jsWeekday) {
    return (jsWeekday + DAYS_PER_WEEK - 1) % DAYS_PER_WEEK;
}

/**
 * @param {Date} date
 * @returns {string} UTC での日付（YYYY-MM-DD）
 */
function toDateString(date) {
    return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

/**
 * URL の `YYYY-MM` の値を読む。
 * @param {string|null|undefined} value - URL にあった値。なければ null か undefined
 * @param {YearMonth} fallback - 値がない、読めない、ありえない年や月のときに返す月。今月を渡す
 * @returns {YearMonth}
 */
function parseMonthParam(value, fallback) {
    if (value === null || value === undefined) {
        return fallback;
    }
    const match = MONTH_PARAM_PATTERN.exec(value);
    if (match === null) {
        return fallback;
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    if (month < 1 || month > MONTHS_PER_YEAR || year < MIN_YEAR || year > MAX_YEAR) {
        return fallback;
    }
    return { year, month };
}

/**
 * @param {YearMonth} yearMonth
 * @returns {string} URL に持つ形（YYYY-MM）
 */
function formatMonthParam({ year, month }) {
    return `${year}-${pad2(month)}`;
}

/**
 * @param {YearMonth} yearMonth
 * @returns {string} 見出しに出す形。例: 2026年5月
 */
function formatMonthLabel({ year, month }) {
    return `${year}年${month}月`;
}

/**
 * 日付の入っている月を返す。「今日」から、今月を決めるのに使う。
 * @param {string} date - YYYY-MM-DD
 * @returns {YearMonth}
 * @throws {RangeError} date が YYYY-MM-DD の形でないとき
 */
function monthOfDate(date) {
    const match = DAY_PATTERN.exec(date);
    if (match === null) {
        throw new RangeError(`日付が YYYY-MM-DD の形ではありません: ${date}`);
    }
    return { year: Number(match[1]), month: Number(match[2]) };
}

/**
 * 月をずらす。年をまたぐ繰り上がりと繰り下がりを、正しく数える。
 * @param {YearMonth} yearMonth
 * @param {number} delta - ずらす月数。負なら前の月へ
 * @returns {YearMonth}
 */
function addMonths({ year, month }, delta) {
    const base = new Date(Date.UTC(year, month - 1 + delta, 1));
    return { year: base.getUTCFullYear(), month: base.getUTCMonth() + 1 };
}

/**
 * 月の、月曜始まりの格子を返す。
 * @param {YearMonth} yearMonth
 * @returns {CalendarCell[][]} 週の並び。どの週も 7 マス。4〜6 週。前後の月にはみ出すマスは、その月の実際の日付を持ち、inMonth が false
 */
function buildCalendarGrid({ year, month }) {
    const leadingDays = mondayFirstIndex(new Date(Date.UTC(year, month - 1, 1)).getUTCDay());
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const weekCount = Math.ceil((leadingDays + daysInMonth) / DAYS_PER_WEEK);
    return Array.from({ length: weekCount }, (_, weekIndex) =>
        Array.from({ length: DAYS_PER_WEEK }, (__, columnIndex) => {
            const cellDate = new Date(Date.UTC(year, month - 1, 1 - leadingDays + weekIndex * DAYS_PER_WEEK + columnIndex));
            return { date: toDateString(cellDate), day: cellDate.getUTCDate(), inMonth: cellDate.getUTCMonth() === month - 1 };
        }));
}

/**
 * 日付を、見出しに出す形にする。
 * @param {string} date - YYYY-MM-DD
 * @returns {string} 例: 5月14日(木)。YYYY-MM-DD の形でない値は、別の日に読み替えずに、そのまま返す
 */
function formatDayLabel(date) {
    const match = DAY_PATTERN.exec(date);
    if (match === null) {
        return date;
    }
    const [, year, month, day] = match.map(Number);
    const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    return `${month}月${day}日(${WEEKDAY_LABELS[mondayFirstIndex(weekday)]})`;
}

/**
 * @param {YearMonth} yearMonth
 * @returns {{from: string, to: string}} 月の初めと終わりの日付（YYYY-MM-DD。どちらも、その月に入る）
 */
function monthRange({ year, month }) {
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return { from: `${year}-${pad2(month)}-01`, to: `${year}-${pad2(month)}-${pad2(lastDay)}` };
}

/**
 * 件数を、マスの濃さの段階にする。
 * @param {number} count - その日の件数
 * @param {number} max - 濃さを比べる範囲（月や年）の、件数の最大
 * @returns {number} 0〜4。件数か最大が 0 以下なら 0。境目は「超える」で数えるので、割合がちょうど 0.5 なら 2
 */
function intensityLevel(count, max) {
    if (count <= 0 || max <= 0) {
        return 0;
    }
    const ratio = count / max;
    return 1 + INTENSITY_THRESHOLDS.filter(threshold => ratio > threshold).length;
}

export {
    WEEKDAY_LABELS, parseMonthParam, formatMonthParam, formatMonthLabel, monthOfDate, addMonths, buildCalendarGrid,
    formatDayLabel, monthRange, intensityLevel
};
