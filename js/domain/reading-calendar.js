// 読書の履歴を、カレンダーに出す形（日ごとの本、月の見出しの数、読書中の本）にまとめる
import { BookshelfNotFoundError } from './errors.js';
import { addDays } from './reading-history.js';

/** 本棚の絞り込みで、すべての本を選んだときの値 */
const ALL_BOOKS_SELECTION = 'all';
/** 本棚の絞り込みで、どの本棚にも入っていない本を選んだときの値 */
const UNSHELVED_SELECTION = 'unshelved';
/** いちばん新しい「読んだ」履歴が、今日からこの日数より前の本は、読書中の本に入れない（途中でやめた本が、いつまでも残らないようにする） */
const IN_PROGRESS_DAYS = 30;

/**
 * 1 日の内訳。
 * @typedef {Object} DayReading
 * @property {import('./reading-history.js').ReadingEntry[]} read - その日に読んだ履歴。履歴の並びの順
 * @property {import('./reading-history.js').ReadingEntry[]} opened - その日に開いたが、読み進めたかは分からない履歴
 * @property {import('./reading-history.js').ReadingEntry[]} pending - 日付が決まっておらず、その日が候補に入っている履歴
 */

/**
 * 月の見出しに出す数。
 * @typedef {Object} MonthSummary
 * @property {number} readDayCount - 読んだ日数。読んだ履歴のある日と、どの本かが分からない読んだ日を合わせて数える
 * @property {number} readBookCount - 読んだ冊数。同じ本を何日読んでも 1 冊
 * @property {number} finishedBookCount - 読み終えた冊数
 * @property {number} maxDayCount - 1 日に読んだ冊数の、その月の最大。マスの濃さを決めるのに使う
 * @property {boolean} hasAnyRecord - その月に、マスに出すものが 1 つでもあるか（読んだ、開いた、日付が決まっていない、読んだ日）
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
 * 読んだことが分かっている履歴か。「開いた」だけの履歴でも、利用者が読了を付けたものは、読んだ履歴として数える。
 * @param {import('./reading-history.js').ReadingEntry} entry
 * @returns {boolean}
 */
function isReadEntry(entry) {
    return entry.kind === 'read' || entry.finished !== null;
}

/**
 * @param {readonly import('./reading-history.js').ReadingEntry[]} entries
 * @returns {number} 履歴に出てくる本の冊数。同じ本は 1 冊に数える
 */
function countBooks(entries) {
    return new Set(entries.map(entry => entry.asin)).size;
}

/**
 * 本棚の絞り込みを、本ごとの判定にする。
 * @param {string} selection - ALL_BOOKS_SELECTION、UNSHELVED_SELECTION、本棚の ID のどれか
 * @param {readonly import('./user-data.js').Bookshelf[]} bookshelves
 * @returns {function(string): boolean} 本の ID を受け取り、絞り込みに合うかを返す
 * @throws {BookshelfNotFoundError} selection が、ない本棚の ID のとき
 */
function createBookshelfMatcher(selection, bookshelves) {
    if (selection === ALL_BOOKS_SELECTION) {
        return () => true;
    }
    if (selection === UNSHELVED_SELECTION) {
        const shelved = new Set(bookshelves.flatMap(bookshelf => bookshelf.books));
        return bookId => !shelved.has(bookId);
    }
    const bookshelf = bookshelves.find(candidate => candidate.id === selection);
    if (bookshelf === undefined) {
        throw new BookshelfNotFoundError(`絞り込みに選んだ本棚がありません: ${selection}`);
    }
    const members = new Set(bookshelf.books);
    return bookId => members.has(bookId);
}

/**
 * 履歴を、日ごとにまとめる。
 * @param {readonly import('./reading-history.js').ReadingEntry[]} entries - 取り消していない履歴
 * @returns {Map<string, DayReading>} 日付（YYYY-MM-DD）から、その日の内訳。何もない日は、入らない。
 *     日付が決まっていない履歴は、候補のすべての日の pending に入る
 */
function groupReadingByDay(entries) {
    const days = new Map();
    const dayReading = day => {
        if (!days.has(day)) {
            days.set(day, { read: [], opened: [], pending: [] });
        }
        return days.get(day);
    };
    for (const entry of entries) {
        if (entry.day === null) {
            entry.candidateDays.forEach(day => dayReading(day).pending.push(entry));
        } else {
            dayReading(entry.day)[isReadEntry(entry) ? 'read' : 'opened'].push(entry);
        }
    }
    return days;
}

/**
 * 読書インサイトの読んだ日のうち、どの本を読んだかが分からない日を返す。
 * @param {readonly string[]} insightReadDays - 読書インサイトの読んだ日
 * @param {readonly import('./reading-history.js').ReadingEntry[]} entries - 取り消していない、絞り込む前の履歴
 * @returns {string[]} 日付の決まった履歴が 1 つもない、読んだ日。insightReadDays の順
 */
function listUnknownReadDays(insightReadDays, entries) {
    const knownDays = new Set(entries.map(entry => entry.day));
    return insightReadDays.filter(day => !knownDays.has(day));
}

/**
 * 月の見出しに出す数を数える。日付が決まっていない履歴は、数えない。
 * @param {ReadonlyMap<string, DayReading>} dayReadings - groupReadingByDay の結果
 * @param {readonly string[]} unknownReadDays - どの本かが分からない、読んだ日
 * @param {{from: string, to: string}} range - 月の初めと終わりの日付
 * @returns {MonthSummary}
 */
function summarizeReadingMonth(dayReadings, unknownReadDays, { from, to }) {
    const isInMonth = day => day >= from && day <= to;
    const monthDays = [...dayReadings].filter(([day]) => isInMonth(day)).map(([, dayReading]) => dayReading);
    const readEntries = monthDays.flatMap(dayReading => dayReading.read);
    const unknownDayCount = unknownReadDays.filter(isInMonth).length;
    return {
        readDayCount: monthDays.filter(dayReading => dayReading.read.length > 0).length + unknownDayCount,
        readBookCount: countBooks(readEntries),
        finishedBookCount: countBooks(readEntries.filter(entry => entry.finished !== null)),
        maxDayCount: Math.max(0, ...monthDays.map(dayReading => countBooks(dayReading.read))),
        hasAnyRecord: monthDays.length > 0 || unknownDayCount > 0
    };
}

/**
 * 月にかかる履歴を選ぶ。日付が決まっていない履歴と、取り消した履歴を、月ごとに見せるのに使う。
 * @param {readonly import('./reading-history.js').ReadingEntry[]} entries
 * @param {{from: string, to: string}} range - 月の初めと終わりの日付
 * @returns {import('./reading-history.js').ReadingEntry[]} 日付が月に入る履歴と、日付が決まっておらず、候補の日のどれかが月に入る履歴。entries の順
 */
function selectEntriesInMonth(entries, { from, to }) {
    const isInMonth = day => day >= from && day <= to;
    return entries.filter(entry => (entry.day === null ? entry.candidateDays.some(isInMonth) : isInMonth(entry.day)));
}

/**
 * 読んでいる途中の本を返す。
 * @param {readonly import('./reading-history.js').ReadingEntry[]} entries - 取り消していない履歴
 * @param {string} today - 今日の日付（YYYY-MM-DD）
 * @returns {import('./reading-history.js').ReadingEntry[]} 本ごとの、いちばん新しい「読んだ」履歴のうち、読了が付いておらず、
 *     IN_PROGRESS_DAYS 日以内のもの。新しい順。日付が決まっていない履歴は、候補のいちばん後の日で比べる。
 *     読んだ位置の控えからの履歴だけを見る。セッションからの履歴は、位置がなく、読み終えたかを決められないので、
 *     入れると、読み終えた本も、読んでいる途中に並ぶ。ただし、セッションからの履歴に、手で読了を付けた本は、
 *     その履歴が、いちばん新しい控えからの履歴の期間より前でなければ、外す
 */
function listBooksInProgress(entries, today) {
    const finishedSessions = entries.filter(entry => entry.basis === 'sessions' && entry.finished !== null);
    const isFinishedBySession = latest => finishedSessions
        .some(entry => entry.asin === latest.asin && Date.parse(entry.periodEndedAt) >= Date.parse(latest.periodStartedAt));
    const latestByBook = new Map();
    for (const entry of entries.filter(candidate => candidate.basis === 'positions' && isReadEntry(candidate))) {
        const latest = latestByBook.get(entry.asin);
        if (latest === undefined || entry.periodEndedAt >= latest.periodEndedAt) {
            latestByBook.set(entry.asin, entry);
        }
    }
    const oldestDay = addDays(today, -IN_PROGRESS_DAYS);
    return [...latestByBook.values()]
        .filter(entry => entry.finished === null && !isFinishedBySession(entry) && (entry.day ?? entry.candidateDays.at(-1)) >= oldestDay)
        .sort((left, right) => compareText(right.periodEndedAt, left.periodEndedAt) || compareText(left.asin, right.asin));
}

export {
    ALL_BOOKS_SELECTION, UNSHELVED_SELECTION, IN_PROGRESS_DAYS, isReadEntry, countBooks, createBookshelfMatcher, groupReadingByDay,
    listUnknownReadDays, summarizeReadingMonth, selectEntriesInMonth, listBooksInProgress
};
