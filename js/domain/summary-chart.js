/**
 * サマリーのグラフ（年別・月別・週別の棒、年間ヒートマップ、曜日別）を出すための計算。
 *
 * 月は `YYYY-MM`、日付は `YYYY-MM-DD` の文字列のまま扱い、時間帯の変換を挟まない。日付の組み立てと分解は、UTC でそろえる。
 * 何の件数を出すグラフかを知らない。ほかのアプリでも、そのまま使えるようにするためである。
 */

const MONTH_PATTERN = /^(\d{4})-(\d{2})$/;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAYS_PER_WEEK = 7;
const MONTHS_PER_YEAR = 12;
const DATE_PART_LENGTH = 2;
const PERCENT = 100;

/** 月別と週別の棒グラフに出す、直近の件数（か月、週）。長い期間でも、棒が増えすぎないようにする。全体は、年別で見る */
const TREND_RECENT_WINDOW = 24;

/** 縦軸の目盛りの、おおよその本数。実際の間隔は、1・2・5 の系列に丸める */
const TREND_AXIS_TARGET_TICKS = 4;
/** 目盛りの間隔に使う、切りのよい数（10 の累乗に掛ける）。小さい順 */
const NICE_STEP_UNITS = Object.freeze([1, 2, 5, 10]);

/**
 * 件数を持つもの。
 * @typedef {Object} Counted
 * @property {number} count
 */

/**
 * 棒グラフの縦軸。
 * @typedef {Object} TrendAxis
 * @property {number} axisMax - 棒の長さの 100 % に当たる値。step の倍数で、件数の最大以上の、いちばん小さい値
 * @property {number} step - 目盛りの間隔。1・2・5 の系列の整数。件数がなければ 0
 * @property {number[]} ticks - 目盛りの値（step、step の 2 倍、…、axisMax）。0 は入らない。件数がなければ空
 */

/**
 * @param {number} value
 * @returns {string} 2 桁にそろえた文字
 */
function pad2(value) {
    return String(value).padStart(DATE_PART_LENGTH, '0');
}

/**
 * @param {string} date - YYYY-MM-DD
 * @returns {Date} UTC の 0 時
 * @throws {RangeError} date が YYYY-MM-DD の形でないとき
 */
function parseDateUtc(date) {
    const match = DATE_PATTERN.exec(date);
    if (match === null) {
        throw new RangeError(`日付が YYYY-MM-DD の形ではありません: ${date}`);
    }
    return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

/**
 * Date の曜日の番号（getUTCDay。0 が日曜）を、月曜始まりの並び（0 が月曜、6 が日曜）にする。
 * @param {number} jsWeekday
 * @returns {number}
 */
function mondayFirstIndex(jsWeekday) {
    return (jsWeekday + DAYS_PER_WEEK - 1) % DAYS_PER_WEEK;
}

/**
 * @param {readonly Counted[]} items
 * @returns {number} 件数の最大。空なら 0
 */
function maxCount(items) {
    return items.reduce((max, item) => Math.max(max, item.count), 0);
}

/**
 * 棒の長さを、最大に対する割合にする。
 * @param {number} count
 * @param {number} max - 100 % に当たる値
 * @returns {number} 0〜100。件数か最大が 0 以下なら 0
 */
function barLengthPercent(count, max) {
    if (max <= 0 || count <= 0) {
        return 0;
    }
    return (count / max) * PERCENT;
}

/**
 * 件数の最大から、縦軸の上限と、目盛りを決める。目盛りが 4 本ほどになる間隔を、1・2・5 の系列に丸める。
 * 棒を axisMax に対する割合で描くと、目盛りの線が、切りのよい高さに乗る。
 * @param {number} max - 件数の最大
 * @returns {TrendAxis} max が 0 以下なら、目盛りのない軸
 */
function trendAxis(max) {
    if (max <= 0) {
        return { axisMax: 0, step: 0, ticks: [] };
    }
    const rawStep = max / TREND_AXIS_TARGET_TICKS;
    const magnitude = 10 ** Math.floor(Math.log10(rawStep));
    const niceUnit = NICE_STEP_UNITS.find(unit => rawStep / magnitude <= unit);
    // 件数は整数なので、間隔を 1 より細かくしない
    const step = Math.max(1, Math.round(niceUnit * magnitude));
    const axisMax = Math.ceil(max / step) * step;
    const ticks = Array.from({ length: axisMax / step }, (_, index) => (index + 1) * step);
    return { axisMax, step, ticks };
}

/**
 * @param {string} month - YYYY-MM
 * @returns {string} 棒の下に出す、短い形。例: 3月。YYYY-MM の形でない値は、そのまま返す
 */
function monthShortLabel(month) {
    const match = MONTH_PATTERN.exec(month);
    return match === null ? month : `${Number(match[2])}月`;
}

/**
 * @param {string} month - YYYY-MM
 * @returns {string} 読み上げに使う、省かない形。例: 2026年3月。YYYY-MM の形でない値は、そのまま返す
 */
function monthFullLabel(month) {
    const match = MONTH_PATTERN.exec(month);
    return match === null ? month : `${match[1]}年${Number(match[2])}月`;
}

/**
 * @param {string} month - YYYY-MM
 * @returns {number} 年
 * @throws {RangeError} month が YYYY-MM の形でないとき
 */
function monthYear(month) {
    const match = MONTH_PATTERN.exec(month);
    if (match === null) {
        throw new RangeError(`月が YYYY-MM の形ではありません: ${month}`);
    }
    return Number(match[1]);
}

/**
 * @template T
 * @param {readonly T[]} buckets - 古い順に並んだ、月ごとや週ごとの件数
 * @returns {T[]} 末尾の TREND_RECENT_WINDOW 件。それより少なければ、すべて
 */
function takeRecentBuckets(buckets) {
    return buckets.slice(-TREND_RECENT_WINDOW);
}

/**
 * 月ごとの件数を、年ごとにまとめる。
 * @param {readonly {month: string, count: number}[]} monthly - 月（YYYY-MM）ごとの件数
 * @returns {{year: number, count: number}[]} いちばん古い年から、いちばん新しい年まで。間の、件数が 0 の年も入れる
 *     （抜かすと、時間の軸がゆがむ）。monthly が空なら空
 * @throws {RangeError} month が YYYY-MM の形でないとき
 */
function yearlyBuckets(monthly) {
    const sums = new Map();
    for (const { month, count } of monthly) {
        const year = monthYear(month);
        sums.set(year, (sums.get(year) ?? 0) + count);
    }
    if (sums.size === 0) {
        return [];
    }
    const firstYear = Math.min(...sums.keys());
    const lastYear = Math.max(...sums.keys());
    return Array.from({ length: lastYear - firstYear + 1 }, (_, index) => {
        const year = firstYear + index;
        return { year, count: sums.get(year) ?? 0 };
    });
}

/**
 * @param {number} year
 * @returns {import('./calendar-grid.js').YearMonth[]} その年の 12 か月。ヒートマップを、月ごとの格子で並べるのに使う
 */
function heatmapMonths(year) {
    return Array.from({ length: MONTHS_PER_YEAR }, (_, index) => ({ year, month: index + 1 }));
}

/**
 * @param {readonly {date: string, count: number}[]} daily - 日付（YYYY-MM-DD）ごとの件数
 * @returns {Map<string, number>} 日付から件数
 */
function dailyCountMap(daily) {
    return new Map(daily.map(({ date, count }) => [date, count]));
}

/**
 * @param {string} date - YYYY-MM-DD
 * @returns {string} その日の入っている週の、月曜の日付（YYYY-MM-DD）
 * @throws {RangeError} date が YYYY-MM-DD の形でないとき
 */
function isoWeekStart(date) {
    const day = parseDateUtc(date);
    const monday = new Date(Date.UTC(
        day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() - mondayFirstIndex(day.getUTCDay())
    ));
    return `${monday.getUTCFullYear()}-${pad2(monday.getUTCMonth() + 1)}-${pad2(monday.getUTCDate())}`;
}

/**
 * 日ごとの件数を、月曜始まりの週ごとにまとめる。
 * @param {readonly {date: string, count: number}[]} daily
 * @returns {{weekStart: string, count: number}[]} 件数のある週だけ。古い順。weekStart は、その週の月曜の日付
 * @throws {RangeError} date が YYYY-MM-DD の形でないとき
 */
function weeklyBuckets(daily) {
    const sums = new Map();
    for (const { date, count } of daily) {
        const weekStart = isoWeekStart(date);
        sums.set(weekStart, (sums.get(weekStart) ?? 0) + count);
    }
    return [...sums].map(([weekStart, count]) => ({ weekStart, count }))
        .sort((left, right) => (left.weekStart < right.weekStart ? -1 : 1));
}

/**
 * 日ごとの件数を、曜日ごとにまとめる。
 * @param {readonly {date: string, count: number}[]} daily
 * @returns {number[]} 長さ 7。0 番目が月曜、6 番目が日曜（calendar-grid.js の WEEKDAY_LABELS と同じ並び）。件数のない曜日は 0
 * @throws {RangeError} date が YYYY-MM-DD の形でないとき
 */
function weekdayTotals(daily) {
    const totals = Array.from({ length: DAYS_PER_WEEK }, () => 0);
    for (const { date, count } of daily) {
        totals[mondayFirstIndex(parseDateUtc(date).getUTCDay())] += count;
    }
    return totals;
}

/**
 * @param {string} date - YYYY-MM-DD
 * @returns {string} 棒の下に出す、短い形。例: 3/9。YYYY-MM-DD の形でない値は、そのまま返す
 */
function monthDayLabel(date) {
    const match = DATE_PATTERN.exec(date);
    return match === null ? date : `${Number(match[2])}/${Number(match[3])}`;
}

/**
 * @param {string} date - YYYY-MM-DD
 * @returns {string} その日の入っている月（YYYY-MM）
 * @throws {RangeError} date が YYYY-MM-DD の形でないとき
 */
function dateYearMonth(date) {
    const match = DATE_PATTERN.exec(date);
    if (match === null) {
        throw new RangeError(`日付が YYYY-MM-DD の形ではありません: ${date}`);
    }
    return `${match[1]}-${match[2]}`;
}

export {
    TREND_RECENT_WINDOW, maxCount, barLengthPercent, trendAxis, monthShortLabel, monthFullLabel, monthYear, takeRecentBuckets, yearlyBuckets,
    heatmapMonths, dailyCountMap, isoWeekStart, weeklyBuckets, weekdayTotals, monthDayLabel, dateYearMonth
};
