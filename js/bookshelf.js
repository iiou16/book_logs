import { StorageKeyConflictError, migrateLegacyStorageKeys } from './adapters/storage-keys.js';
import { LocalStorageLibraryRepository } from './adapters/local-storage-repository.js';
import {
    fetchConfig, fetchHighlightFile, fetchHighlightIndexOrNull, fetchLibraryFileOrNull
} from './adapters/data-file-source.js';
import { CorruptStoredDataError, DataFileReadError } from './adapters/errors.js';
import { GoogleBooksClient } from './adapters/google-books-client.js';
import { BookManager } from './book-manager.js';
import { InvalidLibraryFileError, InvalidSettingsError, InvalidUserDataError } from './domain/errors.js';
import { openLibrarySession } from './usecases/library-session.js';
import { html, setHtml } from './ui/html.js';
import { BookDetailView } from './ui/book-detail-view.js';
import { ALL_BOOKS_BOOKSHELF_ID, BookListView } from './ui/book-list-view.js';
import { formatBookshelfLabel } from './ui/bookshelf-label.js';
import { AddBookView } from './ui/add-book-view.js';
import { BookshelfManagerView } from './ui/bookshelf-manager-view.js';
import { BookshelfMembership } from './ui/bookshelf-membership.js';
import { BookshelfOverviewView } from './ui/bookshelf-overview-view.js';
import { DataTransferView } from './ui/data-transfer-view.js';
import { ImportView } from './ui/import-view.js';
import { SeriesDetailView } from './ui/series-detail-view.js';
import { SeriesEditorView } from './ui/series-editor-view.js';
import { ShareView } from './ui/share-view.js';
import { HighlightsLoader } from './usecases/highlights-loader.js';
import { SeriesManager } from './domain/series.js';

// book_log - Main JavaScript
// Debug flag system
const DEBUG = false; // Set to false for production
/** ストアの URL を作れない本の詳細画面に出す、移動しないリンク */
const UNLINKED_STORE_LINK = Object.freeze({ url: '#', label: 'ストア', icon: '📖' });

function debugLog(...args) {
    if (DEBUG) {
        console.log('[BookShelf Debug]', ...args);
    }
}

function debugError(...args) {
    if (DEBUG) {
        console.error('[BookShelf Error]', ...args);
    }
}

class BookLogApp {
    constructor() {
        this.books = [];

        // シリーズグループ化関連
        this.seriesManager = null;
        this.seriesGroups = [];
        this.bookToSeriesMap = new Map();

        this.init();
    }

    /** @returns {import('./domain/user-data.js').UserData} 今のユーザーデータ。書き換えるときは session の操作を使う */
    get userData() {
        return this.session.userData;
    }

    async init() {
        try {
            // loadData が蔵書とユーザーデータを localStorage から読むため、その前に移す
            migrateLegacyStorageKeys(localStorage);
            await this.loadData();
            this.setupEventListeners();
            this.updateBookshelfSelector();
            this.bookshelfOverviewView.render();

            // Hide loading indicator
            this.hideLoading();
        } catch (error) {
            console.error('初期化エラー:', error);
            this.showError(this.describeStartupError(error));
            this.hideLoading();
        }
    }

    /**
     * 起動に失敗した理由を、画面に出す文にする。
     * @param {Error} error - 起動の途中で投げられた例外
     * @returns {string} 利用者に見せる文
     */
    describeStartupError(error) {
        // キーの衝突は利用者が自分で直すしかないため、直し方を含むメッセージをそのまま見せる
        if (error instanceof StorageKeyConflictError) {
            return error.message;
        }
        // ブラウザの保存データは、利用者が開発者ツールで直すしかないため、直し方を添える
        if (error instanceof CorruptStoredDataError) {
            return `データの読み込みに失敗しました。${error.message}。`
                + 'ブラウザの開発者ツールで、このキーの値を控えてからキーを削除し、ページを再読み込みしてください。'
                + '削除したデータは、data/library.json があればそこから読み直します。';
        }
        // データのどこが不正かが分からないと直せないため、理由を添える
        const isDataError = [DataFileReadError, InvalidLibraryFileError, InvalidUserDataError, InvalidSettingsError]
            .some(errorClass => error instanceof errorClass);
        if (isDataError) {
            return `データの読み込みに失敗しました。${error.message}`;
        }
        return 'データの読み込みに失敗しました。';
    }

    async loadData() {
        this.session = await openLibrarySession({
            repository: new LocalStorageLibraryRepository(localStorage),
            fetchLibraryFileOrNull,
            fetchConfig
        }, new Date());
        this.bookManager = new BookManager(this.session);

        this.seriesManager = new SeriesManager();
        this.reloadBooksAndSeries();
        this.session.subscribe((snapshot, previous) => this.reloadBooksAndSeriesIfChanged(snapshot, previous));
        this.seriesEditor = new SeriesEditorView({
            session: this.session,
            seriesManager: this.seriesManager,
            getSeriesView: () => ({ seriesGroups: this.seriesGroups, bookToSeriesMap: this.bookToSeriesMap }),
            onSaved: () => this.refreshBookList()
        });
        this.seriesDetailView = new SeriesDetailView({
            session: this.session,
            findSeriesOrNull: seriesId => this.seriesManager.getSeriesById(seriesId),
            describeBookCard: book => this.describeBookCard(book),
            getListViewMode: () => this.bookListView.currentView,
            onShowBookDetail: book => this.bookDetailView.show(book),
            onEditSeries: seriesId => this.seriesEditor.open(seriesId),
            onAddToBookshelf: seriesId => this.bookshelfMembership.addSeriesToSelectedBookshelf(seriesId),
            onRemoveFromBookshelf: seriesId => this.bookshelfMembership.removeSeriesFromSelectedBookshelf(seriesId),
            onCardsRendered: () => window.lazyLoader.observe()
        });

        this.bookListView = new BookListView({
            session: this.session,
            getLibraryView: () => ({ books: this.books, seriesGroups: this.seriesGroups }),
            describeBookCard: book => this.describeBookCard(book),
            findCoverImageUrlOrNull: book => this.findCoverImageUrlOrNull(book),
            onShowBookDetail: book => this.bookDetailView.show(book),
            onShowSeriesDetail: seriesId => this.seriesDetailView.show(seriesId)
        });
        this.bookDetailView = this.createBookDetailView();
        this.createBookshelfViews();
        this.shareView = new ShareView({
            session: this.session,
            describeSharedBook: book => ({
                linkUrl: (this.bookManager.getBookUrl(book, this.userData.settings.affiliateId) ?? UNLINKED_STORE_LINK).url,
                coverImageUrl: this.bookManager.getProductImageUrl(book)
            }),
            getNow: () => new Date()
        });
        this.dataTransferView = new DataTransferView({
            session: this.session,
            getNow: () => new Date(),
            onServerDataApplied: () => {
                this.bookListView.applySettings();
                this.refreshBookList();
            },
            onLibraryCleared: () => this.refreshBookList()
        });
        this.importView = new ImportView({
            session: this.session,
            getNow: () => new Date(),
            onImported: () => this.refreshBookList()
        });
        this.addBookView = new AddBookView({
            session: this.session,
            // window.fetch は、window から切り離して呼ぶと失敗するので、包んで渡す
            googleBooks: new GoogleBooksClient(url => fetch(url)),
            getNow: () => new Date(),
            onBookAdded: () => this.refreshBookList()
        });
        this.refreshBookList();
    }

    /**
     * 本棚の管理画面、本棚の一覧、本棚への追加と削除を作り、本棚が変わったら選択欄を作り直すようにする。
     * 前提: bookListView と bookDetailView を作り終えていること。
     */
    createBookshelfViews() {
        this.bookshelfManagerView = new BookshelfManagerView({
            session: this.session,
            getNow: () => new Date(),
            onShareBookshelf: bookshelfId => this.shareView.open(bookshelfId)
        });
        this.bookshelfOverviewView = new BookshelfOverviewView({
            session: this.session,
            findCoverImageUrlOrNull: book => this.findCoverImageUrlOrNull(book),
            onSelectBookshelf: bookshelfId => {
                document.getElementById('bookshelf-selector').value = bookshelfId;
                this.switchBookshelf(bookshelfId);
            },
            onOpenStaticPage: bookshelfId => this.shareView.openSharedPage(bookshelfId)
        });
        this.bookshelfMembership = new BookshelfMembership({
            session: this.session,
            findSeriesOrNull: seriesId => this.seriesManager.getSeriesById(seriesId),
            onBooksRemoved: bookshelfId => {
                if (this.bookListView.currentBookshelfId === bookshelfId) {
                    this.refreshBookList();
                }
            },
            closeBookDetail: () => this.bookDetailView.close()
        });
        this.session.subscribe((snapshot, previous) => {
            if (snapshot.userData.bookshelves !== previous.userData.bookshelves) {
                this.updateBookshelfSelector();
            }
        });
    }

    /**
     * 本の詳細画面を作る。
     * @returns {BookDetailView}
     */
    createBookDetailView() {
        const highlightsLoader = new HighlightsLoader({ fetchHighlightIndexOrNull, fetchHighlightFile });
        return new BookDetailView({
            session: this.session,
            describeBookLinks: book => this.describeBookLinks(book),
            isValidBookId: bookId => this.bookManager.isValidASIN(bookId),
            loadHighlights: bookId => highlightsLoader.loadHighlights(bookId),
            onBookEdited: () => this.refreshBookList(),
            onBookDeleted: () => this.refreshBookList(),
            onRatingChanged: () => {
                this.bookListView.render();
                this.updateStats();
            },
            onAddToBookshelf: bookId => this.bookshelfMembership.addBookToSelectedBookshelf(bookId),
            onRemoveFromBookshelf: (bookId, bookshelfId) =>
                this.bookshelfMembership.removeBookFromBookshelf(bookId, bookshelfId)
        });
    }

    /**
     * 本の詳細画面に出す、表紙画像とリンクを返す。
     * @param {Object} book - 書籍オブジェクト
     * @returns {{coverImageUrl: string|null, storeLink: {url: string, label: string, icon: string}, readerUrl: string|null}}
     *   storeLink は、ストアの URL を作れない本では、移動しないリンク（'#'）になる
     * @throws {Error} Kindle インポートの本なのに bookId が ASIN の形式でない場合
     */
    describeBookLinks(book) {
        return {
            coverImageUrl: this.findCoverImageUrlOrNull(book),
            storeLink: this.bookManager.getBookUrl(book, this.userData.settings.affiliateId) ?? UNLINKED_STORE_LINK,
            readerUrl: this.bookManager.findKindleReaderUrlOrNull(book)
        };
    }

    /** 蔵書や、絞り込みに関わるデータが変わった後に、一覧を選び直して、冊数の表示を更新する。 */
    refreshBookList() {
        this.bookListView.applyFilters();
        this.updateStats();
    }

    /**
     * 本の表紙画像の URL を返す。
     * @param {Object} book - 書籍オブジェクト
     * @returns {string|null} 画像のない本は null
     */
    findCoverImageUrlOrNull(book) {
        return book.productImage ? this.bookManager.getProductImageUrl(book) : null;
    }

    /**
     * 本のカードに出すものを返す。
     * @param {Object} book - 書籍オブジェクト
     * @returns {import('./ui/book-card.js').BookCardContent}
     * @throws {Error} Kindle インポートの本なのに bookId が ASIN の形式でない場合
     */
    describeBookCard(book) {
        return {
            book,
            note: this.userData.notes[book.bookId],
            linkTargets: this.getBookLinkTargets(book),
            coverImageUrl: this.findCoverImageUrlOrNull(book)
        };
    }

    /**
     * 蔵書か手動のシリーズ設定が変わったときに、本の一覧とシリーズの判定を作り直す。
     * @param {import('./usecases/library-session.js').LibrarySnapshot} snapshot - 新しい状態
     * @param {import('./usecases/library-session.js').LibrarySnapshot} previous - 直前の状態
     */
    reloadBooksAndSeriesIfChanged(snapshot, previous) {
        const seriesInputChanged = snapshot.library !== previous.library
            || snapshot.userData.seriesOverrides !== previous.userData.seriesOverrides;
        if (seriesInputChanged) {
            this.reloadBooksAndSeries();
        }
    }

    /**
     * セッションが持つ最新の蔵書を読み込み、シリーズの判定をやり直す。
     *
     * SeriesManager は判定結果をキャッシュするため、キャッシュを消してから判定し直す。
     * 前提: session と seriesManager が初期化済みであること。
     */
    reloadBooksAndSeries() {
        this.books = this.session.books;
        this.seriesManager.clearCache();
        const { seriesGroups, bookToSeriesMap } = this.seriesManager.detectAndGroupSeries(
            this.books, this.userData.seriesOverrides
        );
        this.seriesGroups = seriesGroups;
        this.bookToSeriesMap = bookToSeriesMap;
    }

    setupEventListeners() {
        this.bookListView.bindControls();
        this.bookshelfManagerView.bindControls();
        this.bookshelfOverviewView.bindControls();
        this.shareView.bindControls();
        this.dataTransferView.bindControls();
        this.importView.bindControls();
        this.addBookView.bindControls();

        document.getElementById('open-series-editor').addEventListener('click', () => {
            this.seriesEditor.open(null);
        });

        // Bookshelf selector
        document.getElementById('bookshelf-selector').addEventListener('change', (e) => {
            this.switchBookshelf(e.target.value);
        });

    }

    /**
     * 本の表紙とリンク欄で使うリンク先を返す。
     * @param {Object} book - 書籍オブジェクト
     * @returns {{coverUrl: string, readerUrl: string|null, storeUrl: string, storeLabel: string}}
     *   coverUrl は表紙を押したときの移動先。Kindle の本なら Kindle for Web、それ以外はストアのページ。
     *   readerUrl は Kindle の本以外では null。
     *   storeUrl はストアの URL を作れない本では '#'、storeLabel はそのとき '詳細'。
     * @throws {Error} Kindle インポートの本なのに bookId が ASIN の形式でない場合
     */
    getBookLinkTargets(book) {
        const storeUrlInfo = this.bookManager.getBookUrl(book, this.userData.settings.affiliateId);
        const storeUrl = storeUrlInfo?.url || '#';
        const readerUrl = this.bookManager.findKindleReaderUrlOrNull(book);
        return {
            coverUrl: readerUrl ?? storeUrl,
            readerUrl,
            storeUrl,
            storeLabel: storeUrlInfo?.label || '詳細'
        };
    }

    updateStats() {
        const totalBooks = this.books.length;

        document.getElementById('total-books').textContent = totalBooks.toLocaleString();
    }

    /**
     * 本棚の選択欄を、今の本棚で作り直す。選んでいる本棚はそのままにし、その本棚がなくなっていたら、全ての本の一覧に戻す。
     * 公開の設定が変わっていることがあるので、共有ページを開くボタンも合わせ直す。
     */
    updateBookshelfSelector() {
        const selector = document.getElementById('bookshelf-selector');
        const { bookshelves } = this.userData;
        selector.replaceChildren(
            new Option('📚 全ての本', ALL_BOOKS_BOOKSHELF_ID),
            ...bookshelves.map(bookshelf =>
                new Option(formatBookshelfLabel(bookshelf), bookshelf.id))
        );

        const currentBookshelfId = this.bookListView.currentBookshelfId;
        if (currentBookshelfId === ALL_BOOKS_BOOKSHELF_ID || bookshelves.some(bookshelf => bookshelf.id === currentBookshelfId)) {
            selector.value = currentBookshelfId;
            this.shareView.updateOpenButton(currentBookshelfId);
        } else {
            selector.value = ALL_BOOKS_BOOKSHELF_ID;
            this.switchBookshelf(ALL_BOOKS_BOOKSHELF_ID);
        }
    }

    switchBookshelf(bookshelfId) {
        this.shareView.updateOpenButton(bookshelfId);
        this.bookListView.showBookshelf(bookshelfId);
        this.updateStats();
    }

    showError(message) {
        const bookshelf = document.getElementById('bookshelf');
        setHtml(bookshelf, html`<div class="error-message">❌ ${message}</div>`);
    }

    hideLoading() {
        const loading = document.getElementById('loading');
        if (loading) {
            loading.style.display = 'none';
        }
    }
}

// Lazy Loading for Images
class LazyLoader {
    constructor() {
        this.observer = new IntersectionObserver(
            (entries) => {
                entries.forEach(entry => {
                    if (entry.isIntersecting) {
                        const img = entry.target;
                        img.src = img.dataset.src;
                        img.classList.remove('lazy');
                        this.observer.unobserve(img);
                    }
                });
            },
            { rootMargin: '50px' }
        );
    }

    observe() {
        document.querySelectorAll('.lazy').forEach(img => {
            this.observer.observe(img);
        });
    }
}

export { BookLogApp, LazyLoader };
