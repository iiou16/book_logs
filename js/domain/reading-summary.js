// 読書の履歴から、サマリーの集計に渡す記録を選び、本のアプリに固有の数（読んだ日数、読了、読書中、確かめるものの件数）を数える
import { countBooks, isReadEntry, listBooksInProgress, listUnknownReadDays } from './reading-calendar.js';

const YEAR_LENGTH = 'YYYY'.length;
const MONTH_LENGTH = 'YYYY-MM'.length;

/**
 * 集計に渡す、「1 冊を、ある日に読んだ」記録。
 * @typedef {Object} ReadRecord
 * @property {string} asin
 * @property {string} month - 読んだ月（YYYY-MM）。日付が決まっていない履歴は、候補のいちばん後の日の月
 * @property {string|null} date - 読んだ日付（YYYY-MM-DD）。日付が決まっていない履歴は null
 */

/**
 * 本のアプリに固有の数。
 * @typedef {Object} ReadingFigures
 * @property {number} readDayCount - 読んだ日数。読んだ履歴のある日と、どの本かが分からない読んだ日を合わせて数える
 * @property {string[]} unknownReadDays - 期間の中の、どの本かが分からない読んだ日（読書インサイトの読んだ日のうち、日付の決まった履歴がない日）。古い順
 * @property {number} finishedBookCount - 読み終えた冊数。同じ本を 2 度読み終えても 1 冊
 * @property {number} inProgressBookCount - いまの読書中の冊数。期間の指定に関わらない
 * @property {number} openedOnlyCount - 「開いた」だけで、読み進めたかが分からない履歴の件数。集計に入れていない
 * @property {{month: string, count: number}[]} pendingMonths - 日付が決まっていない履歴の、月ごとの件数。古い順
 * @property {{month: string, count: number}[]} estimatedMonths - 推定の読了の、月ごとの件数。古い順
 * @property {number} unmatchedCount - 当てはまらなくなった直しの件数。期間の指定に関わらない
 */

/**
 * 履歴を、どの日の分として数えるかを返す。
 * @param {import('./reading-history.js').ReadingEntry} entry
 * @returns {string} 読んだ日付。決まっていなければ、候補のいちばん後の日（読書中の本を、最後に読んでからの日数で選ぶときと、同じ数え方）
 */
function countedDay(entry) {
    return entry.day ?? entry.candidateDays.at(-1);
}

/**
 * @param {string} day - YYYY-MM-DD
 * @returns {number}
 */
function yearOfDay(day) {
    return Number(day.slice(0, YEAR_LENGTH));
}

/**
 * @param {string} day - YYYY-MM-DD
 * @param {number|null} year - 集計する年。全期間なら null
 * @returns {boolean}
 */
function isInPeriod(day, year) {
    return year === null || yearOfDay(day) === year;
}

/**
 * 履歴を、月ごとに数える。
 * @param {readonly import('./reading-history.js').ReadingEntry[]} entries
 * @returns {{month: string, count: number}[]} 件数のある月だけ。古い順
 */
function countEntriesByMonth(entries) {
    const counts = new Map();
    for (const entry of entries) {
        const month = countedDay(entry).slice(0, MONTH_LENGTH);
        counts.set(month, (counts.get(month) ?? 0) + 1);
    }
    return [...counts].map(([month, count]) => ({ month, count })).sort((left, right) => (left.month < right.month ? -1 : 1));
}

/**
 * 履歴から、「1 冊を、ある日に読んだ」記録を選ぶ。
 * 「開いた」だけの履歴は入れない。同じ日に、同じ本の履歴が 2 件あっても、1 件にする。
 * @param {readonly import('./reading-history.js').ReadingEntry[]} entries - 直しを重ねた、取り消していない履歴
 * @returns {ReadRecord[]} entries の順
 */
function listReadRecords(entries) {
    const seen = new Set();
    const records = [];
    for (const entry of entries.filter(isReadEntry)) {
        const key = `${entry.asin}:${entry.day}`;
        if (entry.day !== null && seen.has(key)) {
            continue;
        }
        seen.add(key);
        records.push({ asin: entry.asin, month: countedDay(entry).slice(0, MONTH_LENGTH), date: entry.day });
    }
    return records;
}

/**
 * 本のアプリに固有の数を数える。
 * @param {import('./reading-corrections.js').CorrectedReadingHistory} history - 直しを重ねた履歴
 * @param {readonly string[]} insightReadDays - 読書インサイトの読んだ日
 * @param {{year: number|null, today: string}} options - year は、集計する年。null なら全期間。today は、今日の日付（YYYY-MM-DD）
 * @returns {ReadingFigures}
 */
function countReadingFigures(history, insightReadDays, { year, today }) {
    const scoped = history.entries.filter(entry => isInPeriod(countedDay(entry), year));
    const read = scoped.filter(isReadEntry);
    const unknownReadDays = listUnknownReadDays(insightReadDays, history.entries).filter(day => isInPeriod(day, year)).sort();
    return {
        readDayCount: new Set(read.filter(entry => entry.day !== null).map(entry => entry.day)).size + unknownReadDays.length,
        unknownReadDays,
        finishedBookCount: countBooks(read.filter(entry => entry.finished !== null)),
        inProgressBookCount: listBooksInProgress(history.entries, today).length,
        openedOnlyCount: scoped.length - read.length,
        pendingMonths: countEntriesByMonth(scoped.filter(entry => entry.day === null)),
        estimatedMonths: countEntriesByMonth(read.filter(entry => entry.finished === 'estimated')),
        unmatchedCount: history.unmatchedCorrections.length
    };
}

/**
 * 期間に選べる年を返す。本ごとの記録がない年でも、読書インサイトの読んだ日があれば、選べるようにする。
 * @param {readonly number[]} recordYears - 記録のある年
 * @param {readonly string[]} insightReadDays - 読書インサイトの読んだ日
 * @returns {number[]} いちばん古い年から、いちばん新しい年まで。間の年も入る。どちらもなければ空
 */
function listReadingYears(recordYears, insightReadDays) {
    const years = [...recordYears, ...insightReadDays.map(yearOfDay)];
    if (years.length === 0) {
        return [];
    }
    const firstYear = Math.min(...years);
    return Array.from({ length: Math.max(...years) - firstYear + 1 }, (_, index) => firstYear + index);
}

/**
 * ヒートマップに出す年を決める。
 * @param {number|null} recordHeatmapYear - 集計が決めた年（年を選んでいれば、その年）。全期間で、記録がなければ null
 * @param {readonly string[]} unknownReadDays - 期間の中の、どの本かが分からない読んだ日
 * @returns {number|null} recordHeatmapYear。それが null なら、読んだ日のいちばん新しい年。どちらもなければ null
 */
function decideHeatmapYear(recordHeatmapYear, unknownReadDays) {
    if (recordHeatmapYear !== null || unknownReadDays.length === 0) {
        return recordHeatmapYear;
    }
    return Math.max(...unknownReadDays.map(yearOfDay));
}

/**
 * 読んだ位置の控えからの数（手で付けていない読了、読書中の本）を、いつからの分として数えているかを返す。
 * @param {readonly import('./reading-log.js').ReadingSnapshot[]} snapshots - 読んだ位置の控え
 * @param {function(Date): string} toLocalDay - 日時を、この PC の時刻での日付にする
 * @returns {string|null} いちばん古い控えを取得した日付（YYYY-MM-DD）。控えがなければ null
 */
function findTrackingStartDayOrNull(snapshots, toLocalDay) {
    if (snapshots.length === 0) {
        return null;
    }
    return toLocalDay(new Date(Math.min(...snapshots.map(snapshot => Date.parse(snapshot.fetchedAt)))));
}

/**
 * 取り込んだ読書のセッションの記録が、いつからの分かを返す。
 * @param {readonly import('./reading-sessions.js').SessionImport[]} sessionImports - 読書のセッションの記録
 * @param {function(Date): string} toLocalDay - 日時を、この PC の時刻での日付にする
 * @returns {string|null} いちばん古いセッションの日付（YYYY-MM-DD）。セッションが 1 つもなければ null
 */
function findSessionStartDayOrNull(sessionImports, toLocalDay) {
    // 取り込みがたまると、セッションは何十万件にもなりうるので、Math.min に広げて渡さない（引数の数の上限を超える）
    const firstBeganAt = sessionImports.flatMap(sessionImport => sessionImport.sessions)
        .reduce((first, session) => Math.min(first, Date.parse(session.startedAt ?? session.endedAt)), Infinity);
    return firstBeganAt === Infinity ? null : toLocalDay(new Date(firstBeganAt));
}

export {
    listReadRecords, countReadingFigures, listReadingYears, decideHeatmapYear, findTrackingStartDayOrNull, findSessionStartDayOrNull
};
