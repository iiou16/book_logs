/**
 * 月のカレンダーの格子の HTML。
 * マスに何の件数を出すかは、呼び出し元が決めて渡す。ほかのアプリでも、そのまま使えるようにするためである。
 */
import { WEEKDAY_LABELS, buildCalendarGrid, formatMonthLabel } from '../domain/calendar-grid.js';
import { html } from './html.js';

/**
 * 1 日のマスに出すもの。
 * @typedef {Object} CalendarDayContent
 * @property {number} count - その日の件数。0 なら、件数を出さない
 * @property {number} level - 濃さの段階（0〜4）
 * @property {string} label - 読み上げに使う、その日の説明
 * @property {import('./html.js').SafeHtml|null} marks - 件数のほかに、マスに足す印。なければ null
 */

/**
 * 格子に出すもの。
 * @typedef {Object} CalendarGridContent
 * @property {import('../domain/calendar-grid.js').YearMonth} month - 表示する月
 * @property {string} today - 今日の日付（YYYY-MM-DD）
 * @property {string|null} selectedDay - 選んでいる日付。選んでいなければ null
 * @property {function(string): CalendarDayContent} describeDay - 日付（YYYY-MM-DD）を受け取り、その日のマスに出すものを返す
 */

/**
 * @param {import('../domain/calendar-grid.js').CalendarCell} cell
 * @param {CalendarGridContent} content
 * @returns {import('./html.js').SafeHtml}
 */
function renderCell(cell, { today, selectedDay, describeDay }) {
    if (!cell.inMonth) {
        return html`<div class="cal__cell cal__cell--out"></div>`;
    }
    const { count, level, label, marks } = describeDay(cell.date);
    const isSelected = cell.date === selectedDay;
    const classNames = ['cal__cell', cell.date === today ? 'cal__cell--today' : '', isSelected ? 'cal__cell--selected' : '']
        .filter(className => className !== '').join(' ');
    return html`<button type="button" role="gridcell" class="${classNames}" data-date="${cell.date}" data-count="${count}"
        data-level="${level}" aria-pressed="${String(isSelected)}" aria-label="${label}">
        <span class="cal__day">${cell.day}</span>
        ${count > 0 ? html`<span class="cal__count">${count}</span>` : null}
        ${marks}
    </button>`;
}

/**
 * 月の格子を組み立てる。月曜始まりで、どの週も 7 マス。前後の月にはみ出すマスは、空のマスにする。
 * @param {CalendarGridContent} content
 * @returns {import('./html.js').SafeHtml}
 */
function renderCalendarGrid(content) {
    return html`<div class="cal__grid" role="grid" aria-label="${formatMonthLabel(content.month)}">
        <div class="cal__weekdays" role="row">
            ${WEEKDAY_LABELS.map(label => html`<div role="columnheader" class="cal__weekday">${label}</div>`)}
        </div>
        ${buildCalendarGrid(content.month).map(week => html`<div class="cal__week" role="row">
            ${week.map(cell => renderCell(cell, content))}
        </div>`)}
    </div>`;
}

export { renderCalendarGrid };
