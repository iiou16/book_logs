/**
 * カレンダーの横のパネルの HTML。その日の一覧（読書の履歴と、買った本）と、履歴を直す操作（日付を決める、読了を付ける・外す、取り消す・戻す、直しを消す）を出す。
 * 履歴を一から足す操作は、置かない。
 */
import { formatDayLabel } from '../domain/calendar-grid.js';
import { isReadEntry } from '../domain/reading-calendar.js';
import { html } from './html.js';
import { OPENED_LABEL, renderBookSummary, renderFinishedBadgeOrNull, renderSessionBadgeOrNull } from './reading-calendar-html.js';

/**
 * パネルに出す、履歴 1 件。
 * @typedef {Object} PanelEntry
 * @property {import('../domain/reading-history.js').ReadingEntry} entry
 * @property {import('./reading-calendar-html.js').BookDescription} book
 * @property {string[]} periodDays - 読んだ日付に選べる日（控えからの履歴は、期間にかかる日付。セッションからの履歴は、その日だけ。古い順）
 * @property {boolean} isCorrected - 手での直しが、保存されているか（日付が期間にかからなくなって、履歴に重なっていない直しも含む）
 * @property {boolean} isDismissed - 取り消した履歴か
 */

/**
 * パネルに出すもの。
 * @typedef {Object} PanelContent
 * @property {string} title
 * @property {string} emptyText - sections のどのまとまりにも項目がないときに出す文
 * @property {PanelSection[]} sections - 主なまとまり
 * @property {PanelSection[]} supplements - 主なまとまりの後に添えるまとまり。項目があっても、emptyText は消えない
 */

/**
 * パネルのまとまり。
 * @typedef {Object} PanelSection
 * @property {string|null} heading - 見出し。付けないなら null
 * @property {import('./html.js').SafeHtml[]} items - 並べる項目（li 要素）
 */

/**
 * @param {import('./reading-calendar-html.js').BookDescription} book
 * @returns {import('./html.js').SafeHtml} 本の出し方。蔵書にある本は、押すと詳細を開くボタンにする
 */
function renderPanelBook(book) {
    if (!book.isInLibrary) {
        return html`<span class="reading-book">${renderBookSummary(book)}</span>`;
    }
    return html`<button type="button" class="reading-book reading-book--link" data-action="open-book" data-book-id="${book.bookId}">
        ${renderBookSummary(book)}</button>`;
}

/**
 * @param {PanelEntry} panelEntry
 * @returns {import('./html.js').SafeHtml} 履歴の種類（読んだ、開いた、日付が決まっていない、取り消した）と、取り込んだ記録からの履歴であること、読了、手で直した値の印
 */
function renderEntryBadges({ entry, isDismissed }) {
    const dayBadge = entry.day === null
        ? html`<span class="reading-badge reading-badge--pending">日付が決まっていない（${formatDayLabel(entry.candidateDays[0])}〜${formatDayLabel(entry.candidateDays.at(-1))}）</span>`
        : html`<span class="reading-badge reading-badge--day">${formatDayLabel(entry.day)}</span>`;
    return html`${isDismissed ? html`<span class="reading-badge reading-badge--dismissed">取り消した履歴</span>` : null}
        ${dayBadge}
        ${entry.daySource === 'manual' ? html`<span class="reading-badge reading-badge--manual" data-manual="day">✎ 手で決めた日付</span>` : null}
        ${isReadEntry(entry)
        ? html`<span class="reading-badge reading-badge--read">読んだ</span>`
        : html`<span class="reading-badge reading-badge--opened">${OPENED_LABEL}</span>`}
        ${renderSessionBadgeOrNull(entry)}
        ${renderFinishedBadgeOrNull(entry)}`;
}

/**
 * 読んだ日付を選ぶ欄。選べるのは、periodDays の日付だけにする。
 * 今の値は data-value に持たせる。描いた後に、呼び出し元が、選択欄の値に合わせる。
 * @param {PanelEntry} panelEntry
 * @returns {import('./html.js').SafeHtml|null} 期間が 1 日だけで、選ぶ余地がなければ null
 */
function renderDaySelectOrNull({ entry, periodDays }) {
    if (periodDays.length <= 1) {
        return null;
    }
    const isManual = entry.daySource === 'manual';
    let autoLabel = '決まりに戻す';
    if (!isManual) {
        autoLabel = entry.day === null ? '決めない（決まりでは決まらない）' : `決まりどおり（${formatDayLabel(entry.day)}）`;
    }
    return html`<label class="daypanel__day">読んだ日
        <select data-action="set-day" data-value="${isManual ? entry.day : ''}">
            <option value="">${autoLabel}</option>
            ${periodDays.map(day => html`<option value="${day}">${formatDayLabel(day)}</option>`)}
        </select>
    </label>`;
}

/**
 * 履歴 1 件と、それを直す操作を組み立てる。
 * @param {PanelEntry} panelEntry
 * @returns {import('./html.js').SafeHtml} li 要素
 */
function renderEntryItem(panelEntry) {
    const { entry, book, isCorrected, isDismissed } = panelEntry;
    return html`<li class="daypanel__item" data-entry-id="${entry.entryId}">
        ${renderPanelBook(book)}
        <div class="daypanel__badges">${renderEntryBadges(panelEntry)}</div>
        <div class="daypanel__controls">
            ${isDismissed ? null : renderDaySelectOrNull(panelEntry)}
            ${isDismissed ? null : html`<button type="button" class="btn btn-small" data-action="${entry.finished === null ? 'mark-finished' : 'unmark-finished'}">
                ${entry.finished === null ? '読了を付ける' : '読了を外す'}</button>`}
            ${isDismissed
        ? html`<button type="button" class="btn btn-small" data-action="restore">取り消しを戻す</button>`
        : html`<button type="button" class="btn btn-small" data-action="dismiss">履歴を取り消す</button>`}
            ${isCorrected ? html`<button type="button" class="btn btn-small" data-action="remove-correction">直しを消す</button>` : null}
        </div>
    </li>`;
}

/**
 * その日に買った本 1 冊を組み立てる。直す操作は、ない。
 * @param {import('./reading-calendar-html.js').BookDescription} book
 * @returns {import('./html.js').SafeHtml} li 要素
 */
function renderPurchaseItem(book) {
    return html`<li class="daypanel__item" data-purchased-book-id="${book.bookId}">${renderPanelBook(book)}</li>`;
}

/**
 * @param {import('../domain/reading-corrections.js').ReadingCorrection} correction
 * @returns {string} 直しの中身の説明
 */
function describeCorrection(correction) {
    const parts = [];
    if (correction.day !== null) {
        parts.push(`日付を ${formatDayLabel(correction.day)} に決めた`);
    }
    if (correction.finished !== null) {
        parts.push(correction.finished ? '読了を付けた' : '読了を外した');
    }
    if (correction.dismissed) {
        parts.push('履歴を取り消した');
    }
    return parts.length === 0 ? '中身のない直し' : parts.join('、');
}

/**
 * 当てはまらなくなった直し 1 件を組み立てる。
 * @param {{entryId: string, correction: import('../domain/reading-corrections.js').ReadingCorrection}} unmatched
 * @param {import('./reading-calendar-html.js').BookDescription} book - 直した履歴の本
 * @returns {import('./html.js').SafeHtml} li 要素
 */
function renderUnmatchedItem({ entryId, correction }, book) {
    return html`<li class="daypanel__item" data-entry-id="${entryId}">
        ${renderPanelBook(book)}
        <p class="daypanel__note">${describeCorrection(correction)}（${new Date(correction.updatedAt).toLocaleDateString('ja-JP')} に直した）。
            直した履歴がなくなったか、選んだ日付が期間の外に出たので、履歴に重ねていません</p>
        <div class="daypanel__controls">
            <button type="button" class="btn btn-small" data-action="remove-correction">この直しを消す</button>
        </div>
    </li>`;
}

/**
 * パネルの全体を組み立てる。
 * @param {PanelContent & {errorMessage: string|null}} content - errorMessage は、直しを保存できなかった理由。なければ null
 * @returns {import('./html.js').SafeHtml}
 */
function renderPanel({ title, errorMessage, emptyText, sections, supplements }) {
    const isFilled = section => section.items.length > 0;
    const filled = sections.filter(isFilled);
    return html`<div class="daypanel__header">
            <h3 class="daypanel__title">${title}</h3>
            <button type="button" class="btn btn-small" data-action="close-panel" aria-label="閉じる">✕</button>
        </div>
        ${errorMessage === null ? null : html`<p class="daypanel__error" role="alert">⚠️ ${errorMessage}</p>`}
        ${filled.length === 0 ? html`<p class="daypanel__empty">${emptyText}</p>` : null}
        ${[...filled, ...supplements.filter(isFilled)].map(section => html`
            ${section.heading === null ? null : html`<h4 class="daypanel__heading">${section.heading}</h4>`}
            <ul class="daypanel__list">${section.items}</ul>`)}`;
}

export { renderEntryItem, renderPurchaseItem, renderUnmatchedItem, renderPanel };
