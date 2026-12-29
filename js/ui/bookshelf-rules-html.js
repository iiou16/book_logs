/**
 * 本棚への自動の振り分けの画面の HTML。決まりの並び、行き先の本棚の選択肢、まとめての振り分けの確かめ。
 */
import { ASSIGNMENT_REASONS } from '../domain/bookshelf-auto-assign.js';
import { formatBookshelfLabel } from './bookshelf-label.js';
import { describeRuleCondition } from './bookshelf-rule-text.js';
import { html } from './html.js';

/**
 * 決まりの並びの HTML を作る。
 * @param {readonly import('../domain/bookshelf-rules.js').BookshelfRule[]} rules - 試す順
 * @param {readonly import('../domain/user-data.js').Bookshelf[]} bookshelves
 * @returns {import('./html.js').SafeHtml}
 */
function renderRuleList(rules, bookshelves) {
    if (rules.length === 0) {
        return html`<p class="bookshelf-rules-empty">決まりは、まだありません</p>`;
    }
    const labels = new Map(bookshelves.map(bookshelf => [bookshelf.id, formatBookshelfLabel(bookshelf)]));
    return html`<ol class="bookshelf-rule-items">${rules.map(rule => html`
        <li class="bookshelf-rule-item" data-rule-id="${rule.id}">
            <span class="bookshelf-rule-text">${describeRuleCondition(rule)} → ${labels.get(rule.bookshelfId)}</span>
            <span class="bookshelf-rule-actions">
                <button class="btn btn-small move-rule-up" aria-label="先に試す">↑</button>
                <button class="btn btn-small move-rule-down" aria-label="後に試す">↓</button>
                <button class="btn btn-small edit-rule">編集</button>
                <button class="btn btn-small btn-danger delete-rule">削除</button>
            </span>
        </li>
    `)}</ol>`;
}

/**
 * 行き先の本棚の選択肢の HTML を作る。
 * @param {readonly import('../domain/user-data.js').Bookshelf[]} bookshelves
 * @returns {import('./html.js').SafeHtml}
 */
function renderBookshelfOptions(bookshelves) {
    return html`
        <option value="">本棚を選択...</option>
        ${bookshelves.map(bookshelf => html`<option value="${bookshelf.id}">${formatBookshelfLabel(bookshelf)}</option>`)}
    `;
}

/**
 * 本を、本棚ごとにまとめる。
 * @template {{bookshelfId: string}} T
 * @param {readonly T[]} entries
 * @param {readonly import('../domain/user-data.js').Bookshelf[]} bookshelves
 * @returns {{bookshelf: import('../domain/user-data.js').Bookshelf, entries: T[]}[]} 本棚の並びの順。本のない本棚は含めない
 */
function groupByBookshelf(entries, bookshelves) {
    return bookshelves
        .map(bookshelf => ({ bookshelf, entries: entries.filter(entry => entry.bookshelfId === bookshelf.id) }))
        .filter(group => group.entries.length > 0);
}

/**
 * 本のタイトルを並べた、折りたためるまとまりの HTML を作る。
 * @param {{kind: string, summary: string, rows: readonly {title: string, note: string}[]}} group - kind は、まとまりの種類を表す印
 * @returns {import('./html.js').SafeHtml}
 */
function renderBookGroup({ kind, summary, rows }) {
    return html`
        <details class="assignment-group" data-kind="${kind}">
            <summary>${summary}（${rows.length} 冊）</summary>
            <ul>${rows.map(row => html`<li>${row.title}${row.note}</li>`)}</ul>
        </details>
    `;
}

/**
 * まとめての振り分けの、実行する前の確かめの HTML を作る。
 * @param {import('../domain/bookshelf-assignment-plan.js').AssignmentPlan} plan
 * @param {{books: readonly import('../domain/book.js').BookRecord[], bookshelves: readonly import('../domain/user-data.js').Bookshelf[]}} library -
 *     計画を作ったときの蔵書の本と本棚
 * @returns {import('./html.js').SafeHtml} 入れる本も外す本もなければ、「実行する」のボタンを出さない
 */
function renderAssignmentPreview(plan, { books, bookshelves }) {
    const titles = new Map(books.map(book => [book.bookId, book.title]));
    const toRow = ({ bookId, reason }) => ({
        title: titles.get(bookId),
        note: reason === ASSIGNMENT_REASONS.SERIES ? '（同じシリーズの本に合わせる）' : ''
    });
    const hasChanges = plan.additions.length > 0 || plan.removals.length > 0;
    return html`
        <h3>📋 振り分けの確かめ</h3>
        <ul class="assignment-summary">
            <li>本棚に入れる本: <strong id="assignment-addition-count">${plan.additions.length}</strong> 冊</li>
            <li>本棚から外す本: <strong id="assignment-removal-count">${plan.removals.length}</strong> 冊</li>
            <li>手で外したので入れない本: <strong id="assignment-excluded-count">${plan.excludedBookIds.length}</strong> 冊</li>
            <li>どの決まりにも当たらない本: <strong id="assignment-unmatched-count">${plan.unmatchedBookIds.length}</strong> 冊</li>
        </ul>
        ${groupByBookshelf(plan.additions, bookshelves).map(({ bookshelf, entries }) => renderBookGroup({
            kind: 'addition', summary: `${formatBookshelfLabel(bookshelf)} に入れる本`, rows: entries.map(toRow)
        }))}
        ${groupByBookshelf(plan.removals, bookshelves).map(({ bookshelf, entries }) => renderBookGroup({
            kind: 'removal', summary: `${formatBookshelfLabel(bookshelf)} から外す本`, rows: entries.map(toRow)
        }))}
        ${plan.unmatchedBookIds.length > 0 ? renderBookGroup({
            kind: 'unmatched',
            summary: 'どの決まりにも当たらない本',
            rows: plan.unmatchedBookIds.map(bookId => toRow({ bookId }))
        }) : ''}
        ${hasChanges ? '' : html`<p class="assignment-no-changes">入れる本も、外す本もありません</p>`}
        <div class="form-actions">
            ${hasChanges ? html`<button id="apply-bookshelf-assignment" class="btn btn-primary">実行する</button>` : ''}
            <button id="cancel-bookshelf-assignment" class="btn btn-secondary">${hasChanges ? 'やめる' : '閉じる'}</button>
        </div>
    `;
}

export { renderRuleList, renderBookshelfOptions, renderAssignmentPreview };
