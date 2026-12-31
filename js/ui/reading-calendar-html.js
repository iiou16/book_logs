/**
 * 読書と購入のカレンダーの、本のアプリに固有の HTML（マスの印、月の見出しの数、内訳のカード、読書中の本、本 1 冊の出し方、読了の印）。
 */
import { formatDayLabel } from '../domain/calendar-grid.js';
import { html, safeUrlOrNull } from './html.js';

/** 読了の印。位置が終わりに達した読了、推定の読了、手で付けた読了を、見分けられるようにする */
const FINISHED_LABELS = Object.freeze({
    'reached-end': '✔ 読了',
    estimated: '≈ 読了（推定）',
    manual: '✎ 読了（手で付けた）'
});
const OPENED_LABEL = '開いた（読み進めたかは分からない）';

/**
 * 画面に出す、本 1 冊の説明。
 * @typedef {Object} BookDescription
 * @property {string} bookId
 * @property {string} title - 題名。蔵書にない本は、本の ID を使った、代わりの文
 * @property {string|null} seriesName - シリーズの名前。シリーズに入っていなければ null
 * @property {string|null} coverImageUrl - 表紙画像の URL。なければ null
 * @property {boolean} isInLibrary - 蔵書にある本か。ない本は、詳細を開けない
 */

/**
 * @param {string} bookId
 * @param {string|null} importedTitle - 取り込んだ読書の記録にあった題名。なければ null
 * @returns {string} 蔵書にない本（借りて返した本、一覧を取得し直していない本、蔵書から消した本）の、題名として出す文
 */
function formatMissingBookTitle(bookId, importedTitle) {
    return importedTitle === null ? `蔵書にない本（${bookId}）` : `${importedTitle}（蔵書にない本）`;
}

const MILLISECONDS_PER_MINUTE = 60 * 1000;
const MINUTES_PER_HOUR = 60;

/**
 * @param {number} millis - 読んだ時間（ミリ秒）
 * @returns {string} 分に四捨五入した、「25 分」「1 時間 5 分」の形。30 秒に満たなければ「1 分未満」。0 なら「0 分」
 */
function formatReadingTime(millis) {
    if (millis === 0) {
        return '0 分';
    }
    const minutes = Math.round(millis / MILLISECONDS_PER_MINUTE);
    if (minutes < 1) {
        return '1 分未満';
    }
    const hours = Math.floor(minutes / MINUTES_PER_HOUR);
    return hours === 0 ? `${minutes} 分` : `${hours} 時間 ${minutes % MINUTES_PER_HOUR} 分`;
}

/**
 * @param {import('../domain/reading-history.js').ReadingEntry} entry
 * @returns {import('./html.js').SafeHtml|null} 取り込んだ読書の記録からの履歴であることと、読んだ時間を伝える印。控えからの履歴なら null
 */
function renderSessionBadgeOrNull(entry) {
    if (entry.basis !== 'sessions') {
        return null;
    }
    const time = entry.readingMillis === null ? '読んだ時間の記録なし' : `読んだ時間 ${formatReadingTime(entry.readingMillis)}`;
    return html`<span class="reading-badge reading-badge--session" data-basis="sessions">取り込んだ記録（${time}）</span>`;
}

/**
 * 表紙・タイトル・シリーズを並べる。
 * @param {BookDescription} book
 * @returns {import('./html.js').SafeHtml}
 */
function renderBookSummary(book) {
    const coverUrl = safeUrlOrNull(book.coverImageUrl);
    return html`${coverUrl === null
        ? html`<span class="reading-book__cover reading-book__cover--none" aria-hidden="true">📖</span>`
        : html`<img class="reading-book__cover" src="${coverUrl}" alt="" loading="lazy">`}
        <span class="reading-book__text">
            <span class="reading-book__title">${book.title}</span>
            ${book.seriesName === null ? null : html`<span class="reading-book__series">${book.seriesName}</span>`}
        </span>`;
}

/**
 * @param {import('../domain/reading-history.js').ReadingEntry} entry
 * @returns {import('./html.js').SafeHtml|null} 読了の印。読了が付いていなければ null
 */
function renderFinishedBadgeOrNull(entry) {
    if (entry.finished === null) {
        return null;
    }
    return html`<span class="reading-badge reading-badge--finished" data-finished="${entry.finished}">${FINISHED_LABELS[entry.finished]}</span>`;
}

/**
 * 1 日のマスに足す印を組み立てる。
 * @param {import('../domain/reading-calendar.js').DayReading|null} dayReading - その日の内訳。何もない日は null
 * @param {boolean} isUnknownReadDay - どの本かが分からない、読んだ日か
 * @returns {import('./html.js').SafeHtml|null} 足す印がなければ null
 */
function renderDayMarksOrNull(dayReading, isUnknownReadDay) {
    const marks = [];
    if (dayReading !== null && dayReading.read.some(entry => entry.finished !== null)) {
        marks.push(html`<span class="cal__mark cal__mark--finished" title="読み終えた本があります">✔</span>`);
    }
    if (dayReading !== null && dayReading.opened.length > 0) {
        marks.push(html`<span class="cal__mark cal__mark--opened" title="${OPENED_LABEL}">開 ${dayReading.opened.length}</span>`);
    }
    if (dayReading !== null && dayReading.pending.length > 0) {
        marks.push(html`<span class="cal__mark cal__mark--pending" title="日付が決まっていない履歴（この日かもしれない）">？${dayReading.pending.length}</span>`);
    }
    if (isUnknownReadDay) {
        marks.push(html`<span class="cal__mark cal__mark--read-day" title="読んだ日（どの本かは分からない）">読んだ日</span>`);
    }
    return marks.length === 0 ? null : html`<span class="cal__marks">${marks}</span>`;
}

/**
 * @param {import('../domain/reading-calendar.js').MonthSummary} summary
 * @returns {import('./html.js').SafeHtml} 月の見出しに出す、読んだ日数、読んだ冊数、読み終えた冊数。後ろに、買った冊数を続けられるように、区切りで終える
 */
function renderMonthSummary(summary) {
    return html`読んだ日 <strong data-summary="read-days">${summary.readDayCount}</strong> 日 ・
        読んだ本 <strong data-summary="read-books">${summary.readBookCount}</strong> 冊 ・
        読み終えた本 <strong data-summary="finished-books">${summary.finishedBookCount}</strong> 冊 ・ `;
}

/**
 * @param {import('../domain/purchase-history.js').PurchaseMonthSummary} summary
 * @returns {import('./html.js').SafeHtml} 月の見出しに出す、買った冊数
 */
function renderPurchaseMonthSummary(summary) {
    return html`買った本 <strong data-summary="bought-books">${summary.boughtBookCount}</strong> 冊`;
}

/**
 * @param {readonly import('../domain/reading-history.js').ReadingEntry[]} entries
 * @param {function(string): BookDescription} describeBook
 * @returns {import('./html.js').SafeHtml}
 */
function renderHoverCardList(entries, describeBook) {
    return html`<ul class="cal__hovercard-list">${entries.map(entry => html`<li class="cal__hovercard-item reading-book">
        ${renderBookSummary(describeBook(entry.asin))}${renderFinishedBadgeOrNull(entry)}
    </li>`)}</ul>`;
}

/**
 * 日にマウスを載せたときに出す、その日の内訳のカードの中身。読むだけで、操作はできない。
 * @param {string} date - YYYY-MM-DD
 * @param {import('../domain/reading-calendar.js').DayReading} dayReading
 * @param {function(string): BookDescription} describeBook
 * @returns {import('./html.js').SafeHtml}
 */
function renderHoverCard(date, dayReading, describeBook) {
    return html`<div class="cal__hovercard-title">${formatDayLabel(date)}</div>
        ${renderHoverCardList(dayReading.read, describeBook)}
        ${dayReading.opened.length === 0 ? null : html`<p class="cal__hovercard-note">${OPENED_LABEL}</p>
            ${renderHoverCardList(dayReading.opened, describeBook)}`}`;
}

/**
 * 「買った本」を出しているときの、その日の内訳のカードの中身。読むだけで、操作はできない。
 * @param {string} date - YYYY-MM-DD
 * @param {readonly BookDescription[]} books - その日に買った本
 * @returns {import('./html.js').SafeHtml}
 */
function renderPurchaseHoverCard(date, books) {
    return html`<div class="cal__hovercard-title">${formatDayLabel(date)}に買った本</div>
        <ul class="cal__hovercard-list">${books.map(book => html`<li class="cal__hovercard-item reading-book">${renderBookSummary(book)}</li>`)}</ul>`;
}

/**
 * 読んでいる途中の本の並び。
 * @param {readonly import('../domain/reading-history.js').ReadingEntry[]} entries - 本ごとの、いちばん新しい「読んだ」履歴
 * @param {function(string): BookDescription} describeBook
 * @returns {import('./html.js').SafeHtml}
 */
function renderReadingNow(entries, describeBook) {
    return html`${entries.map(entry => {
        const book = describeBook(entry.asin);
        return html`<li>${book.isInLibrary
            ? html`<button type="button" class="reading-book reading-book--link" data-action="open-book" data-book-id="${book.bookId}">
                ${renderBookSummary(book)}</button>`
            : html`<span class="reading-book">${renderBookSummary(book)}</span>`}</li>`;
    })}`;
}

export {
    OPENED_LABEL, formatMissingBookTitle, formatReadingTime, renderBookSummary, renderFinishedBadgeOrNull, renderSessionBadgeOrNull, renderDayMarksOrNull, renderMonthSummary,
    renderPurchaseMonthSummary, renderHoverCard, renderPurchaseHoverCard, renderReadingNow
};
