/**
 * 本の一覧の画面。検索、絞り込み、並び順、ページ、表示の設定を持ち、一覧を描く。
 */
import {
    buildBookListItems, countPages, filterBooks, getPageItems, selectUnshelvedBooks, sortBooks
} from '../domain/book-list.js';
import { selectLatestVolumeBook, selectSeriesCoverBook } from '../domain/series.js';
import { moveBookInOrder } from '../domain/user-data.js';
import { createBookCardElement, createSeriesCardElement } from './book-card.js';
import { BookDragReorder } from './book-drag-reorder.js';
import { renderPagination } from './pagination-view.js';

/** 本棚を選んでいないこと（全ての本）を表す、本棚の選択欄の値 */
const ALL_BOOKS_BOOKSHELF_ID = 'all';
/** どの本棚にも入っていない本だけを出すことを表す、本棚の選択欄の値 */
const UNSHELVED_BOOKS_BOOKSHELF_ID = 'unshelved';
const UNSHELVED_BOOKS_EMPTY_MESSAGE = '📭 どの本棚にも入っていない本はありません';
const COVER_SIZE_CLASSES = ['size-small', 'size-medium', 'size-large'];
const TEXT_SORT_DIRECTION_LABELS = { asc: '↑ 昇順（A→Z）', desc: '↓ 降順（Z→A）' };
/** 並び順ごとの、昇順・降順のボタンに出す文字 */
const SORT_DIRECTION_LABELS = {
    acquiredTime: { asc: '↑ 古い順', desc: '↓ 新しい順' },
    title: TEXT_SORT_DIRECTION_LABELS,
    authors: TEXT_SORT_DIRECTION_LABELS
};

/**
 * 一覧が、ほかの部品から受け取るもの。
 * @typedef {Object} BookListViewDependencies
 * @property {import('../usecases/library-session.js').LibrarySession} session - メモ、本棚、並び順、設定を読み、設定と並び順を変える
 * @property {function(): {books: readonly Object[], seriesGroups: readonly Object[]}} getLibraryView - 今の蔵書の本と、
 *     そこから判定したシリーズを返す
 * @property {function(Object): import('./book-card.js').BookCardContent} describeBookCard - 本のカードに出すものを返す
 * @property {function(Object): string|null} findCoverImageUrlOrNull - 本の表紙画像の URL を返す。画像のない本は null
 * @property {function(Object): void} onShowBookDetail - 本の「詳細」を押したときに、その本を渡して呼ぶ処理
 * @property {function(string): void} onShowSeriesDetail - シリーズの表紙を押したときに、シリーズの ID を渡して呼ぶ処理
 */

/**
 * 本棚の選択欄の値が、本棚ではない一覧（全ての本、どの本棚にも入っていない本）を指すかを返す。
 * @param {string} bookshelfId - 本棚の選択欄の値
 * @returns {boolean}
 */
function isSpecialListId(bookshelfId) {
    return bookshelfId === ALL_BOOKS_BOOKSHELF_ID || bookshelfId === UNSHELVED_BOOKS_BOOKSHELF_ID;
}

/**
 * 一覧に出す本がない理由を知らせる要素を作る。
 * @param {string} message
 * @returns {HTMLParagraphElement}
 */
function createEmptyNoticeElement(message) {
    const notice = document.createElement('p');
    notice.className = 'book-list-empty';
    notice.textContent = message;
    return notice;
}

class BookListView {
    /**
     * @param {BookListViewDependencies} dependencies
     */
    constructor(dependencies) {
        Object.assign(this, dependencies);
        this.filteredBooks = [];
        this.displayItems = [];
        this.searchQuery = '';
        this.currentBookshelfId = ALL_BOOKS_BOOKSHELF_ID;
        this.currentPage = 1;
        this.dragReorder = new BookDragReorder((draggedBookId, targetBookId) => {
            this.reorderBooks(draggedBookId, targetBookId);
        });
        this.applySettings();
    }

    get settings() {
        return this.session.userData.settings;
    }

    /**
     * 保存されている表示の設定を、一覧の状態と操作部品に写す。一覧は描き直さない。
     * 利用者の操作を通さずに設定が書き換わった後（蔵書ファイルの適用など）に呼ぶ。
     */
    applySettings() {
        const { settings } = this;
        this.currentView = settings.defaultView;
        this.sortOrder = settings.sortOrder;
        this.sortDirection = settings.sortDirection;
        document.getElementById('cover-size').value = settings.coverSize;
        document.getElementById('books-per-page').value = settings.booksPerPage;
        document.getElementById('series-grouping').checked = settings.enableSeriesGrouping;
        document.getElementById('series-cover-volume').value = settings.seriesCoverVolume;
        document.getElementById('sort-order').value = this.sortOrder;
        this.updateViewButtons();
        this.updateSortDirectionButton();
    }

    /**
     * 一覧の操作部品に、操作したときの処理を登録する。
     * 前提: 起動時に 1 回だけ呼ぶこと。呼ぶたびに処理が足される。
     */
    bindControls() {
        document.getElementById('view-covers').addEventListener('click', () => this.setView('covers'));
        document.getElementById('view-list').addEventListener('click', () => this.setView('list'));
        document.getElementById('search-input').addEventListener('input', event => this.search(event.target.value));
        document.getElementById('series-grouping').addEventListener('change', event => {
            this.setSeriesGroupingEnabled(event.target.checked);
        });
        document.getElementById('series-cover-volume').addEventListener('change', event => {
            this.setSeriesCoverVolume(event.target.value);
        });
        document.getElementById('sort-order').addEventListener('change', event => this.setSortOrder(event.target.value));
        document.getElementById('sort-direction').addEventListener('click', () => this.toggleSortDirection());
        document.getElementById('books-per-page').addEventListener('change', event => {
            this.setBooksPerPage(event.target.value);
        });
        document.getElementById('cover-size').addEventListener('change', event => this.setCoverSize(event.target.value));
    }

    /**
     * 表示する本棚を変えて、一覧を選び直す。
     * @param {string} bookshelfId - 本棚の ID。全ての本を出すなら ALL_BOOKS_BOOKSHELF_ID、
     *     どの本棚にも入っていない本だけを出すなら UNSHELVED_BOOKS_BOOKSHELF_ID
     */
    showBookshelf(bookshelfId) {
        this.currentBookshelfId = bookshelfId;
        this.applyFilters();
    }

    setView(view) {
        this.currentView = view;
        this.updateViewButtons();
        this.render();
    }

    updateViewButtons() {
        document.querySelectorAll('.view-toggle .btn').forEach(button => button.classList.remove('active'));
        document.getElementById(`view-${this.currentView}`).classList.add('active');
    }

    search(query) {
        this.searchQuery = query;
        this.applyFilters();
    }

    /**
     * 表示している本棚で、一覧に出せる本の ID を返す。
     * @returns {readonly string[]|null} 全ての本を出すときと、表示していた本棚がなくなっているときは、本で絞り込まないことを表す null
     */
    findListableBookIdsOrNull() {
        const { bookshelves } = this.session.userData;
        if (this.currentBookshelfId === ALL_BOOKS_BOOKSHELF_ID) {
            return null;
        }
        if (this.currentBookshelfId === UNSHELVED_BOOKS_BOOKSHELF_ID) {
            return selectUnshelvedBooks(this.getLibraryView().books, bookshelves).map(book => book.bookId);
        }
        const bookshelf = bookshelves.find(candidate => candidate.id === this.currentBookshelfId);
        return bookshelf ? bookshelf.books : null;
    }

    /** 今の絞り込みの条件と並び順で、一覧に出す本を選び直す。描き直しはしない。 */
    selectBooks() {
        const listableBooks = filterBooks(this.getLibraryView().books, {
            bookshelfBookIds: this.findListableBookIdsOrNull(),
            searchQuery: this.searchQuery
        });
        this.filteredBooks = sortBooks(listableBooks, { sortOrder: this.sortOrder, sortDirection: this.sortDirection });
    }

    /** 今の絞り込みの条件で、一覧に出す本を選び直し、1 ページ目から表示する。 */
    applyFilters() {
        this.selectBooks();
        this.currentPage = 1;
        this.render();
    }

    /**
     * 一覧に出す本を選び直し、今のページのまま表示する。本が減って今のページがなくなったら、最後のページを表示する。
     * 本棚の中身が変わって一覧の本が増減しても、見ていたページの続きから操作できるようにするときに使う。
     */
    refreshKeepingPage() {
        this.selectBooks();
        this.render();
    }

    /** 一覧に出す本を今の並び順に並べ、1 ページ目から表示する。 */
    applySorting() {
        this.filteredBooks = sortBooks(this.filteredBooks, {
            sortOrder: this.sortOrder, sortDirection: this.sortDirection
        });
        this.currentPage = 1;
        this.render();
    }

    setSortOrder(sortOrder) {
        this.sortOrder = sortOrder;
        this.updateSortDirectionButton();
        this.applySorting();
    }

    toggleSortDirection() {
        this.sortDirection = this.sortDirection === 'asc' ? 'desc' : 'asc';
        this.updateSortDirectionButton();
        this.applySorting();
    }

    updateSortDirectionButton() {
        const button = document.getElementById('sort-direction');
        const isCustomOrder = this.sortOrder === 'custom';
        button.disabled = isCustomOrder;
        button.style.opacity = isCustomOrder ? '0.5' : '1';
        button.textContent = isCustomOrder
            ? '📝 カスタム順'
            : SORT_DIRECTION_LABELS[this.sortOrder][this.sortDirection];
    }

    async setSeriesGroupingEnabled(enabled) {
        await this.session.updateSettings({ enableSeriesGrouping: enabled });
        this.applyFilters();
    }

    /**
     * シリーズのカードに表紙を出す巻を変えて、保存する。
     * @param {string} seriesCoverVolume - 画面の選択肢の値。'first' か 'latest'
     */
    async setSeriesCoverVolume(seriesCoverVolume) {
        await this.session.updateSettings({ seriesCoverVolume });
        this.render();
    }

    /**
     * 1 ページに出す本の数を変えて、保存する。
     * @param {string} value - 画面の選択肢の値。冊数を表す数字か 'all'
     */
    async setBooksPerPage(value) {
        await this.session.updateSettings({ booksPerPage: value });
        this.currentPage = 1;
        this.render();
    }

    async setCoverSize(size) {
        await this.session.updateSettings({ coverSize: size });
        const bookshelf = document.getElementById('bookshelf');
        bookshelf.classList.remove(...COVER_SIZE_CLASSES);
        bookshelf.classList.add(`size-${size}`);
    }

    /**
     * 絞り込みと並び替えを終えた本から、一覧に出すもの（本かシリーズ）を作る。
     * @returns {import('../domain/book-list.js').BookListItem[]}
     */
    buildDisplayItems() {
        // 並べた順は、絞り込みに使う本棚ではなく、本棚の選択欄に出ている本棚のものを使う
        const selectedBookshelfId = document.getElementById('bookshelf-selector').value;
        const customOrder = this.sortOrder === 'custom' ? this.session.userData.bookOrder[selectedBookshelfId] : undefined;
        return buildBookListItems(this.filteredBooks, {
            seriesGroups: this.settings.enableSeriesGrouping ? this.getLibraryView().seriesGroups : null,
            customOrder: customOrder ?? null
        });
    }

    /** 今の状態で、一覧とページ送りを描き直す。本の選び直しと並び替えはしない。 */
    render() {
        const bookshelf = document.getElementById('bookshelf');
        bookshelf.className = `bookshelf view-${this.currentView} size-${this.settings.coverSize}`;
        this.displayItems = this.buildDisplayItems();
        const { booksPerPage } = this.settings;
        const totalPages = countPages(this.displayItems.length, booksPerPage);
        this.currentPage = Math.min(this.currentPage, totalPages);
        bookshelf.replaceChildren(...(this.hasNoUnshelvedBooksToShow()
            ? [createEmptyNoticeElement(UNSHELVED_BOOKS_EMPTY_MESSAGE)]
            : getPageItems(this.displayItems, this.currentPage, booksPerPage).map(item => this.createItemElement(item))));
        renderPagination(
            document.getElementById('pagination'), { currentPage: this.currentPage, totalPages }, page => this.goToPage(page)
        );
    }

    /**
     * どの本棚にも入っていない本の一覧を出していて、そういう本が蔵書に 1 冊もないかを返す。
     * @returns {boolean} 入っていない本はあるが、検索に合う本がないだけのときは false
     */
    hasNoUnshelvedBooksToShow() {
        return this.currentBookshelfId === UNSHELVED_BOOKS_BOOKSHELF_ID
            && selectUnshelvedBooks(this.getLibraryView().books, this.session.userData.bookshelves).length === 0;
    }

    createItemElement(item) {
        if (item.type === 'series') {
            const series = item.data;
            return createSeriesCardElement(
                {
                    series,
                    latestVolumeBook: selectLatestVolumeBook(series),
                    coverImageUrl: this.findCoverImageUrlOrNull(
                        selectSeriesCoverBook(series, this.settings.seriesCoverVolume)
                    )
                },
                this.currentView,
                () => this.onShowSeriesDetail(series.seriesId)
            );
        }
        const book = item.data;
        const bookElement = createBookCardElement(
            this.describeBookCard(book), this.currentView, () => this.onShowBookDetail(book)
        );
        this.dragReorder.attach(bookElement);
        return bookElement;
    }

    goToPage(page) {
        this.currentPage = page;
        this.render();
        document.getElementById('bookshelf').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    /**
     * 本を、別の本の位置へ動かして、その並び順を保存する。並び順は、利用者が並べた順（カスタム順）に切り替える。
     * @param {string} draggedBookId - 動かす本の ID
     * @param {string} targetBookId - 動かす先にある本の ID
     */
    async reorderBooks(draggedBookId, targetBookId) {
        const selectedBookshelfId = document.getElementById('bookshelf-selector').value;
        const savedOrder = this.session.userData.bookOrder[selectedBookshelfId] ?? [];
        // まだ並べ替えたことのない本棚は、今の表示の順から始める
        const currentOrder = savedOrder.length === 0 ? this.filteredBooks.map(book => book.bookId) : savedOrder;
        await this.session.setBookOrder(selectedBookshelfId, moveBookInOrder(currentOrder, draggedBookId, targetBookId));

        this.sortOrder = 'custom';
        document.getElementById('sort-order').value = 'custom';
        this.updateSortDirectionButton();
        this.render();
    }
}

export { ALL_BOOKS_BOOKSHELF_ID, UNSHELVED_BOOKS_BOOKSHELF_ID, BookListView, isSpecialListId };
