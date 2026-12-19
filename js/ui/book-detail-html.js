/**
 * 本の詳細画面の HTML。
 */
import { html } from './html.js';
import { renderMemo } from './memo-html.js';

const STAR_RATINGS = [1, 2, 3, 4, 5];
const DEFAULT_BOOKSHELF_EMOJI = '📚';
const INFO_LINE_STYLE = 'margin: 0 0 0.5rem 0; color: #7f8c8d;';
const HIDDEN_STYLE = 'display: none;';
/** メモの入力欄が空のときに出す案内。改行を含む */
const MEMO_PLACEHOLDER = 'この本についてのメモやおすすめポイントを記入...\n\n改行も使えます。';

/**
 * 本の詳細画面に出すもの。
 * @typedef {Object} BookDetailContent
 * @property {import('../domain/book.js').BookRecord} book
 * @property {{memo: string, rating: number}} note - 本のメモと星評価。付けていなければ、空のメモと 0
 * @property {readonly {id: string, name: string, emoji?: string, books: readonly string[]}[]} bookshelves - すべての本棚
 * @property {string|null} coverImageUrl - 表紙画像の URL。画像のない本は null
 * @property {{url: string, label: string, icon: string}} storeLink - ストアのページへのリンク
 * @property {string|null} readerUrl - Kindle for Web の URL。Kindle の本以外では null
 * @property {boolean} isEditMode - 編集モードで出すか。編集欄、メモの入力欄、星評価、本棚、削除は、編集モードにだけ出す
 */

function toDateInputValue(time) {
    return new Date(time).toISOString().split('T')[0];
}

function renderInfo(book, isEditMode) {
    return html`
        <div class="book-info-section" style="${isEditMode ? HIDDEN_STYLE : ''}">
            <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 1rem;">
                <h2 style="margin: 0; color: #2c3e50; flex: 1;">${book.title}</h2>
                <button class="btn btn-primary edit-mode-btn" style="margin-left: 1rem; padding: 0.5rem 1rem; font-size: 0.9rem;">✏️ 編集</button>
            </div>
            <p style="${INFO_LINE_STYLE}"><strong>著者:</strong> ${book.authors}</p>
            <p style="${INFO_LINE_STYLE}"><strong>購入日:</strong> ${new Date(book.acquiredTime).toLocaleDateString('ja-JP')}</p>
            <p style="${INFO_LINE_STYLE}"><strong>商品コード:</strong> ${book.bookId}</p>
            ${book.updatedBookId ? html`<p style="${INFO_LINE_STYLE}"><strong>変更後商品コード:</strong> ${book.updatedBookId}</p>` : ''}
        </div>
    `;
}

function renderEditForm(book, isEditMode) {
    return html`
        <div class="book-edit-section" style="${isEditMode ? '' : HIDDEN_STYLE}">
            <div class="edit-field">
                <label>📖 タイトル</label>
                <input type="text" class="edit-title" value="${book.title}" />
            </div>
            <div class="edit-field">
                <label>✍️ 著者</label>
                <input type="text" class="edit-authors" value="${book.authors}" />
            </div>
            <div class="edit-field">
                <label>📅 購入日</label>
                <input type="date" class="edit-acquired-time" value="${toDateInputValue(book.acquiredTime)}" />
            </div>
            <div class="edit-field">
                <label>🔖 オリジナル商品コード</label>
                <input type="text" class="edit-original-asin" value="${book.bookId}" maxlength="10" pattern="[A-Z0-9]{10}" />
                <small class="field-help">※ 元の商品コード（通常は変更不要）</small>
            </div>
            <div class="edit-field">
                <label>🔗 変更後商品コード（オプション）</label>
                <input type="text" class="edit-updated-asin" value="${book.updatedBookId}" placeholder="新しい商品コードがある場合のみ入力" maxlength="10" pattern="[A-Z0-9]{10}" />
                <small class="field-help">※ Amazonで商品コードが変更された場合の新しいコードを入力</small>
            </div>
            <div class="edit-actions" style="margin-top: 1rem; display: flex; gap: 0.5rem;">
                <button class="btn btn-small save-book-changes">💾 変更を保存</button>
                <button class="btn btn-small btn-secondary cancel-edit-btn">❌ キャンセル</button>
            </div>
        </div>
    `;
}

function renderActions({ storeLink, readerUrl, isEditMode }) {
    return html`
        <div class="book-actions">
            ${readerUrl ? html`<a class="store-link reader-link" href="${readerUrl}" target="_blank" rel="noopener">📖 Kindleで読む</a>` : ''}
            <a class="store-link" href="${storeLink.url}" target="_blank" rel="noopener">
                ${storeLink.icon} ${storeLink.label}で見る
            </a>
            <button class="btn btn-danger delete-btn" style="${isEditMode ? '' : HIDDEN_STYLE}">
                🗑️ 本を削除
            </button>
        </div>
    `;
}

function renderBookshelfActions({ book, bookshelves, isEditMode }) {
    const containingBookshelves = bookshelves.filter(bookshelf => bookshelf.books.includes(book.bookId));
    return html`
        <div class="bookshelf-actions" style="margin-top: 1rem; ${isEditMode ? '' : HIDDEN_STYLE}">
            <div style="margin-bottom: 1rem;">
                <label for="bookshelf-select-${book.bookId}">📚 本棚に追加:</label>
                <select id="bookshelf-select-${book.bookId}" class="bookshelf-select">
                    <option value="">本棚を選択...</option>
                    ${bookshelves.map(bookshelf =>
                        html`<option value="${bookshelf.id}">${bookshelf.emoji || DEFAULT_BOOKSHELF_EMOJI} ${bookshelf.name}</option>`)}
                </select>
                <button class="btn btn-secondary add-to-bookshelf">追加</button>
            </div>
            <div class="current-bookshelves">
                <label>📚 現在の本棚:</label>
                <div id="current-bookshelves-${book.bookId}">
                    ${containingBookshelves.map(bookshelf => html`
                        <div class="bookshelf-item" style="display: inline-flex; align-items: center; margin: 0.25rem; padding: 0.25rem 0.5rem; background-color: #f0f0f0; border-radius: 4px;">
                            <span>${bookshelf.emoji || DEFAULT_BOOKSHELF_EMOJI} ${bookshelf.name}</span>
                            <button class="btn btn-small btn-danger remove-from-bookshelf"
                                    data-bookshelf-id="${bookshelf.id}"
                                    style="margin-left: 0.5rem; padding: 0.125rem 0.25rem; font-size: 0.75rem;">
                                ❌
                            </button>
                        </div>
                    `)}
                </div>
                ${containingBookshelves.length === 0
                    ? html`<p style="color: #888; font-style: italic; margin: 0.5rem 0;">この本はまだどの本棚にも追加されていません</p>`
                    : ''}
            </div>
        </div>
    `;
}

function renderNotes({ note, isEditMode }) {
    const hasMemo = note.memo !== '';
    return html`
        <div class="book-notes-section" style="${!isEditMode && !hasMemo ? HIDDEN_STYLE : ''}">
            <h3>📝 個人メモ</h3>
            ${!isEditMode && hasMemo ? html`
                <div class="note-display" style="background: #f8f9fa; padding: 1rem; border-radius: 8px; border-left: 4px solid #007bff;">${renderMemo(note.memo)}</div>
            ` : ''}
            <textarea class="note-textarea large-textarea" rows="6" placeholder="${MEMO_PLACEHOLDER}" style="${isEditMode ? '' : HIDDEN_STYLE}">${note.memo}</textarea>
            <div class="note-preview" style="${isEditMode && hasMemo ? 'display: block;' : HIDDEN_STYLE}">
                <h4>📄 プレビュー</h4>
                <div class="note-preview-content">${isEditMode && hasMemo ? renderMemo(note.memo) : ''}</div>
            </div>
            <p class="note-help" style="${isEditMode ? '' : HIDDEN_STYLE}">💡 メモを記入すると自動的に公開されます • 改行は表示に反映されます</p>
            <div class="rating-section" style="${isEditMode ? '' : HIDDEN_STYLE}">
                <h4>⭐ 星評価</h4>
                <div class="star-rating">
                    ${STAR_RATINGS.map(rating => html`<span class="star" data-rating="${rating}">⭐</span>`)}
                </div>
                <button class="btn btn-small rating-reset">評価をリセット</button>
            </div>
        </div>
    `;
}

/**
 * 本の詳細画面の HTML を作る。
 * @param {BookDetailContent} content
 * @returns {import('./html.js').SafeHtml}
 */
function renderBookDetail(content) {
    const { book, coverImageUrl, isEditMode } = content;
    return html`
        <div class="book-detail">
            <div class="book-detail-header">
                ${coverImageUrl !== null
                    ? html`<img class="book-detail-cover" src="${coverImageUrl}" alt="${book.title}">`
                    : html`<div class="book-detail-cover-placeholder">📖</div>`}
                <div class="book-detail-info">
                    ${renderInfo(book, isEditMode)}
                    ${renderEditForm(book, isEditMode)}
                    ${renderActions(content)}
                    ${renderBookshelfActions(content)}
                </div>
            </div>
            ${renderNotes(content)}
            <div class="book-highlights-section">
                <h3>🎯 ハイライト</h3>
                <div class="highlights-loading">ハイライトを読み込み中...</div>
            </div>
        </div>
    `;
}

export { renderBookDetail };
