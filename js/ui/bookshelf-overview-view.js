/**
 * 本棚の一覧。本棚ごとに、名前・冊数・先頭の何冊かの表紙を並べ、押した本棚に切り替える。
 */
import { applyCustomOrder } from '../domain/book-list.js';
import { formatBookshelfLabel } from './bookshelf-label.js';
import { html, setHtml } from './html.js';

/** 1 つの本棚のプレビューに並べる本の上限 */
const MAX_PREVIEW_BOOKS = 8;
/** 本棚を切り替えてから、本の一覧までスクロールし始めるまでの待ち時間（ミリ秒）。一覧を描き終えてから動かす */
const SCROLL_DELAY_MS = 100;
const DISPLAY_TOGGLE_LABELS = { withImages: '🖼️ 画像表示切替', textOnly: '📝 テキストのみ' };

/**
 * 本棚の一覧が、ほかの部品から受け取るもの。
 * @typedef {Object} BookshelfOverviewViewDependencies
 * @property {import('../usecases/library-session.js').LibrarySession} session - 本棚・並び順・蔵書・表示の設定を読み、設定を保存する。
 *     これらが変わるたびに、一覧を描き直す
 * @property {function(Object): string|null} findCoverImageUrlOrNull - 本の表紙画像の URL を返す。表紙がなければ null
 * @property {function(string): void} onSelectBookshelf - 本棚を押したときに、本棚の ID を渡して呼ぶ処理
 * @property {function(string): void} onOpenStaticPage - 共有ページを開くボタンを押したときに、本棚の ID を渡して呼ぶ処理
 */

class BookshelfOverviewView {
    /**
     * @param {BookshelfOverviewViewDependencies} dependencies
     */
    constructor(dependencies) {
        Object.assign(this, dependencies);
        this.section = document.getElementById('bookshelves-overview');
        this.grid = document.getElementById('bookshelves-grid');
        this.displayToggle = document.getElementById('toggle-bookshelf-display');
        this.session.subscribe((snapshot, previous) => {
            if (snapshot.library !== previous.library
                || snapshot.userData.bookshelves !== previous.userData.bookshelves
                || snapshot.userData.bookOrder !== previous.userData.bookOrder
                || snapshot.userData.settings !== previous.userData.settings) {
                this.render();
            }
        });
    }

    /** 一覧のクリックと、表紙の表示を切り替えるボタンの処理を登録する。起動時に 1 度だけ呼ぶ。 */
    bindControls() {
        this.displayToggle.addEventListener('click', () => this.toggleCoverDisplay());
        this.grid.addEventListener('click', event => {
            const preview = event.target.closest('.bookshelf-preview');
            if (preview === null) {
                return;
            }
            const { bookshelfId } = preview.dataset;
            if (event.target.classList.contains('open-static-page')) {
                this.onOpenStaticPage(bookshelfId);
            } else if (event.target.classList.contains('select-bookshelf')
                || event.target.closest('.bookshelf-preview-actions') === null) {
                this.selectBookshelf(bookshelfId);
            }
        });
    }

    selectBookshelf(bookshelfId) {
        this.onSelectBookshelf(bookshelfId);
        setTimeout(() => {
            document.getElementById('bookshelf').scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, SCROLL_DELAY_MS);
    }

    /** プレビューに表紙を出すかどうかの設定を、反転して保存する。保存されると、購読を通じて描き直される。 */
    async toggleCoverDisplay() {
        await this.session.updateSettings({
            showImagesInOverview: !this.session.userData.settings.showImagesInOverview
        });
    }

    /** 本棚の一覧を描き直す。本棚が 1 つもなければ、一覧の節ごと隠す。 */
    render() {
        const { bookshelves, settings } = this.session.userData;
        this.displayToggle.textContent =
            settings.showImagesInOverview ? DISPLAY_TOGGLE_LABELS.withImages : DISPLAY_TOGGLE_LABELS.textOnly;
        if (bookshelves.length === 0) {
            this.section.style.display = 'none';
            return;
        }
        this.section.style.display = 'block';

        const booksById = new Map(this.session.books.map(book => [book.bookId, book]));
        setHtml(this.grid, html`${bookshelves.map(bookshelf => this.renderPreview(bookshelf, booksById))}`);
    }

    /**
     * プレビューに並べる本の ID を返す。
     * @param {Object} bookshelf
     * @returns {string[]} その本棚で並べた順の、先頭から MAX_PREVIEW_BOOKS 冊まで。蔵書にない本の ID も含む
     */
    getPreviewBookIds(bookshelf) {
        const customOrder = this.session.userData.bookOrder[bookshelf.id] ?? [];
        // applyCustomOrder は本（bookId を持つもの）を並べるので、ID を本の形に包んで渡す
        return applyCustomOrder(bookshelf.books.map(bookId => ({ bookId })), customOrder)
            .slice(0, MAX_PREVIEW_BOOKS)
            .map(({ bookId }) => bookId);
    }

    renderPreview(bookshelf, booksById) {
        const textOnlyClass = this.session.userData.settings.showImagesInOverview ? '' : 'text-only';
        return html`
            <div class="bookshelf-preview ${textOnlyClass}" data-bookshelf-id="${bookshelf.id}">
                <div class="bookshelf-preview-header">
                    <h3>${formatBookshelfLabel(bookshelf)} ${
                        bookshelf.isPublic ? html`<span class="public-badge">📤 公開中</span>` : ''}</h3>
                    <div class="bookshelf-preview-actions">
                        <button class="btn btn-small btn-secondary select-bookshelf">📚 表示</button>
                        ${bookshelf.isPublic
                            ? html`<button class="btn btn-small btn-primary open-static-page">🌐 静的ページ</button>` : ''}
                    </div>
                </div>
                <p>${bookshelf.description || ''}</p>
                <p class="book-count">${bookshelf.books.length}冊</p>
                <div class="bookshelf-preview-books">
                    ${this.getPreviewBookIds(bookshelf).map(bookId => this.renderPreviewBook(booksById.get(bookId)))}
                </div>
            </div>
        `;
    }

    /**
     * プレビューの 1 冊を描く。
     * @param {Object|undefined} book - 本棚が指している本。蔵書にない本を指しているときは undefined。
     *     蔵書ファイルを差し替えると、本棚に蔵書にない本の ID が残ることがあるため、表紙のない本と同じ印で出す
     */
    renderPreviewBook(book) {
        const coverImageUrl = book === undefined ? null : this.findCoverImageUrlOrNull(book);
        if (coverImageUrl === null) {
            return html`<div class="bookshelf-preview-book bookshelf-preview-placeholder">📖</div>`;
        }
        return html`<div class="bookshelf-preview-book"><img src="${coverImageUrl}" alt="${book.title}"></div>`;
    }
}

export { BookshelfOverviewView };
