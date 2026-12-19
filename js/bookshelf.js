import { StorageKeyConflictError, migrateLegacyStorageKeys } from './adapters/storage-keys.js';
import { LocalStorageLibraryRepository } from './adapters/local-storage-repository.js';
import { fetchConfig, fetchLibraryFileOrNull } from './adapters/data-file-source.js';
import { CorruptStoredDataError, DataFileReadError } from './adapters/errors.js';
import { BookManager } from './book-manager.js';
import { InvalidLibraryFileError, InvalidSettingsError, InvalidUserDataError } from './domain/errors.js';
import { ALL_BOOKS_PER_PAGE } from './domain/settings.js';
import { getBookshelf, moveBookInOrder } from './domain/user-data.js';
import { openLibrarySession } from './usecases/library-session.js';
import { confirmAction, showMessage } from './ui/dialogs.js';
import { html, safeUrlOrNull, setHtml } from './ui/html.js';
import { renderMemo } from './ui/memo-html.js';
import { applyLibraryFile, clearAllLibraryData, createLibraryFileData } from './usecases/transfer-library.js';
import { HighlightsManager } from './highlights.js';
import { SeriesManager } from './domain/series.js';
import { SeriesEditor } from './series-editor.js';
import { StaticBookshelfGenerator } from './static-bookshelf-generator.js';

// book_log - Main JavaScript
// Debug flag system
const DEBUG = false; // Set to false for production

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

// 本のカードに出すメモの最大文字数（表示モード別）
const COVER_VIEW_MEMO_MAX_LENGTH = 300;
const LIST_VIEW_MEMO_MAX_LENGTH = 400;

// 「全て表示」のときに、1 ページの冊数として使う値。蔵書の冊数より十分大きければよい
const BOOKS_PER_PAGE_FOR_ALL = 999999;

class BookLogApp {
    constructor() {
        this.books = [];
        this.filteredBooks = [];
        this.currentView = 'covers';
        this.currentPage = 1;
        this.booksPerPage = 50;
        this.sortOrder = 'custom';
        this.sortDirection = 'desc';

        // シリーズグループ化関連
        this.seriesManager = null;
        this.seriesGroups = [];
        this.bookToSeriesMap = new Map();
        this.enableSeriesGrouping = false;
        this.displayItems = []; // 表示用アイテム（本またはシリーズ）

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
            this.updateSortDirectionButton();
            this.renderBookshelfOverview();
            this.updateDisplay();
            this.updateStats();
            
            // Initialize HighlightsManager after bookshelf is ready
            window.highlightsManager = new HighlightsManager(this);
            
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
        this.staticGenerator = new StaticBookshelfGenerator(this.bookManager, this.session);

        this.seriesManager = new SeriesManager();
        this.reloadBooksAndSeries();
        this.session.subscribe((snapshot, previous) => this.reloadBooksAndSeriesIfChanged(snapshot, previous));
        this.seriesEditor = new SeriesEditor(this);

        this.applySettingsToControls();
        this.applyFilters();
    }

    /**
     * 読み込んだ表示の設定を、画面の状態と操作部品に写す。
     */
    applySettingsToControls() {
        const { settings } = this.userData;
        this.currentView = settings.defaultView;
        document.getElementById('cover-size').value = settings.coverSize;
        this.booksPerPage = settings.booksPerPage === ALL_BOOKS_PER_PAGE ? BOOKS_PER_PAGE_FOR_ALL : settings.booksPerPage;
        document.getElementById('books-per-page').value = settings.booksPerPage;
        this.showImagesInOverview = settings.showImagesInOverview;

        this.enableSeriesGrouping = settings.enableSeriesGrouping;
        const seriesGroupingCheckbox = document.getElementById('series-grouping');
        if (seriesGroupingCheckbox) {
            seriesGroupingCheckbox.checked = this.enableSeriesGrouping;
        }

        this.sortOrder = settings.sortOrder;
        document.getElementById('sort-order').value = this.sortOrder;
        this.sortDirection = settings.sortDirection;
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
        // View toggle buttons
        document.getElementById('view-covers').addEventListener('click', () => this.setView('covers'));
        document.getElementById('view-list').addEventListener('click', () => this.setView('list'));

        
        // Search
        document.getElementById('search-input').addEventListener('input', (e) => {
            this.search(e.target.value);
        });
        
        // Filters
        
        
        // Star rating filters
        ['star-0', 'star-1', 'star-2', 'star-3', 'star-4', 'star-5'].forEach(id => {
            document.getElementById(id).addEventListener('change', () => this.applyFilters());
        });

        // Series grouping toggle
        const seriesGroupingCheckbox = document.getElementById('series-grouping');
        if (seriesGroupingCheckbox) {
            seriesGroupingCheckbox.addEventListener('change', (e) => {
                this.setSeriesGroupingEnabled(e.target.checked);
            });
        }

        document.getElementById('open-series-editor').addEventListener('click', () => {
            this.seriesEditor.open(null);
        });

        // Sort
        document.getElementById('sort-order').addEventListener('change', (e) => {
            this.sortOrder = e.target.value;
            this.updateSortDirectionButton();
            this.applySorting();
        });
        
        document.getElementById('sort-direction').addEventListener('click', () => {
            this.toggleSortDirection();
        });

        // Books per page
        document.getElementById('books-per-page').addEventListener('change', (e) => {
            this.setBooksPerPage(e.target.value);
        });

        // Cover size
        document.getElementById('cover-size').addEventListener('change', (e) => {
            this.setCoverSize(e.target.value);
        });

        // Bookshelf selector
        document.getElementById('bookshelf-selector').addEventListener('change', (e) => {
            this.switchBookshelf(e.target.value);
            this.updateStaticPageButton(e.target.value);
        });

        // Static page button
        const viewStaticPageBtn = document.getElementById('view-static-page');
        if (viewStaticPageBtn) {
            viewStaticPageBtn.addEventListener('click', () => this.openStaticPage());
        }

        // Export button
        document.getElementById('export-unified').addEventListener('click', () => {
            this.exportUnifiedData();
        });

        // Settings export button
        const exportSettingsBtn = document.getElementById('export-settings');
        if (exportSettingsBtn) {
            exportSettingsBtn.addEventListener('click', () => {
                this.exportDefaultSettings();
            });
        }

        // Bookshelf management
        const manageBookshelves = document.getElementById('manage-bookshelves');
        if (manageBookshelves) {
            manageBookshelves.addEventListener('click', () => {
                this.showBookshelfManager();
            });
        }

        // Add bookshelf button
        const addBookshelfBtn = document.getElementById('add-bookshelf');
        if (addBookshelfBtn) {
            addBookshelfBtn.addEventListener('click', () => {
                this.addBookshelf();
            });
        }

        // Library management buttons - use correct IDs
        document.getElementById('import-kindle').addEventListener('click', () => {
            this.showImportModal();
        });

        document.getElementById('add-book-manually').addEventListener('click', () => {
            this.showAddBookModal();
        });


        // 統合エクスポートボタンは上で定義済み（export-library削除）

        // Import from file button
        document.getElementById('import-from-file').addEventListener('click', () => {
            this.importFromFile();
        });

        this.setupBookSelectionListeners();

        // Bookshelf display toggle
        const toggleBtn = document.getElementById('toggle-bookshelf-display');
        if (toggleBtn) {
            toggleBtn.addEventListener('click', () => {
                this.toggleBookshelfDisplay();
            });
        }

        // Modal close - individual handlers for each modal
        const bookModalClose = document.getElementById('modal-close');
        if (bookModalClose) {
            bookModalClose.addEventListener('click', () => this.closeModal());
        }

        const bookshelfModalClose = document.getElementById('bookshelf-modal-close');
        if (bookshelfModalClose) {
            bookshelfModalClose.addEventListener('click', () => this.closeBookshelfModal());
        }

        const importModalClose = document.getElementById('import-modal-close');
        if (importModalClose) {
            importModalClose.addEventListener('click', () => this.closeImportModal());
        }

        const addBookModalClose = document.getElementById('add-book-modal-close');
        if (addBookModalClose) {
            addBookModalClose.addEventListener('click', () => this.closeAddBookModal());
        }

        const bookshelfFormModalClose = document.getElementById('bookshelf-form-modal-close');
        if (bookshelfFormModalClose) {
            bookshelfFormModalClose.addEventListener('click', () => this.closeBookshelfForm());
        }

        const cancelBookshelfForm = document.getElementById('cancel-bookshelf-form');
        if (cancelBookshelfForm) {
            cancelBookshelfForm.addEventListener('click', () => this.closeBookshelfForm());
        }

        const saveBookshelfForm = document.getElementById('save-bookshelf-form');
        if (saveBookshelfForm) {
            saveBookshelfForm.addEventListener('click', () => this.saveBookshelfForm());
        }

        // Enter key to submit bookshelf form
        const bookshelfNameInput = document.getElementById('bookshelf-name');
        if (bookshelfNameInput) {
            bookshelfNameInput.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') {
                    this.saveBookshelfForm();
                }
            });
        }

        // 手動追加ボタン
        const addManuallyBtn = document.getElementById('add-manually');
        if (addManuallyBtn) {
            addManuallyBtn.addEventListener('click', () => this.addBookManually());
        }

        // ASIN自動取得ボタン
        const fetchBookInfoBtn = document.getElementById('fetch-book-info');
        if (fetchBookInfoBtn) {
            fetchBookInfoBtn.addEventListener('click', () => this.fetchBookInfoFromASIN());
        }

        // ASIN入力フィールドでEnterキー押下時の自動取得
        const asinInput = document.getElementById('manual-asin');
        if (asinInput) {
            asinInput.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    this.fetchBookInfoFromASIN();
                }
            });
        }

        // ソース選択タブ
        const sourceTabs = document.querySelectorAll('.source-tab');
        sourceTabs.forEach(tab => {
            tab.addEventListener('click', (e) => {
                this.switchSourceTab(e.target.dataset.source);
            });
        });

        // Google Books自動取得ボタン
        const fetchGoogleBookInfoBtn = document.getElementById('fetch-google-book-info');
        if (fetchGoogleBookInfoBtn) {
            fetchGoogleBookInfoBtn.addEventListener('click', () => this.fetchGoogleBookInfo());
        }

        // Google Books追加ボタン
        const addFromGoogleBtn = document.getElementById('add-from-google');
        if (addFromGoogleBtn) {
            addFromGoogleBtn.addEventListener('click', () => this.addBookFromGoogle());
        }

        // Google Books入力フィールドでEnterキー押下時の自動取得
        const googleVolumeId = document.getElementById('google-volume-id');
        if (googleVolumeId) {
            googleVolumeId.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    this.fetchGoogleBookInfo();
                }
            });
        }

        // Clear library button
        document.getElementById('clear-library').addEventListener('click', () => {
            this.clearLibrary();
        });

        // Sync from server button
        const syncFromServerBtn = document.getElementById('sync-from-server');
        if (syncFromServerBtn) {
            syncFromServerBtn.addEventListener('click', () => {
                this.syncFromServer();
            });
        }

        // Static share modal
        const staticShareModalClose = document.getElementById('static-share-modal-close');
        if (staticShareModalClose) {
            staticShareModalClose.addEventListener('click', () => this.closeStaticShareModal());
        }

        const generateStaticPageBtn = document.getElementById('generate-static-page');
        if (generateStaticPageBtn) {
            generateStaticPageBtn.addEventListener('click', () => this.generateStaticPage());
        }

        const cancelStaticShareBtn = document.getElementById('cancel-static-share');
        if (cancelStaticShareBtn) {
            cancelStaticShareBtn.addEventListener('click', () => this.closeStaticShareModal());
        }

        // Event delegation for modal content
        document.addEventListener('click', (e) => {
            // 編集モード切り替え
            if (e.target.classList.contains('edit-mode-btn')) {
                const asin = e.target.dataset.bookId;
                const book = this.books.find(b => b.bookId === asin);
                if (book) {
                    this.showBookDetail(book, true);
                }
            }

            // 編集キャンセル
            if (e.target.classList.contains('cancel-edit-btn')) {
                const asin = e.target.dataset.bookId;
                const book = this.books.find(b => b.bookId === asin);
                if (book) {
                    this.showBookDetail(book, false);
                }
            }
        });
    }

    setView(view) {
        this.currentView = view;
        
        // Update button states
        document.querySelectorAll('.view-toggle .btn').forEach(btn => {
            btn.classList.remove('active');
        });
        document.getElementById(`view-${view}`).classList.add('active');
        
        this.updateDisplay();
    }

    search(query) {
        this.searchQuery = query.toLowerCase();
        this.applyFilters();
    }

    applyFilters() {
        this.filteredBooks = this.books.filter(book => {
            // Bookshelf filter
            if (this.currentBookshelf && this.currentBookshelf !== 'all') {
                const bookshelf = this.userData.bookshelves?.find(b => b.id === this.currentBookshelf);
                if (bookshelf && bookshelf.books && !bookshelf.books.includes(book.bookId)) {
                    return false;
                }
            }
            
            
            // Star rating filter
            const enabledRatings = [];
            for (let i = 0; i <= 5; i++) {
                if (document.getElementById(`star-${i}`).checked) {
                    enabledRatings.push(i);
                }
            }
            const bookRating = this.userData.notes[book.bookId]?.rating || 0;
            if (!enabledRatings.includes(bookRating)) {
                return false;
            }
            
            // Search filter
            if (this.searchQuery) {
                const searchText = `${book.title} ${book.authors}`.toLowerCase();
                if (!searchText.includes(this.searchQuery)) {
                    return false;
                }
            }
            
            return true;
        });
        
        this.applySorting();
    }

    applySorting() {
        this.filteredBooks.sort((a, b) => {
            let aValue = a[this.sortOrder];
            let bValue = b[this.sortOrder];
            
            if (this.sortOrder === 'acquiredTime') {
                aValue = parseInt(aValue);
                bValue = parseInt(bValue);
            }
            
            if (typeof aValue === 'string') {
                aValue = aValue.toLowerCase();
                bValue = bValue.toLowerCase();
            }
            
            let comparison = 0;
            if (aValue > bValue) comparison = 1;
            if (aValue < bValue) comparison = -1;
            
            return this.sortDirection === 'asc' ? comparison : -comparison;
        });

        // シリーズグループ化を適用
        this.applySeriesGrouping();

        this.currentPage = 1;
        this.updateDisplay();
        this.updateStats();
    }

    /**
     * シリーズグループ化を適用
     * @returns {Array<Object|SeriesInfo>} 表示用リスト
     */
    applySeriesGrouping() {
        if (!this.enableSeriesGrouping || !this.seriesManager) {
            // グループ化が無効な場合は、filteredBooksをそのまま表示
            this.displayItems = this.filteredBooks.map(book => ({
                type: 'book',
                data: book
            }));
            return this.displayItems;
        }

        // シリーズグループ化が有効な場合
        const processedSeriesIds = new Set();
        this.displayItems = [];

        this.filteredBooks.forEach(book => {
            const seriesId = this.bookToSeriesMap.get(book.bookId);

            if (seriesId && !processedSeriesIds.has(seriesId)) {
                // シリーズに属する本の場合、シリーズとして追加
                const series = this.seriesManager.getSeriesById(seriesId);
                if (series) {
                    // フィルター後の本がシリーズに含まれているか確認
                    const filteredVolumes = series.volumes.filter(v =>
                        this.filteredBooks.some(fb => fb.bookId === v.book.bookId)
                    );

                    if (filteredVolumes.length >= 2) {
                        // 2冊以上フィルター後に残っていればシリーズとして表示
                        this.displayItems.push({
                            type: 'series',
                            data: {
                                ...series,
                                filteredVolumes // フィルター後の巻リスト
                            }
                        });
                        processedSeriesIds.add(seriesId);
                    } else {
                        // 1冊のみの場合は個別の本として表示
                        this.displayItems.push({
                            type: 'book',
                            data: book
                        });
                    }
                }
            } else if (!seriesId) {
                // シリーズに属さない本
                this.displayItems.push({
                    type: 'book',
                    data: book
                });
            }
            // シリーズに属するが既に処理済みの場合はスキップ
        });

        return this.displayItems;
    }

    /**
     * シリーズグループ化の有効/無効を切り替え
     * @param {boolean} enabled
     */
    async setSeriesGroupingEnabled(enabled) {
        await this.session.updateSettings({ enableSeriesGrouping: enabled });
        this.enableSeriesGrouping = enabled;
        this.applyFilters();
    }

    toggleSortDirection() {
        this.sortDirection = this.sortDirection === 'asc' ? 'desc' : 'asc';
        this.updateSortDirectionButton();
        this.applySorting();
    }

    /**
     * 1 ページに出す本の数を変えて、保存する。
     * @param {string} value - 画面の選択肢の値。冊数を表す数字か 'all'
     */
    async setBooksPerPage(value) {
        await this.session.updateSettings({ booksPerPage: value });
        const { booksPerPage } = this.userData.settings;
        this.booksPerPage = booksPerPage === ALL_BOOKS_PER_PAGE
            ? (this.filteredBooks.length || BOOKS_PER_PAGE_FOR_ALL)
            : booksPerPage;
        this.currentPage = 1;
        this.updateDisplay();
    }

    async setCoverSize(size) {
        await this.session.updateSettings({ coverSize: size });

        // Apply CSS class to bookshelf container
        const bookshelf = document.getElementById('bookshelf');
        bookshelf.classList.remove('size-small', 'size-medium', 'size-large');
        bookshelf.classList.add(`size-${size}`);
    }

    updateSortDirectionButton() {
        const button = document.getElementById('sort-direction');
        
        if (this.sortOrder === 'custom') {
            button.textContent = '📝 カスタム順';
            button.disabled = true;
            button.style.opacity = '0.5';
        } else {
            button.disabled = false;
            button.style.opacity = '1';
            
            // 並び順の種類に応じてテキストを変更
            if (this.sortOrder === 'acquiredTime') {
                // 時系列・状態の場合
                if (this.sortDirection === 'asc') {
                    button.textContent = '↑ 古い順';
                } else {
                    button.textContent = '↓ 新しい順';
                }
            } else {
                // 文字列（タイトル・著者）の場合
                if (this.sortDirection === 'asc') {
                    button.textContent = '↑ 昇順（A→Z）';
                } else {
                    button.textContent = '↓ 降順（Z→A）';
                }
            }
        }
    }


    /**
     * 表紙の大きさの設定を返す。
     * @returns {string} 'small' / 'medium' / 'large'。設定が無ければ 'medium'
     */
    getCoverSize() {
        return this.userData.settings.coverSize;
    }

    updateDisplay() {
        const bookshelf = document.getElementById('bookshelf');
        bookshelf.textContent = '';
        
        // Apply view and cover size classes
        bookshelf.className = `bookshelf view-${this.currentView} size-${this.getCoverSize()}`;
        
        this.renderStandardView(bookshelf);
        
        this.setupPagination();
    }



    renderStandardView(container) {
        // シリーズグループ化が有効な場合はdisplayItemsを使用
        let itemsToRender;

        if (this.enableSeriesGrouping && this.displayItems.length > 0) {
            itemsToRender = [...this.displayItems];
        } else {
            // Apply custom book order only if sort order is set to 'custom'
            const currentBookshelfId = document.getElementById('bookshelf-selector').value;
            let booksToRender = [...this.filteredBooks];

            if (this.sortOrder === 'custom' && this.userData.bookOrder && this.userData.bookOrder[currentBookshelfId]) {
                const customOrder = this.userData.bookOrder[currentBookshelfId];

                // Sort books according to custom order, with unordered books at the end
                booksToRender.sort((a, b) => {
                    const aIndex = customOrder.indexOf(a.bookId);
                    const bIndex = customOrder.indexOf(b.bookId);

                    if (aIndex === -1 && bIndex === -1) return 0; // Both not in custom order
                    if (aIndex === -1) return 1; // a not in custom order, put at end
                    if (bIndex === -1) return -1; // b not in custom order, put at end
                    return aIndex - bIndex; // Both in custom order, use custom order
                });
            }

            itemsToRender = booksToRender.map(book => ({ type: 'book', data: book }));
        }

        // Handle pagination - 値を一度に取得して固定
        const booksPerPage = parseInt(this.booksPerPage) || 50;  // 安全な値として取得
        const currentPage = parseInt(this.currentPage) || 1;

        let itemsToShow;
        if (booksPerPage >= itemsToRender.length) {
            // Show all items
            itemsToShow = itemsToRender;
        } else {
            // Show paginated items
            const startIndex = (currentPage - 1) * booksPerPage;
            const endIndex = startIndex + booksPerPage;
            itemsToShow = itemsToRender.slice(startIndex, endIndex);
        }

        itemsToShow.forEach(item => {
            if (item.type === 'series') {
                container.appendChild(this.createSeriesElement(item.data, this.currentView));
            } else {
                container.appendChild(this.createBookElement(item.data, this.currentView));
            }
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

    /**
     * リンク欄の先頭に置くボタンの HTML を返す。
     *
     * 本棚の Kindle の本はすべて購入済みなので、カードには「読む」ボタンだけを置く。
     * 商品ページへは詳細画面から移動できる。Kindle 以外の本はストアのページへのリンクを置く。
     *
     * @param {Object} linkTargets - getBookLinkTargets の戻り値
     * @returns {import('./ui/html.js').SafeHtml} 別タブで開く <a> 要素 1 つの HTML。readerUrl があれば「読む」、無ければストアへのリンク
     */
    renderPrimaryLinkHtml(linkTargets) {
        if (linkTargets.readerUrl) {
            return html`<a href="${linkTargets.readerUrl}" target="_blank" rel="noopener noreferrer" class="book-link reader-link">📖 読む</a>`;
        }
        return html`<a href="${linkTargets.storeUrl}" target="_blank" rel="noopener noreferrer" class="book-link store-link">${linkTargets.storeLabel}</a>`;
    }

    /**
     * 本のカード要素を生成する。
     *
     * TOP ページの本棚とシリーズ詳細で、本の見た目と押したときの動きを揃えるために共用する。
     * 表紙は Kindle の本なら Kindle for Web、それ以外はストアのページを別タブで開く
     * （ストアの URL を作れない本はリンク先が '#' になる）。
     * ドラッグでの並べ替えは付けない（TOP ページだけの機能なので createBookElement で付ける）。
     *
     * 前提: 表紙画像は遅延読み込み（class="lazy"）なので、#bookshelf の外に置く場合は
     * DOM に入れたあとで window.lazyLoader.observe() を呼ぶこと。
     *
     * @param {Object} book - 書籍オブジェクト
     * @param {string} displayType - 'covers'（または 'cover'）なら表紙表示、それ以外はリスト表示
     * @param {function(): void} onShowDetail - 「詳細」を押したときに呼ぶ処理
     * @returns {HTMLElement} class="book-item" のカード要素
     * @throws {Error} Kindle インポートの本なのに bookId が ASIN の形式でない場合
     */
    createBookCardElement(book, displayType, onShowDetail) {
        const bookElement = document.createElement('div');
        bookElement.className = 'book-item';
        bookElement.dataset.bookId = book.bookId;

        const userNote = this.userData.notes[book.bookId];
        const linkTargets = this.getBookLinkTargets(book);
        const isCoverView = displayType === 'cover' || displayType === 'covers';
        const placeholderHtml = isCoverView
            ? html`<div class="book-cover-placeholder">${book.title}</div>`
            : html`<div class="book-cover-placeholder">📖</div>`;
        const memoMaxLength = isCoverView ? COVER_VIEW_MEMO_MAX_LENGTH : LIST_VIEW_MEMO_MAX_LENGTH;

        setHtml(bookElement, html`
            <div class="book-cover-container">
                <a href="${linkTargets.coverUrl}" target="_blank" rel="noopener noreferrer" class="book-cover-link">
                    ${book.productImage ?
                        html`<img class="book-cover lazy" data-src="${this.bookManager.getProductImageUrl(book)}" alt="${book.title}">` :
                        placeholderHtml
                    }
                </a>
            </div>
            <div class="book-info">
                <div class="book-title">${book.title}</div>
                <div class="book-author">${book.authors}</div>
                <div class="book-links">
                    ${this.renderPrimaryLinkHtml(linkTargets)}
                    <a href="#" class="book-link detail-link">詳細</a>
                </div>
                ${userNote?.memo ? html`<div class="book-memo">📝 ${this.formatMemoForDisplay(userNote.memo, memoMaxLength)}</div>` : ''}
                ${this.displayStarRating(userNote?.rating)}
            </div>
        `);

        bookElement.querySelector('.detail-link').addEventListener('click', (e) => {
            e.preventDefault();
            onShowDetail();
        });

        return bookElement;
    }

    /**
     * TOP ページの本棚に置く、ドラッグで並べ替えられる本のカード要素を生成する。
     * @param {Object} book - 書籍オブジェクト
     * @param {string} displayType - 'covers'（または 'cover'）なら表紙表示、それ以外はリスト表示
     * @returns {HTMLElement} class="book-item" のカード要素
     * @throws {Error} Kindle インポートの本なのに bookId が ASIN の形式でない場合
     */
    createBookElement(book, displayType) {
        const bookElement = this.createBookCardElement(book, displayType, () => this.showBookDetail(book));
        bookElement.draggable = true;
        bookElement.setAttribute('data-book-id-attr', book.bookId);

        const dragHandle = document.createElement('div');
        dragHandle.className = 'drag-handle';
        dragHandle.textContent = '⋮⋮';
        bookElement.querySelector('.book-cover-container').prepend(dragHandle);

        bookElement.addEventListener('dragstart', (e) => this.handleDragStart(e));
        bookElement.addEventListener('dragover', (e) => this.handleDragOver(e));
        bookElement.addEventListener('drop', (e) => this.handleDrop(e));
        bookElement.addEventListener('dragend', (e) => this.handleDragEnd(e));

        // ドラッグ中やつまみを押したときは、表紙のリンクや「詳細」まで届かせない。
        // リンク自身のハンドラより先に止めるため、キャプチャ段階で受ける。
        bookElement.addEventListener('click', (e) => {
            if (e.target.closest('.drag-handle') || bookElement.classList.contains('dragging')) {
                e.preventDefault();
                e.stopPropagation();
            }
        }, true);

        return bookElement;
    }

    /**
     * シリーズ表示要素を生成する。
     *
     * 表紙を押すとシリーズ詳細を開く。どの巻を読むかは詳細画面で選ぶので、
     * カードには特定の巻へ飛ぶリンクを置かない。
     *
     * @param {SeriesInfo} series - シリーズ情報
     * @param {string} displayType - 表示タイプ（covers/list）
     * @returns {HTMLElement}
     */
    createSeriesElement(series, displayType) {
        const seriesElement = document.createElement('div');
        seriesElement.className = 'book-item series-item';
        seriesElement.dataset.seriesId = series.seriesId;

        const representativeBook = series.representativeBook;
        const totalVolumes = series.filteredVolumes ? series.filteredVolumes.length : series.totalVolumes;
        const isCoverView = displayType === 'cover' || displayType === 'covers';
        const placeholderHtml = isCoverView
            ? html`<div class="book-cover-placeholder">${series.seriesName}</div>`
            : html`<div class="book-cover-placeholder">📚</div>`;

        setHtml(seriesElement, html`
            <div class="book-cover-container series-cover-container">
                <div class="series-badge">全${totalVolumes}巻</div>
                <a href="#" class="book-cover-link series-cover-link" title="シリーズ詳細を開く">
                    ${representativeBook.productImage ?
                        html`<img class="book-cover lazy" data-src="${this.bookManager.getProductImageUrl(representativeBook)}" alt="${series.seriesName}">` :
                        placeholderHtml
                    }
                </a>
            </div>
            <div class="book-info">
                <div class="book-title">${series.seriesName}</div>
                <div class="book-author">${series.authors}</div>
            </div>
        `);

        seriesElement.querySelector('.series-cover-link').addEventListener('click', (e) => {
            e.preventDefault();
            this.showSeriesDetail(series.seriesId);
        });

        return seriesElement;
    }

    handleDragStart(e) {
        // Get the book-item element, not the drag handle
        const bookItem = e.target.closest('.book-item');
        this.draggedElement = bookItem;
        this.draggedBookId = bookItem.dataset.bookId;
        bookItem.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', this.draggedBookId);
        console.log('🎯 Drag started:', this.draggedBookId, bookItem);
    }

    handleDragOver(e) {
        if (e.preventDefault) {
            e.preventDefault();
        }
        e.dataTransfer.dropEffect = 'move';
        
        // Visual feedback
        const target = e.target.closest('.book-item');
        if (target && target !== this.draggedElement) {
            target.style.borderLeft = '3px solid #3498db';
        }
        
        return false;
    }

    handleDrop(e) {
        if (e.stopPropagation) {
            e.stopPropagation();
        }

        const target = e.target.closest('.book-item');
        if (target && target !== this.draggedElement) {
            const targetBookId = target.dataset.bookId;
            this.reorderBooks(this.draggedBookId, targetBookId);
        }

        // Clear visual feedback
        document.querySelectorAll('.book-item').forEach(item => {
            item.style.borderLeft = '';
        });

        return false;
    }

    handleDragEnd(e) {
        const bookItem = e.target.closest('.book-item');
        if (bookItem) {
            bookItem.classList.remove('dragging');
        }
        this.draggedElement = null;
        this.draggedBookId = null;
        
        // Clear all visual feedback
        document.querySelectorAll('.book-item').forEach(item => {
            item.style.borderLeft = '';
        });
        console.log('🎯 Drag ended');
    }

    async reorderBooks(draggedASIN, targetBookId) {
        const currentBookshelfId = document.getElementById('bookshelf-selector').value;
        const savedOrder = this.userData.bookOrder[currentBookshelfId] ?? [];
        // まだ並べ替えたことのない本棚は、今の表示の順から始める
        const currentOrder = savedOrder.length === 0 ? this.filteredBooks.map(book => book.bookId) : savedOrder;
        await this.session.setBookOrder(currentBookshelfId, moveBookInOrder(currentOrder, draggedASIN, targetBookId));

        // Switch to custom order automatically when manually reordering
        this.sortOrder = 'custom';
        document.getElementById('sort-order').value = 'custom';
        
        this.updateDisplay();
    }

    showBookDetail(book, isEditMode = false) {
        const modal = document.getElementById('book-modal');
        const modalBody = document.getElementById('modal-body');

        const isHidden = this.userData.hiddenBooks && this.userData.hiddenBooks.includes(book.bookId);
        const userNote = this.userData.notes[book.bookId] || { memo: '', rating: 0 };
        const bookUrlInfo = this.bookManager.getBookUrl(book, this.userData.settings.affiliateId);
        const bookUrl = bookUrlInfo?.url || '#';
        const bookLinkLabel = bookUrlInfo?.label || 'ストア';
        const bookLinkIcon = bookUrlInfo?.icon || '📖';
        const readerUrl = this.bookManager.findKindleReaderUrlOrNull(book);

        setHtml(modalBody, html`
            <div class="book-detail">
                <div class="book-detail-header">
                    ${book.productImage ?
                        html`<img class="book-detail-cover" src="${this.bookManager.getProductImageUrl(book)}" alt="${book.title}">` :
                        html`<div class="book-detail-cover-placeholder">📖</div>`
                    }
                    <div class="book-detail-info">
                        <div class="book-info-section" style="${isEditMode ? 'display: none;' : ''}">
                            <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 1rem;">
                                <h2 style="margin: 0; color: #2c3e50; flex: 1;">${book.title}</h2>
                                <button class="btn btn-primary edit-mode-btn" data-book-id="${book.bookId}" style="margin-left: 1rem; padding: 0.5rem 1rem; font-size: 0.9rem;">✏️ 編集</button>
                            </div>
                            <p style="margin: 0 0 0.5rem 0; color: #7f8c8d;"><strong>著者:</strong> ${book.authors}</p>
                            <p style="margin: 0 0 0.5rem 0; color: #7f8c8d;"><strong>購入日:</strong> ${new Date(book.acquiredTime).toLocaleDateString('ja-JP')}</p>
                            <p style="margin: 0 0 0.5rem 0; color: #7f8c8d;"><strong>商品コード:</strong> ${book.bookId}</p>
                            ${book.updatedBookId ? html`<p style="margin: 0 0 0.5rem 0; color: #7f8c8d;"><strong>変更後商品コード:</strong> ${book.updatedBookId}</p>` : ''}
                        </div>
                        <div class="book-edit-section" style="${isEditMode ? '' : 'display: none;'}">
                            <div class="edit-field">
                                <label>📖 タイトル</label>
                                <input type="text" class="edit-title" data-book-id="${book.bookId}" value="${book.title}" />
                            </div>
                            <div class="edit-field">
                                <label>✍️ 著者</label>
                                <input type="text" class="edit-authors" data-book-id="${book.bookId}" value="${book.authors}" />
                            </div>
                            <div class="edit-field">
                                <label>📅 購入日</label>
                                <input type="date" class="edit-acquired-time" data-book-id="${book.bookId}" value="${new Date(book.acquiredTime).toISOString().split('T')[0]}" />
                            </div>
                            <div class="edit-field">
                                <label>🔖 オリジナル商品コード</label>
                                <input type="text" class="edit-original-asin" data-book-id="${book.bookId}" value="${book.bookId}" maxlength="10" pattern="[A-Z0-9]{10}" />
                                <small class="field-help">※ 元の商品コード（通常は変更不要）</small>
                            </div>
                            <div class="edit-field">
                                <label>🔗 変更後商品コード（オプション）</label>
                                <input type="text" class="edit-updated-asin" data-book-id="${book.bookId}" value="${book.updatedBookId}" placeholder="新しい商品コードがある場合のみ入力" maxlength="10" pattern="[A-Z0-9]{10}" />
                                <small class="field-help">※ Amazonで商品コードが変更された場合の新しいコードを入力</small>
                            </div>
                            <div class="edit-actions" style="margin-top: 1rem; display: flex; gap: 0.5rem;">
                                <button class="btn btn-small save-book-changes" data-book-id="${book.bookId}">💾 変更を保存</button>
                                <button class="btn btn-small btn-secondary cancel-edit-btn" data-book-id="${book.bookId}">❌ キャンセル</button>
                            </div>
                        </div>


                        <div class="book-actions">
                            ${readerUrl ? html`<a class="store-link reader-link" href="${readerUrl}" target="_blank" rel="noopener">📖 Kindleで読む</a>` : ''}
                            <a class="store-link" href="${bookUrl}" target="_blank" rel="noopener">
                                ${bookLinkIcon} ${bookLinkLabel}で見る
                            </a>
                            <button class="btn btn-danger delete-btn" data-book-id="${book.bookId}" style="${isEditMode ? '' : 'display: none;'}">
                                🗑️ 本を削除
                            </button>
                        </div>
                        
                        <div class="bookshelf-actions" style="margin-top: 1rem; ${isEditMode ? '' : 'display: none;'}">
                            <div style="margin-bottom: 1rem;">
                                <label for="bookshelf-select-${book.bookId}">📚 本棚に追加:</label>
                                <select id="bookshelf-select-${book.bookId}" class="bookshelf-select">
                                    <option value="">本棚を選択...</option>
                                    ${this.userData.bookshelves ? this.userData.bookshelves.map(bs => 
                                        html`<option value="${bs.id}">${bs.emoji || '📚'} ${bs.name}</option>`
                                    ) : ''}
                                </select>
                                <button class="btn btn-secondary add-to-bookshelf" data-book-id="${book.bookId}">追加</button>
                            </div>
                            
                            <div class="current-bookshelves">
                                <label>📚 現在の本棚:</label>
                                <div id="current-bookshelves-${book.bookId}">
                                    ${this.userData.bookshelves ? this.userData.bookshelves
                                        .filter(bs => bs.books && bs.books.includes(book.bookId))
                                        .map(bs => html`
                                            <div class="bookshelf-item" style="display: inline-flex; align-items: center; margin: 0.25rem; padding: 0.25rem 0.5rem; background-color: #f0f0f0; border-radius: 4px;">
                                                <span>${bs.emoji || '📚'} ${bs.name}</span>
                                                <button class="btn btn-small btn-danger remove-from-bookshelf" 
                                                        data-book-id="${book.bookId}" 
                                                        data-bookshelf-id="${bs.id}" 
                                                        style="margin-left: 0.5rem; padding: 0.125rem 0.25rem; font-size: 0.75rem;">
                                                    ❌
                                                </button>
                                            </div>
                                        `) : ''}
                                </div>
                                ${this.userData.bookshelves && this.userData.bookshelves.filter(bs => bs.books && bs.books.includes(book.bookId)).length === 0 ? 
                                    html`<p style="color: #888; font-style: italic; margin: 0.5rem 0;">この本はまだどの本棚にも追加されていません</p>` : ''}
                            </div>
                        </div>
                    </div>
                </div>
                
                <div class="book-notes-section" style="${!isEditMode && !userNote.memo ? 'display: none;' : ''}">
                    <h3>📝 個人メモ</h3>
                    ${!isEditMode && userNote.memo ? html`
                        <div class="note-display" style="background: #f8f9fa; padding: 1rem; border-radius: 8px; border-left: 4px solid #007bff;">${renderMemo(userNote.memo)}</div>
                    ` : ''}
                    <textarea class="note-textarea large-textarea" data-book-id="${book.bookId}" rows="6" placeholder="この本についてのメモやおすすめポイントを記入...&#10;&#10;改行も使えます。" style="${isEditMode ? '' : 'display: none;'}">${userNote.memo || ''}</textarea>
                    <div class="note-preview" style="${isEditMode ? (userNote.memo ? 'display: block;' : 'display: none;') : 'display: none;'}">
                        <h4>📄 プレビュー</h4>
                        <div class="note-preview-content">${isEditMode && userNote.memo ? renderMemo(userNote.memo) : ''}</div>
                    </div>
                    <p class="note-help" style="${isEditMode ? '' : 'display: none;'}">💡 メモを記入すると自動的に公開されます • 改行は表示に反映されます</p>

                    <div class="rating-section" style="${isEditMode ? '' : 'display: none;'}">
                        <h4>⭐ 星評価</h4>
                        <div class="star-rating" data-book-id="${book.bookId}" data-current-rating="${userNote.rating || 0}">
                            ${this.generateStarRating(userNote.rating || 0)}
                        </div>
                        <button class="btn btn-small rating-reset" data-book-id="${book.bookId}">評価をリセット</button>
                    </div>
                </div>
                
                <div class="book-highlights-section" id="highlights-${book.bookId}">
                    <h3>🎯 ハイライト</h3>
                    <div class="highlights-loading">ハイライトを読み込み中...</div>
                </div>
            </div>
        `);
        
        // Setup modal event listeners
        const noteTextarea = modalBody.querySelector('.note-textarea');
        noteTextarea.addEventListener('blur', (e) => {
            this.saveNote(e.target.dataset.bookId, e.target.value);
        });

        // リアルタイムプレビュー（編集モードの時のみ）
        if (isEditMode) {
            noteTextarea.addEventListener('input', (e) => {
                this.updateMemoPreview(e.target);
            });
        }
        
        const addToBookshelfBtn = modalBody.querySelector('.add-to-bookshelf');
        if (addToBookshelfBtn) {
            addToBookshelfBtn.addEventListener('click', (e) => {
                this.addBookToBookshelf(e.target.dataset.bookId);
            });
        }
        
        // Remove from bookshelf buttons
        modalBody.querySelectorAll('.remove-from-bookshelf').forEach(button => {
            button.addEventListener('click', (e) => {
                const asin = e.target.dataset.bookId;
                const bookshelfId = e.target.dataset.bookshelfId;
                this.removeFromBookshelf(asin, bookshelfId);
            });
        });
        
        // Rating reset button
        const ratingResetBtn = modalBody.querySelector('.rating-reset');
        if (ratingResetBtn) {
            ratingResetBtn.addEventListener('click', async (e) => {
                const asin = e.target.dataset.bookId;
                console.log(`🔄 評価リセット: ASIN: ${asin}`);
                await this.saveRating(asin, 0);

                // Update star display in modal
                const starRating = modalBody.querySelector('.star-rating');
                starRating.dataset.currentRating = 0;
                const stars = starRating.querySelectorAll('.star');
                stars.forEach(star => {
                    star.classList.remove('active');
                });

                // Update display in main bookshelf
                this.updateDisplay();
                this.updateStats();
            });
        }

        const deleteBtn = modalBody.querySelector('.delete-btn');
        if (deleteBtn) {
            deleteBtn.addEventListener('click', (e) => {
                this.deleteBook(e.target.dataset.bookId);
            });
        }
        
        // Add book edit functionality
        const saveChangesBtn = modalBody.querySelector('.save-book-changes');
        if (saveChangesBtn) {
            saveChangesBtn.addEventListener('click', (e) => {
                this.saveBookChanges(e.target.dataset.bookId);
            });
        }
        
        
        // Add star rating functionality
        const starRating = modalBody.querySelector('.star-rating');
        if (starRating) {
            // Initialize star display based on current rating
            const currentRating = parseInt(starRating.dataset.currentRating) || 0;
            const stars = starRating.querySelectorAll('.star');
            stars.forEach((star, index) => {
                if (index + 1 <= currentRating) {
                    star.classList.add('active');
                    star.style.color = '#ffa500';
                } else {
                    star.classList.remove('active');
                    star.style.color = '#ddd';
                }
            });
            
            // Add hover effects for better UX
            starRating.addEventListener('mouseover', (e) => {
                if (e.target.classList.contains('star')) {
                    const hoverRating = parseInt(e.target.dataset.rating);
                    const stars = starRating.querySelectorAll('.star');
                    stars.forEach((star, index) => {
                        if (index + 1 <= hoverRating) {
                            star.style.color = '#ffa500';
                        } else {
                            star.style.color = '#ddd';
                        }
                    });
                }
            });
            
            starRating.addEventListener('mouseleave', () => {
                const currentRating = parseInt(starRating.dataset.currentRating) || 0;
                const stars = starRating.querySelectorAll('.star');
                stars.forEach((star, index) => {
                    if (index + 1 <= currentRating) {
                        star.style.color = '#ffa500';
                    } else {
                        star.style.color = '#ddd';
                    }
                });
            });
            
            starRating.addEventListener('click', async (e) => {
                if (e.target.classList.contains('star')) {
                    const rating = parseInt(e.target.dataset.rating);
                    const asin = starRating.dataset.bookId;
                    console.log(`⭐ 星評価: ${rating}星, ASIN: ${asin}`);
                    await this.saveRating(asin, rating);
                    
                    // Update current rating data
                    starRating.dataset.currentRating = rating;
                    
                    // Update star display in modal
                    const stars = starRating.querySelectorAll('.star');
                    stars.forEach((star, index) => {
                        star.classList.toggle('active', (index + 1) <= rating);
                    });
                    
                    // Update display in main bookshelf
                    this.updateDisplay();
                    this.updateStats();
                }
            });
        }
        
        // Load highlights
        this.loadBookHighlights(book);
        
        modal.classList.add('show');
    }

    /**
     * シリーズ詳細モーダルを表示する。
     *
     * 巻の並びは TOP ページの表示モード（表紙／リスト）で開き、モーダル内のボタンで切り替えられる。
     * モーダル内で切り替えても TOP ページのモードは変えない。
     *
     * @param {string} seriesId - シリーズID
     */
    showSeriesDetail(seriesId) {
        const series = this.seriesManager.getSeriesById(seriesId);
        if (!series) {
            console.error('シリーズが見つかりません:', seriesId);
            return;
        }

        // シリーズモーダルオーバーレイを作成（既存があれば削除）
        let overlay = document.querySelector('.series-modal-overlay');
        if (overlay) {
            overlay.remove();
        }

        overlay = document.createElement('div');
        overlay.className = 'series-modal-overlay';

        // 本棚選択オプションを生成
        const bookshelfOptions = this.userData.bookshelves ?
            this.userData.bookshelves.map(bs =>
                html`<option value="${bs.id}">${bs.emoji || '📚'} ${bs.name}</option>`
            ) : '';

        setHtml(overlay, html`
            <div class="series-modal">
                <div class="series-modal-header">
                    <div>
                        <h2 class="series-modal-title">${series.seriesName}</h2>
                        <div class="series-modal-author">${series.authors}</div>
                    </div>
                    <button class="series-modal-close">&times;</button>
                </div>
                <div class="series-modal-actions">
                    <div class="series-view-toggle">
                        <button class="btn" data-view="covers">表紙表示</button>
                        <button class="btn" data-view="list">リスト表示</button>
                    </div>
                    <div>
                        <button class="btn series-edit-button">✏️ シリーズを編集（巻の追加・除外）</button>
                    </div>
                    <div class="series-bookshelf-add">
                        <select id="series-bookshelf-select" class="form-select">
                            <option value="">本棚を選択...</option>
                            ${bookshelfOptions}
                        </select>
                        <button id="add-series-to-bookshelf" class="btn btn-primary" data-series-id="${series.seriesId}">
                            全${series.volumes.length}巻を追加
                        </button>
                        <button id="remove-series-from-bookshelf" class="btn btn-danger" data-series-id="${series.seriesId}">
                            全巻を削除
                        </button>
                    </div>
                </div>
                <div class="series-modal-body">
                    <div class="series-volumes-list"></div>
                </div>
            </div>
        `);

        document.body.appendChild(overlay);

        // アニメーション用に少し遅らせてactiveクラスを追加
        requestAnimationFrame(() => {
            overlay.classList.add('active');
        });

        // 閉じるボタンのイベント
        overlay.querySelector('.series-modal-close').addEventListener('click', () => {
            this.closeSeriesModal();
        });

        // オーバーレイクリックで閉じる
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) {
                this.closeSeriesModal();
            }
        });

        overlay.querySelectorAll('.series-view-toggle .btn').forEach(button => {
            button.addEventListener('click', () => {
                this.renderSeriesVolumes(overlay, series, button.dataset.view);
            });
        });

        // シリーズ全巻を本棚に追加
        const addSeriesBtn = overlay.querySelector('#add-series-to-bookshelf');
        if (addSeriesBtn) {
            addSeriesBtn.addEventListener('click', () => {
                const seriesId = addSeriesBtn.dataset.seriesId;
                this.addSeriesToBookshelf(seriesId);
            });
        }

        // 編集画面で巻を足したり外したりすると、このシリーズ詳細の内容は古くなるため、閉じてから開く
        overlay.querySelector('.series-edit-button').addEventListener('click', () => {
            this.closeSeriesModal();
            this.seriesEditor.open(series.seriesId);
        });

        // シリーズ全巻を本棚から削除
        const removeSeriesBtn = overlay.querySelector('#remove-series-from-bookshelf');
        if (removeSeriesBtn) {
            removeSeriesBtn.addEventListener('click', () => {
                const seriesId = removeSeriesBtn.dataset.seriesId;
                this.removeSeriesFromBookshelf(seriesId);
            });
        }

        // ESCキーで閉じる
        const escHandler = (e) => {
            if (e.key === 'Escape') {
                this.closeSeriesModal();
                document.removeEventListener('keydown', escHandler);
            }
        };
        document.addEventListener('keydown', escHandler);

        // 巻のカード生成は例外を投げうるので、閉じる操作（×・オーバーレイ・ESC）を先に有効にしてから描く
        this.renderSeriesVolumes(overlay, series, this.currentView);
    }

    /**
     * シリーズ詳細モーダルの巻の並びを、指定した表示モードで描き直す。
     *
     * 巻は TOP ページと同じカードで描く。「詳細」を押すとシリーズ詳細を閉じてから本の詳細を開く
     * （両方のモーダルが重なると、本の詳細で変えた評価やメモが裏のカードに反映されないため）。
     *
     * @param {HTMLElement} overlay - showSeriesDetail が作ったモーダルのオーバーレイ
     * @param {SeriesInfo} series - 表示するシリーズ。全巻（series.volumes）をその並び順のまま描く
     * @param {string} view - 'covers' なら表紙表示、'list' ならリスト表示
     */
    renderSeriesVolumes(overlay, series, view) {
        overlay.querySelectorAll('.series-view-toggle .btn').forEach(button => {
            button.classList.toggle('active', button.dataset.view === view);
        });

        const volumesList = overlay.querySelector('.series-volumes-list');
        volumesList.className = `series-volumes-list bookshelf view-${view} size-${this.getCoverSize()}`;
        volumesList.replaceChildren(...series.volumes.map(({ book }) =>
            this.createBookCardElement(book, view, () => {
                this.closeSeriesModal();
                this.showBookDetail(book);
            })
        ));

        // 遅延読み込みの監視は TOP ページの本棚にしか付いていないので、ここで表紙の読み込みを始める
        window.lazyLoader.observe();
    }

    /**
     * シリーズモーダルを閉じる
     */
    closeSeriesModal() {
        const overlay = document.querySelector('.series-modal-overlay');
        if (overlay) {
            overlay.classList.remove('active');
            setTimeout(() => {
                overlay.remove();
            }, 300);
        }
    }

    closeModal() {
        const modal = document.getElementById('book-modal');
        modal.classList.remove('show');
        
        // Clear modal body to prevent event listener conflicts
        const modalBody = document.getElementById('modal-body');
        modalBody.replaceChildren();
    }




    async saveNote(asin, memo) {
        await this.session.setMemo(asin, memo);
    }


    async loadBookHighlights(book) {
        const highlightsContainer = document.getElementById(`highlights-${book.bookId}`);
        const loadingElement = highlightsContainer.querySelector('.highlights-loading');
        
        try {
            // Use HighlightsManager for ASIN-based loading
            if (window.highlightsManager) {
                const highlights = await window.highlightsManager.loadHighlightsForBook(book);
                
                loadingElement.style.display = 'none';
                
                if (highlights.length > 0) {
                    // Use the HighlightsManager's render method
                    const highlightsListContainer = document.createElement('div');
                    window.highlightsManager.renderHighlights(highlights, highlightsListContainer);
                    
                    // Replace loading with rendered highlights
                    setHtml(highlightsContainer, html`<h3>🎯 ハイライト</h3>`);
                    highlightsContainer.appendChild(highlightsListContainer);
                } else {
                    // No highlights found
                    setHtml(highlightsContainer, html`<h3>🎯 ハイライト</h3><p class="no-highlights">この本のハイライトはありません</p>`);
                }
            } else {
                // Fallback if HighlightsManager not available
                loadingElement.textContent = 'ハイライトマネージャーが利用できません';
            }
        } catch (error) {
            console.error('ハイライト読み込みエラー:', error);
            loadingElement.textContent = 'ハイライトの読み込みに失敗しました';
        }
    }


    updateStats() {
        const totalBooks = this.books.length;
        
        document.getElementById('total-books').textContent = totalBooks.toLocaleString();
    }



    setupPagination() {
        const pagination = document.getElementById('pagination');
        const totalPages = Math.ceil(this.filteredBooks.length / this.booksPerPage);
        
        // Hide pagination if showing all books or only one page
        if (totalPages <= 1 || this.booksPerPage >= this.filteredBooks.length) {
            pagination.replaceChildren();
            return;
        }
        
        const pageNumbers = [];
        for (let page = Math.max(1, this.currentPage - 2); page <= Math.min(totalPages, this.currentPage + 2); page++) {
            pageNumbers.push(page);
        }

        setHtml(pagination, html`
            <button class="previous-page" data-page="${this.currentPage - 1}">前へ</button>
            ${pageNumbers.map(page => html`
                <button class="${page === this.currentPage ? 'current-page' : ''}" data-page="${page}">${page}</button>
            `)}
            <button class="next-page" data-page="${this.currentPage + 1}">次へ</button>
        `);
        pagination.querySelector('.previous-page').disabled = this.currentPage === 1;
        pagination.querySelector('.next-page').disabled = this.currentPage === totalPages;
        pagination.querySelectorAll('button').forEach(button => {
            button.addEventListener('click', () => this.goToPage(Number(button.dataset.page)));
        });
    }

    goToPage(page) {
        this.currentPage = page;
        this.updateDisplay();
        
        // 本棚エリアまでスクロール
        const bookshelf = document.getElementById('bookshelf');
        if (bookshelf) {
            bookshelf.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    }

    updateBookshelfSelector() {
        const selector = document.getElementById('bookshelf-selector');
        if (!selector) return;
        
        setHtml(selector, html`<option value="all">📚 全ての本</option>`);
        
        if (this.userData.bookshelves) {
            this.userData.bookshelves.forEach(bookshelf => {
                const option = document.createElement('option');
                option.value = bookshelf.id;
                option.textContent = `${bookshelf.emoji || '📚'} ${bookshelf.name}`;
                selector.appendChild(option);
            });
        }
    }

    switchBookshelf(bookshelfId) {
        this.currentBookshelf = bookshelfId;
        this.updateStaticPageButton(bookshelfId);
        this.applyFilters();
    }

    showBookshelfManager() {
        const modal = document.getElementById('bookshelf-modal');
        modal.classList.add('show');
        this.renderBookshelfList();
    }

    closeBookshelfModal() {
        const modal = document.getElementById('bookshelf-modal');
        modal.classList.remove('show');
    }

    renderBookshelfList() {
        const container = document.getElementById('bookshelves-list');
        const itemsHtml = this.userData.bookshelves.map(bookshelf => {
            const bookCount = bookshelf.books ? bookshelf.books.length : 0;
            const isPublic = bookshelf.isPublic || false;
            const publicBadge = isPublic ? html`<span class="public-badge">📤 公開中</span>` : '';



            return html`
                <div class="bookshelf-item" data-id="${bookshelf.id}" draggable="true">
                    <div class="bookshelf-drag-handle">⋮⋮</div>
                    <div class="bookshelf-info">
                        <h4>${bookshelf.emoji || '📚'} ${bookshelf.name} ${publicBadge}</h4>
                        <p>${bookshelf.description || ''}</p>
                        <span class="book-count">${bookCount}冊</span>

                    </div>
                    <div class="bookshelf-actions">
                        <button class="btn btn-secondary edit-bookshelf" data-id="${bookshelf.id}">編集</button>
                        ${isPublic ? html`<button class="btn btn-primary share-bookshelf" data-id="${bookshelf.id}">📄 静的ページ生成</button>` : ''}
                        <button class="btn btn-danger delete-bookshelf" data-id="${bookshelf.id}">削除</button>
                    </div>
                </div>
            `;
        });

        setHtml(container, html`${itemsHtml}`);

        // Remove existing event listeners to prevent duplicates
        const oldContainer = container.cloneNode(true);
        container.parentNode.replaceChild(oldContainer, container);
        
        // Add event listeners for edit/delete/share buttons
        oldContainer.addEventListener('click', (e) => {
            if (e.target.classList.contains('edit-bookshelf')) {
                this.editBookshelf(e.target.dataset.id);
            } else if (e.target.classList.contains('delete-bookshelf')) {
                this.deleteBookshelf(e.target.dataset.id);
            } else if (e.target.classList.contains('share-bookshelf')) {
                this.showStaticShareModal(e.target.dataset.id);
            }
        });

        // Add drag and drop functionality for bookshelf reordering
        this.setupBookshelfDragAndDrop(oldContainer);
    }

    addBookshelf() {
        this.showBookshelfForm();
    }

    showBookshelfForm(bookshelfToEdit = null) {
        const modal = document.getElementById('bookshelf-form-modal');
        const title = document.getElementById('bookshelf-form-title');
        const nameInput = document.getElementById('bookshelf-name');
        const emojiInput = document.getElementById('bookshelf-emoji');
        const descriptionInput = document.getElementById('bookshelf-description');
        const isPublicInput = document.getElementById('bookshelf-is-public');

        // Set form title and populate fields for editing
        if (bookshelfToEdit) {
            title.textContent = '📚 本棚を編集';
            nameInput.value = bookshelfToEdit.name;
            emojiInput.value = bookshelfToEdit.emoji || '📚';
            descriptionInput.value = bookshelfToEdit.description || '';
            isPublicInput.checked = bookshelfToEdit.isPublic || false;
        } else {
            title.textContent = '📚 新しい本棚';
            nameInput.value = '';
            emojiInput.value = '📚';
            descriptionInput.value = '';
            isPublicInput.checked = false;
        }
        
        // Store current editing bookshelf
        this.currentEditingBookshelf = bookshelfToEdit;
        
        modal.classList.add('show');
        nameInput.focus();
    }

    closeBookshelfForm() {
        const modal = document.getElementById('bookshelf-form-modal');
        modal.classList.remove('show');
        this.currentEditingBookshelf = null;
    }

    async saveBookshelfForm() {
        const nameInput = document.getElementById('bookshelf-name');
        const emojiInput = document.getElementById('bookshelf-emoji');
        const descriptionInput = document.getElementById('bookshelf-description');
        const isPublicInput = document.getElementById('bookshelf-is-public');

        const name = nameInput.value.trim();
        if (!name) {
            showMessage('本棚の名前を入力してください');
            nameInput.focus();
            return;
        }

        const details = {
            name: name,
            emoji: emojiInput.value.trim() || '📚',
            description: descriptionInput.value.trim(),
            isPublic: isPublicInput.checked
        };
        if (this.currentEditingBookshelf) {
            await this.session.updateBookshelf(
                this.currentEditingBookshelf.id, { ...details, lastUpdated: new Date().toISOString() }
            );
        } else {
            await this.session.addBookshelf({
                id: `bookshelf_${Date.now()}`,
                ...details,
                books: [],
                createdAt: new Date().toISOString()
            });
        }

        this.updateBookshelfSelector();
        this.renderBookshelfList();
        this.closeBookshelfForm();
    }

    editBookshelf(bookshelfId) {
        const bookshelf = this.userData.bookshelves.find(b => b.id === bookshelfId);
        if (!bookshelf) return;
        
        this.showBookshelfForm(bookshelf);
    }

    async deleteBookshelf(bookshelfId) {
        const bookshelf = this.userData.bookshelves.find(b => b.id === bookshelfId);
        if (!bookshelf) return;

        if (confirmAction(`📚 本棚「${bookshelf.name}」を削除しますか？\n\n⚠️ この操作は取り消せません。`)) {
            await this.session.removeBookshelf(bookshelfId);
            this.updateBookshelfSelector();
            this.renderBookshelfList();
            
            // If currently viewing this bookshelf, switch to "all"
            if (this.currentBookshelf === bookshelfId) {
                this.currentBookshelf = 'all';
                document.getElementById('bookshelf-selector').value = 'all';
                this.applyFilters();
            }
        }
    }

    async addBookToBookshelf(asin) {
        const bookshelfSelect = document.getElementById(`bookshelf-select-${asin}`);
        const bookshelfId = bookshelfSelect.value;
        
        if (!bookshelfId) {
            showMessage('📚 本棚を選択してください');
            return;
        }

        const bookshelf = this.userData.bookshelves.find(b => b.id === bookshelfId);
        if (!bookshelf) {
            showMessage('❌ 本棚が見つかりません');
            return;
        }

        if (bookshelf.books.includes(asin)) {
            showMessage(`📚 この本は既に「${bookshelf.name}」に追加済みです`);
            return;
        }

        await this.session.addBooksToBookshelf(bookshelfId, [asin]);
        this.renderBookshelfList(); // Update the bookshelf management UI if open

        showMessage(`✅ 「${bookshelf.name}」に追加しました！`);

        // Reset the dropdown
        bookshelfSelect.value = '';
    }

    /**
     * シリーズ全巻を本棚に追加
     * @param {string} seriesId - シリーズID
     */
    async addSeriesToBookshelf(seriesId) {
        const bookshelfSelect = document.getElementById('series-bookshelf-select');
        const bookshelfId = bookshelfSelect.value;

        if (!bookshelfId) {
            showMessage('📚 本棚を選択してください');
            return;
        }

        const series = this.seriesManager.getSeriesById(seriesId);
        if (!series) {
            showMessage('❌ シリーズが見つかりません');
            return;
        }

        const bookshelf = this.userData.bookshelves.find(b => b.id === bookshelfId);
        if (!bookshelf) {
            showMessage('❌ 本棚が見つかりません');
            return;
        }

        // シリーズの全巻を追加（既に追加済みのものはスキップ）
        const seriesBookIds = series.volumes.map(({ book }) => book.bookId);
        const addedCount = seriesBookIds.filter(bookId => !bookshelf.books.includes(bookId)).length;
        const skippedCount = seriesBookIds.length - addedCount;
        await this.session.addBooksToBookshelf(bookshelfId, seriesBookIds);
        this.renderBookshelfList();

        if (addedCount > 0) {
            let message = `✅ 「${bookshelf.name}」に${addedCount}巻を追加しました！`;
            if (skippedCount > 0) {
                message += `\n（${skippedCount}巻は既に追加済み）`;
            }
            showMessage(message);
        } else {
            showMessage(`📚 全${series.volumes.length}巻は既に「${bookshelf.name}」に追加済みです`);
        }

        // ドロップダウンをリセット
        bookshelfSelect.value = '';
    }

    /**
     * シリーズ全巻を本棚から削除
     * @param {string} seriesId - シリーズID
     */
    async removeSeriesFromBookshelf(seriesId) {
        const bookshelfSelect = document.getElementById('series-bookshelf-select');
        const bookshelfId = bookshelfSelect.value;

        if (!bookshelfId) {
            showMessage('📚 本棚を選択してください');
            return;
        }

        const series = this.seriesManager.getSeriesById(seriesId);
        if (!series) {
            showMessage('❌ シリーズが見つかりません');
            return;
        }

        const bookshelf = this.userData.bookshelves.find(b => b.id === bookshelfId);
        if (!bookshelf) {
            showMessage('❌ 本棚が見つかりません');
            return;
        }

        if (!bookshelf.books || bookshelf.books.length === 0) {
            showMessage(`📚 「${bookshelf.name}」には本がありません`);
            return;
        }

        // 確認ダイアログ
        if (!confirmAction(`「${bookshelf.name}」から「${series.seriesName}」の全巻を削除しますか？`)) {
            return;
        }

        // シリーズの全巻を削除
        const seriesBookIds = series.volumes.map(({ book }) => book.bookId);
        const removedCount = seriesBookIds.filter(bookId => bookshelf.books.includes(bookId)).length;
        await this.session.removeBooksFromBookshelf(bookshelfId, seriesBookIds);
        this.renderBookshelfList();
        this.updateDisplay();

        if (removedCount > 0) {
            showMessage(`✅ 「${bookshelf.name}」から${removedCount}巻を削除しました`);
        } else {
            showMessage(`📚 「${bookshelf.name}」にこのシリーズの本はありませんでした`);
        }

        // ドロップダウンをリセット
        bookshelfSelect.value = '';
    }

    async removeFromBookshelf(asin, bookshelfId) {
        const bookshelf = this.userData.bookshelves.find(b => b.id === bookshelfId);
        if (!bookshelf || !bookshelf.books) {
            showMessage('❌ 本棚が見つかりません');
            return;
        }
        
        const book = this.books.find(b => b.bookId === asin);
        const bookTitle = book ? book.title : 'この本';
        
        if (!bookshelf.books.includes(asin)) {
            showMessage(`📚 この本は「${bookshelf.name}」にありません`);
            return;
        }
        
        if (confirmAction(`📚 「${bookTitle}」を「${bookshelf.name}」から除外しますか？\n\n⚠️ 本自体は削除されず、この本棚からのみ削除されます。`)) {
            await this.session.removeBooksFromBookshelf(bookshelfId, [asin]);
            this.renderBookshelfList(); // Update the bookshelf management UI if open
            
            // If currently viewing this bookshelf, update the display
            if (this.currentBookshelf === bookshelfId) {
                this.applyFilters();
                this.updateDisplay();
            }
            
            showMessage(`✅ 「${bookTitle}」を「${bookshelf.name}」から除外しました`);
            
            // Close modal to show the updated bookshelf
            this.closeModal();
        }
    }

    /**
     * 確認を取ってから、本を蔵書から消す。メモ・星評価・本棚・並び順・シリーズ設定からも消える
     */
    async deleteBook(asin) {
        const book = this.books.find(b => b.bookId === asin);
        if (!book) {
            showMessage('❌ 指定された書籍が見つかりません');
            return;
        }

        const confirmMessage = `🗑️ 書籍「${book.title}」を完全削除しますか？

⚠️ この操作は取り消せません。
📝 お気に入り、メモ、本棚からも削除されます。`;

        if (!confirmAction(confirmMessage)) {
            return;
        }

        try {
            await this.session.deleteBook(asin);

            // 表示を更新
            this.applyFilters();
            this.updateStats();
            this.renderBookshelfOverview();
            
            // モーダルを閉じる
            this.closeModal();
            
            showMessage(`✅ 「${book.title}」を削除しました`);
        } catch (error) {
            console.error('削除エラー:', error);
            showMessage(`❌ 削除に失敗しました: ${error.message}`);
        }
    }


    showBookSelectionForImport(books, source) {
        this.pendingImportBooks = books;
        this.importSource = source;

        // インポートオプションを非表示にして選択UIを表示
        document.querySelector('.import-options').style.display = 'none';
        const selectionDiv = document.getElementById('book-selection');
        selectionDiv.style.display = 'block';

        // 既存の本を取得（重複チェック用）
        const existingBookIds = new Set(this.bookManager.getAllBooks().map(book => book.bookId));

        // 本のリストを生成（フィルター機能付き）
        this.renderBookList(books, existingBookIds);

        this.updateSelectedCount();
    }

    renderBookList(books, existingBookIds) {
        const bookList = document.getElementById('book-list');
        bookList.replaceChildren();

        // フィルター設定を取得
        const hideExisting = document.getElementById('hide-existing-books').checked;

        const isExistingBook = book => existingBookIds.has(this.bookManager.tryGetImportedBookId(book));

        let visibleCount = 0;
        books.forEach((book, index) => {
            const isExisting = isExistingBook(book);

            // フィルター適用: インポート済みを非表示にする場合はスキップ
            if (hideExisting && isExisting) {
                return;
            }

            visibleCount++;
            const bookItem = document.createElement('div');
            bookItem.className = `book-selection-item ${isExisting ? 'existing-book' : ''}`;
            bookItem.dataset.bookIndex = index;
            setHtml(bookItem, html`
                <input type="checkbox" id="book-${index}" value="${index}">
                <div class="book-selection-info">
                    <div class="book-selection-title">${book.title} ${isExisting ? '(既にインポート済み)' : ''}</div>
                    <div class="book-selection-author">${book.authors}</div>
                    <div class="book-selection-meta">${new Date(book.acquiredTime).toLocaleDateString('ja-JP')}</div>
                </div>
            `);
            bookItem.querySelector('input[type="checkbox"]').disabled = isExisting;
            bookList.appendChild(bookItem);
        });

        // インポート済みの冊数は非表示にした本も含めて数える。フィルターを切り替えても新規・インポート済みの冊数を変えないため
        const existingBookCount = books.filter(isExistingBook).length;
        this.updateBookListStats(books.length, visibleCount, existingBookCount);
    }

    updateBookListStats(totalBookCount, visibleBookCount, existingBookCount) {
        // 統計情報を表示する要素を追加/更新
        let statsElement = document.getElementById('book-list-stats');
        if (!statsElement) {
            statsElement = document.createElement('div');
            statsElement.id = 'book-list-stats';
            statsElement.style.cssText = 'margin-bottom: 1rem; padding: 0.5rem; background: #f8f9fa; border-radius: 4px; font-size: 0.9rem; color: #6c757d;';
            document.getElementById('book-list').parentNode.insertBefore(statsElement, document.getElementById('book-list'));
        }

        const newBookCount = totalBookCount - existingBookCount;
        setHtml(statsElement, html`
            📊 総数: ${totalBookCount}冊 | 新規: ${newBookCount}冊 | インポート済み: ${existingBookCount}冊 | 表示中: ${visibleBookCount}冊
        `);
    }
    
    /**
     * 取り込む本を選ぶ画面のボタンとチェックボックスに、操作したときの処理を登録する。
     *
     * 前提: 起動時に setupEventListeners() から 1 回だけ呼ぶこと。addEventListener は
     * 呼ぶたびに処理を足すため、画面を開くたびに呼ぶと 1 回の操作で処理が何度も走る。
     * 登録した処理は選択画面が表示されている間にだけ操作され、登録した時点の状態を持たずに
     * 操作されたときの this.pendingImportBooks や画面の状態を読むので、起動時に登録してよい。
     */
    setupBookSelectionListeners() {
        // フィルター変更時にリストを再描画
        document.getElementById('hide-existing-books').addEventListener('change', () => {
            const existingBookIds = new Set(this.bookManager.getAllBooks().map(book => book.bookId));
            this.renderBookList(this.pendingImportBooks, existingBookIds);
            this.updateSelectedCount();
        });

        // 全て選択
        document.getElementById('select-all-books').addEventListener('click', () => {
            const checkboxes = document.querySelectorAll('#book-list input[type="checkbox"]:not([disabled])');
            checkboxes.forEach(cb => cb.checked = true);
            this.updateSelectedCount();
        });

        // 全て解除
        document.getElementById('deselect-all-books').addEventListener('click', () => {
            const checkboxes = document.querySelectorAll('#book-list input[type="checkbox"]');
            checkboxes.forEach(cb => cb.checked = false);
            this.updateSelectedCount();
        });

        // チェックボックス変更時
        document.getElementById('book-list').addEventListener('change', () => {
            this.updateSelectedCount();
        });

        // 選択した本をインポート
        document.getElementById('import-selected-books').addEventListener('click', () => {
            this.importSelectedBooks();
        });

        // キャンセル
        document.getElementById('cancel-import').addEventListener('click', () => {
            this.cancelImport();
        });
    }
    
    updateSelectedCount() {
        const checkboxes = document.querySelectorAll('#book-list input[type="checkbox"]:checked');
        const count = checkboxes.length;
        document.getElementById('selected-count').textContent = count;
        
        const importButton = document.getElementById('import-selected-books');
        importButton.disabled = count === 0;
    }
    
    async importSelectedBooks() {
        const checkboxes = document.querySelectorAll('#book-list input[type="checkbox"]:checked');
        const selectedIndices = Array.from(checkboxes).map(cb => parseInt(cb.value));
        const selectedBooks = selectedIndices.map(index => this.pendingImportBooks[index]);
        
        if (selectedBooks.length === 0) {
            showMessage('📚 インポートする本を選択してください');
            return;
        }
        
        try {
            const results = await this.bookManager.importSelectedBooks(selectedBooks);
            this.showImportResults(results);
            
            // 表示を更新
            this.applyFilters();
            this.updateStats();
            
            // 選択UIを非表示
            document.getElementById('book-selection').style.display = 'none';
            
        } catch (error) {
            console.error('選択インポートエラー:', error);
            showMessage(`❌ インポートに失敗しました: ${error.message}`);
        }
    }
    
    cancelImport() {
        this.showImportFileOptions();
    }

    /**
     * 取り込み画面を、本を選ぶ画面を隠してファイルを選ぶ欄を出した状態にする。
     * 読み込んだファイルの本の一覧（this.pendingImportBooks）と読み込み元（this.importSource）も捨てる。
     * ファイルを選ぶ欄で選んだファイルと、取り込み結果の表示はそのまま残す。
     */
    showImportFileOptions() {
        document.getElementById('book-selection').style.display = 'none';
        document.querySelector('.import-options').style.display = 'block';

        this.pendingImportBooks = null;
        this.importSource = null;
    }

    async saveBookChanges(asin) {
        const titleInput = document.querySelector(`.edit-title[data-book-id="${asin}"]`);
        const authorsInput = document.querySelector(`.edit-authors[data-book-id="${asin}"]`);
        const acquiredTimeInput = document.querySelector(`.edit-acquired-time[data-book-id="${asin}"]`);
        const originalAsinInput = document.querySelector(`.edit-original-asin[data-book-id="${asin}"]`);
        const updatedAsinInput = document.querySelector(`.edit-updated-asin[data-book-id="${asin}"]`);

        const newTitle = titleInput.value.trim();
        const newAuthors = authorsInput.value.trim();
        const newAcquiredTime = acquiredTimeInput.value;
        const newOriginalAsin = originalAsinInput.value.trim();
        const newUpdatedAsin = updatedAsinInput.value.trim();

        if (!newTitle) {
            showMessage('📖 タイトルは必須です');
            return;
        }

        // オリジナル商品コードの妥当性チェック
        if (!newOriginalAsin || !this.bookManager.isValidASIN(newOriginalAsin)) {
            showMessage('🔖 オリジナル商品コードは10桁の英数字で入力してください（例: B07ABC1234 または 4798121967）');
            return;
        }

        // 変更後商品コードの妥当性チェック
        if (newUpdatedAsin && !this.bookManager.isValidASIN(newUpdatedAsin)) {
            showMessage('🔗 変更後商品コードは10桁の英数字で入力してください（例: B07ABC1234 または 4798121967）');
            return;
        }

        // オリジナル商品コードが変更された場合の重複チェック
        if (newOriginalAsin !== asin) {
            const existingBook = this.books.find(book => book.bookId === newOriginalAsin);
            if (existingBook) {
                showMessage('🔖 この商品コードは既に使用されています');
                return;
            }
        }

        try {
            const updateData = {
                title: newTitle,
                authors: newAuthors || '著者未設定'
            };

            // オリジナルbookIdが変更された場合
            if (newOriginalAsin !== asin) {
                updateData.bookId = newOriginalAsin;
            }

            // 購入日が変更されている場合は更新
            if (newAcquiredTime) {
                updateData.acquiredTime = new Date(newAcquiredTime).getTime();
            }

            // 変更後bookIdの処理
            if (newUpdatedAsin) {
                updateData.updatedBookId = newUpdatedAsin;
                // 新しいbookIdで画像URLも更新
                updateData.productImage = `https://images-na.ssl-images-amazon.com/images/P/${newUpdatedAsin}.01.L.jpg`;
            } else {
                // 変更後bookIdが削除された場合、プロパティを削除
                updateData.updatedBookId = undefined;
                // 元のASIN（変更された可能性がある）で画像URLを復元
                updateData.productImage = `https://images-na.ssl-images-amazon.com/images/P/${newOriginalAsin}.01.L.jpg`;
            }

            await this.session.updateBook(asin, updateData);

            // 表示を更新
            this.applyFilters();
            this.updateStats();

            showMessage('✅ 本の情報を更新しました');

            // 編集モードから表示モードに戻る
            if (newOriginalAsin !== asin) {
                // ASINが変更された場合はモーダルを閉じる
                this.closeModal();
            } else {
                // 表示モードで再表示
                const book = this.books.find(b => b.bookId === newOriginalAsin);
                if (book) {
                    this.showBookDetail(book, false);
                }
            }

        } catch (error) {
            console.error('本の更新エラー:', error);
            showMessage(`❌ 更新に失敗しました: ${error.message}`);
        }
    }

    updateMemoPreview(textarea) {
        const preview = textarea.parentElement.querySelector('.note-preview');
        const previewContent = preview.querySelector('.note-preview-content');
        
        const text = textarea.value.trim();
        if (text) {
            setHtml(previewContent, renderMemo(text));
            preview.style.display = 'block';
        } else {
            preview.style.display = 'none';
        }
    }

    formatMemoForDisplay(memo, maxLength) {
        if (!memo) return '';
        
        // 改行を保持しつつ、長さ制限を適用
        const lines = memo.split('\n');
        let formattedText = '';
        let currentLength = 0;
        
        for (const line of lines) {
            if (currentLength + line.length > maxLength) {
                const remainingLength = maxLength - currentLength;
                if (remainingLength > 10) {
                    formattedText += line.substring(0, remainingLength) + '...';
                } else {
                    formattedText += '...';
                }
                break;
            }
            
            formattedText += line + '\n';
            currentLength += line.length + 1; // +1 for newline
        }
        
        return renderMemo(formattedText.trim());
    }

    /**
     * Kindleインポートモーダルを、ファイルを選ぶ欄から始まる状態で表示する。
     * 前回は取り込みを終えた後や本を選ぶ途中で閉じられていることがあるため、開くたびにファイルを選ぶ欄へ戻す。
     */
    showImportModal() {
        this.showImportFileOptions();
        const modal = document.getElementById('import-modal');
        modal.classList.add('show');
    }

    /**
     * Kindleインポートモーダルを閉じる
     */
    closeImportModal() {
        const modal = document.getElementById('import-modal');
        modal.classList.remove('show');
        // 結果表示をリセット
        const resultsDiv = document.getElementById('import-results');
        resultsDiv.style.display = 'none';
        resultsDiv.replaceChildren();
    }

    /**
     * ファイルからKindleデータをインポート
     */
    async importFromFile() {
        const fileInput = document.getElementById('kindle-file-input');
        if (!fileInput.files || fileInput.files.length === 0) {
            showMessage('📁 ファイルを選択してください');
            return;
        }

        try {
            // ファイルを読み込んで本の一覧を表示
            const file = fileInput.files[0];
            const text = await file.text();
            const books = JSON.parse(text);
            
            this.showBookSelectionForImport(books, 'file');
            
        } catch (error) {
            console.error('ファイル読み込みエラー:', error);
            showMessage(`❌ ファイルの読み込みに失敗しました: ${error.message}`);
        }
    }

    /**
     * data/kindle.jsonからインポート
     */
    // This method is no longer needed - removed data/kindle.json import option

    /**
     * インポート結果を表示
     */
    showImportResults(results) {
        const resultsDiv = document.getElementById('import-results');
        setHtml(resultsDiv, html`
            <div class="import-summary">
                <h3>📊 インポート結果</h3>
                <div class="import-stats">
                    <div class="stat-item">
                        <span class="stat-value">${results.total}</span>
                        <span class="stat-label">総書籍数</span>
                    </div>
                    <div class="stat-item">
                        <span class="stat-value success">${results.added}</span>
                        <span class="stat-label">新規追加</span>
                    </div>
                    <div class="stat-item">
                        <span class="stat-value warning">${results.updated}</span>
                        <span class="stat-label">更新</span>
                    </div>
                    <div class="stat-item">
                        <span class="stat-value">${results.skipped}</span>
                        <span class="stat-label">スキップ</span>
                    </div>
                </div>
                <p class="import-note">
                    ✅ インポートが完了しました。新規追加: ${results.added}冊、更新: ${results.updated}冊
                </p>
            </div>
        `);
        resultsDiv.style.display = 'block';
    }

    /**
     * 手動追加モーダルを表示
     */
    showAddBookModal() {
        const modal = document.getElementById('add-book-modal');
        modal.classList.add('show');
    }

    /**
     * 手動追加モーダルを閉じる
     */
    closeAddBookModal() {
        const modal = document.getElementById('add-book-modal');
        modal.classList.remove('show');
        
        // フォームをリセット（存在する要素のみ）
        const amazonUrlInput = document.getElementById('amazon-url-input');
        if (amazonUrlInput) amazonUrlInput.value = '';
        
        const manualAsin = document.getElementById('manual-asin');
        if (manualAsin) manualAsin.value = '';

        const manualTitle = document.getElementById('manual-title');
        if (manualTitle) manualTitle.value = '';

        const manualAuthors = document.getElementById('manual-authors');
        if (manualAuthors) manualAuthors.value = '';

        // ASINステータスをリセット
        const asinStatus = document.getElementById('asin-status');
        if (asinStatus) asinStatus.style.display = 'none';

        // 結果表示をリセット
        const resultsDiv = document.getElementById('add-book-results');
        if (resultsDiv) {
            resultsDiv.style.display = 'none';
            resultsDiv.replaceChildren();
        }
    }

    /**
     * Amazonリンクから書籍を追加
     */


    async fetchBookMetadata(asin) {
        try {
            // 簡易的にASINから書籍情報を推測（完全ではない）
            
            // まず既存の蔵書データから同じASINがないかチェック
            const existingBook = this.books.find(book => book.bookId === asin);
            if (existingBook) {
                throw new Error('この本は既に蔵書に追加されています');
            }
            
            // Amazon画像URLから表紙画像の存在確認
            const imageUrl = `https://images-amazon.com/images/P/${asin}.01.L.jpg`;
            
            return {
                bookId: asin,
                title: '', // 自動取得できない
                authors: '', // 自動取得できない
                acquiredTime: Date.now(),
                readStatus: 'UNKNOWN',
                productImage: imageUrl,
                source: 'manual_add'
            };
            
        } catch (error) {
            console.error('メタデータ取得エラー:', error);
            throw error;
        }
    }
    
    fallbackToManualInput(asin) {
        // 自動取得に失敗した場合、手動入力フォームにASINを設定
        document.getElementById('manual-title').value = '';
        document.getElementById('manual-authors').value = '';
        document.getElementById('manual-asin').value = asin;
        document.getElementById('manual-asin').readOnly = true;
        
        showMessage(`⚠️ 書籍情報の自動取得に失敗しました。\nASIN: ${asin}\n\n手動でタイトルと著者を入力してください。`);
    }

    /**
     * ASINから書籍情報を自動取得してフォームに入力
     */
    async fetchBookInfoFromASIN() {
        const asinInput = document.getElementById('manual-asin');
        const titleInput = document.getElementById('manual-title');
        const authorsInput = document.getElementById('manual-authors');
        const statusDiv = document.getElementById('asin-status');
        const fetchBtn = document.getElementById('fetch-book-info');

        const asin = asinInput.value.trim();

        if (!asin) {
            this.showASINStatus('error', '商品コード（ASIN/ISBN-10）を入力してください');
            return;
        }

        if (!this.bookManager.isValidASIN(asin)) {
            this.showASINStatus('error', '有効なフォーマットではありません（例: B012345678 または 4798121967）');
            return;
        }

        // ローディング状態を表示
        this.showASINStatus('loading', '📥 書籍情報を取得中...');
        fetchBtn.disabled = true;
        fetchBtn.textContent = '取得中...';

        try {
            const bookData = await this.bookManager.fetchBookDataFromAmazon(asin);

            console.log('取得した書籍データ:', bookData);

            // フィールドに情報を設定
            titleInput.value = bookData.title;
            authorsInput.value = bookData.authors;

            // 取得結果に応じてメッセージを表示
            if (bookData.title && bookData.title !== 'タイトル未取得' && bookData.title !== '') {
                this.showASINStatus('success', `✅ 自動取得成功: ${bookData.title}`);
            } else {
                this.showASINStatus('error', '❌ 情報取得できませんでした。手動で入力してください。');
                // 自動取得失敗の場合、タイトルフィールドにフォーカス
                titleInput.focus();
            }

        } catch (error) {
            console.error('書籍情報取得エラー:', error);
            this.showASINStatus('error', '❌ 取得に失敗しました。手動で入力してください。');
        } finally {
            // ボタンを元に戻す
            fetchBtn.disabled = false;
            fetchBtn.textContent = '📥 自動取得';
        }
    }

    /**
     * ASIN取得ステータスを表示
     */
    showASINStatus(type, message) {
        const statusDiv = document.getElementById('asin-status');
        statusDiv.className = `asin-status ${type}`;
        statusDiv.textContent = message;
        statusDiv.style.display = 'block';

        // 成功またはエラーメッセージは5秒後に自動で隠す
        if (type === 'success' || type === 'error') {
            setTimeout(() => {
                statusDiv.style.display = 'none';
            }, 5000);
        }
    }

    /**
     * 手動入力で書籍を追加
     */
    async addBookManually() {
        const asin = document.getElementById('manual-asin').value.trim();
        const title = document.getElementById('manual-title').value.trim();
        const authors = document.getElementById('manual-authors').value.trim();

        if (!asin) {
            showMessage('📝 商品コード（ASIN/ISBN-10）を入力してください');
            return;
        }

        if (!title) {
            showMessage('📝 タイトルを入力してください');
            return;
        }

        try {
            const bookData = {
                bookId: asin,
                title: title,
                authors: authors || '著者未設定',
                readStatus: 'UNKNOWN',
                acquiredTime: Date.now()
            };

            const newBook = await this.bookManager.addBookManually(bookData);
            this.showAddBookSuccess(newBook);
            
            // 表示を更新
            this.applyFilters();
            this.updateStats();
            
        } catch (error) {
            console.error('追加エラー:', error);
            showMessage(`❌ 追加に失敗しました: ${error.message}`);
        }
    }

    /**
     * 書籍追加成功を表示
     */
    showAddBookSuccess(book) {
        const resultsDiv = document.getElementById('add-book-results');
        setHtml(resultsDiv, html`
            <div class="add-success">
                <h3>✅ 書籍を追加しました</h3>
                <div class="added-book-info">
                    <p><strong>タイトル:</strong> ${book.title}</p>
                    <p><strong>著者:</strong> ${book.authors}</p>
                    <p><strong>商品コード:</strong> ${book.bookId}</p>
                </div>
            </div>
        `);
        resultsDiv.style.display = 'block';
    }

    // ========================================
    // Google Play Books 関連メソッド
    // ========================================

    /**
     * ソース選択タブを切り替え
     */
    switchSourceTab(source) {
        // タブのアクティブ状態を切り替え
        document.querySelectorAll('.source-tab').forEach(tab => {
            tab.classList.toggle('active', tab.dataset.source === source);
        });

        // フォームの表示を切り替え
        document.getElementById('amazon-form').classList.toggle('hidden', source !== 'amazon');
        document.getElementById('google-form').classList.toggle('hidden', source !== 'google');

        // ステータス表示をクリア
        const asinStatus = document.getElementById('asin-status');
        if (asinStatus) asinStatus.style.display = 'none';
        const googleStatus = document.getElementById('google-status');
        if (googleStatus) googleStatus.style.display = 'none';
    }

    /**
     * Google Booksから書籍情報を取得（Amazonと同じ仕様）
     */
    async fetchGoogleBookInfo() {
        const volumeIdInput = document.getElementById('google-volume-id');
        const titleInput = document.getElementById('google-title');
        const authorsInput = document.getElementById('google-authors');

        const volumeId = volumeIdInput.value.trim();

        if (!volumeId) {
            this.showGoogleStatus('ボリュームIDを入力してください', 'error');
            return;
        }

        // ボリュームIDの形式を検証
        if (!this.bookManager.isValidGoogleVolumeId(volumeId)) {
            this.showGoogleStatus('無効な形式です。ボリュームIDのみを入力してください（例: -DFzEAAAQBAJ）', 'error');
            return;
        }

        this.showGoogleStatus('書籍情報を取得中...', 'loading');

        try {
            // 重複チェック
            const existingBook = this.books.find(book => book.bookId === volumeId);
            if (existingBook) {
                throw new Error('この本は既に蔵書に追加されています');
            }

            // 書籍情報を取得
            const bookData = await this.bookManager.fetchFromGoogleBooksById(volumeId);

            // フォームに入力
            titleInput.value = bookData.title;
            authorsInput.value = bookData.authors;

            // 取得したデータを一時保存
            this.pendingGoogleBook = bookData;

            this.showGoogleStatus('書籍情報を取得しました', 'success');

        } catch (error) {
            console.error('Google Books 取得エラー:', error);
            this.showGoogleStatus('自動取得に失敗しました。手動で入力してください。', 'error');
            this.pendingGoogleBook = null;
        }
    }

    /**
     * Google Booksから書籍を追加（Amazonと同じ仕様）
     */
    async addBookFromGoogle() {
        const volumeId = document.getElementById('google-volume-id').value.trim();
        const title = document.getElementById('google-title').value.trim();
        const authors = document.getElementById('google-authors').value.trim();

        if (!volumeId) {
            showMessage('ボリュームIDを入力してください');
            return;
        }

        // ボリュームIDの形式を検証
        if (!this.bookManager.isValidGoogleVolumeId(volumeId)) {
            showMessage('無効な形式です。ボリュームIDのみを入力してください（例: -DFzEAAAQBAJ）');
            return;
        }

        if (!title) {
            showMessage('タイトルを入力してください');
            return;
        }

        // 重複チェック
        const existingBook = this.books.find(book => book.bookId === volumeId);
        if (existingBook) {
            showMessage('この本は既に蔵書に追加されています');
            return;
        }

        try {
            const bookData = {
                bookId: volumeId,
                title: title,
                authors: authors || '著者未設定',
                productImage: this.pendingGoogleBook?.productImage || null,
                source: 'google_books',
                acquiredTime: Date.now(),
                readStatus: 'UNKNOWN',
                addedDate: Date.now()
            };

            await this.session.addBooks([bookData], null);

            // 成功表示
            this.showAddBookSuccess(bookData);

            // 表示を更新
            this.applyFilters();
            this.updateStats();

            // フォームをクリア
            document.getElementById('google-volume-id').value = '';
            document.getElementById('google-title').value = '';
            document.getElementById('google-authors').value = '';
            this.pendingGoogleBook = null;

            const googleStatus = document.getElementById('google-status');
            if (googleStatus) googleStatus.style.display = 'none';

        } catch (error) {
            console.error('追加エラー:', error);
            showMessage(`追加に失敗しました: ${error.message}`);
        }
    }

    /**
     * Google Booksステータス表示
     */
    showGoogleStatus(message, type) {
        const statusDiv = document.getElementById('google-status');
        if (statusDiv) {
            statusDiv.textContent = message;
            statusDiv.className = `google-status ${type}`;
            statusDiv.style.display = 'block';
        }
    }

    /**
     * 蔵書データをエクスポート
     */
    exportUnifiedData() {
        const exportData = createLibraryFileData(this.session, new Date());

        const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'library.json';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        
        showMessage('📦 library.json をエクスポートしました！');
    }

    /**
     * エクスポート可能な設定項目のホワイトリスト
     */
    static EXPORTABLE_SETTINGS = [
        'defaultView',
        'coverSize',
        'booksPerPage',
        'enableSeriesGrouping',
        'showImagesInOverview',
        'sortOrder',
        'sortDirection'
    ];

    /**
     * エクスポート用の設定オブジェクトを生成
     * @returns {Object} フィルタリングされた設定オブジェクト
     */
    buildExportableSettings() {
        if (!this.userData || !this.userData.settings) {
            console.error('設定データが存在しません');
            return {};
        }

        const exportSettings = {};
        BookLogApp.EXPORTABLE_SETTINGS.forEach(key => {
            if (this.userData.settings[key] !== undefined) {
                exportSettings[key] = this.userData.settings[key];
            }
        });

        return exportSettings;
    }

    /**
     * デフォルト設定をconfig.json形式でエクスポート
     */
    exportDefaultSettings() {
        console.log('⚙️ 設定エクスポート開始...');

        try {
            // 設定データの存在確認
            if (!this.userData || !this.userData.settings) {
                throw new Error('設定データが初期化されていません');
            }

            // エクスポート用設定を生成
            const exportSettings = this.buildExportableSettings();

            console.log('📋 エクスポート設定:', exportSettings);

            // JSON文字列に変換（UTF-8、2スペースインデント）
            const jsonString = JSON.stringify(exportSettings, null, 2);

            // Blobを作成してダウンロード
            const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'config.json';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);

            console.log('✅ 設定エクスポート完了');
            showMessage('⚙️ config.json をエクスポートしました！\nこのファイルをdata/config.jsonとして配置すると、デフォルト設定として適用されます。');
        } catch (error) {
            console.error('設定エクスポートエラー:', error);
            showMessage('設定のエクスポートに失敗しました: ' + error.message);
        }
    }

    /**
     * library.json のデータをローカルに適用
     * ローカルストレージを上書きしてサーバーデータを反映
     */
    async syncFromServer() {
        const confirmMessage = `🔄 サーバーデータを適用しますか？

この操作により以下が行われます：
• library.json の内容でローカルデータを上書き
• 現在のブラウザに保存されている変更は失われます

別の端末で編集・エクスポートしたデータを
このブラウザに反映する場合に使用してください。`;

        if (!confirmAction(confirmMessage)) {
            return;
        }

        try {
            const libraryFile = await fetchLibraryFileOrNull({ useCache: false });
            if (libraryFile === null) {
                throw new DataFileReadError('data/library.json がないか、中身が空です');
            }

            await applyLibraryFile(this.session, libraryFile, new Date());

            // UI を更新
            this.updateBookshelfSelector();
            this.applyFilters();
            this.updateStats();
            this.renderBookshelfOverview();

            console.log('✅ サーバーデータの適用が完了しました');
            showMessage('✅ サーバーデータを適用しました！\n\n' +
                  `📚 ${this.books.length}冊の書籍データを読み込みました。`);

        } catch (error) {
            console.error('❌ データ適用エラー:', error);
            showMessage('❌ サーバーデータの適用に失敗しました:\n' + error.message);
        }
    }

    /**
     * 蔵書を全てクリア
     */
    async clearLibrary() {
        const confirmMessage = `🗑️ 全データを完全にクリアしますか？

この操作により以下のデータが削除されます：
• 全ての書籍データ
• 全ての本棚設定
• 全ての評価・メモ
• 全ての並び順設定

この操作は元に戻せません。`;
        
        if (!confirmAction(confirmMessage)) {
            return;
        }
        
        try {
            this.showLoading();
            
            await clearAllLibraryData(this.session);
            this.filteredBooks = [];

            this.updateDisplay();
            this.updateStats();
            
            showMessage('✅ 全データを完全にクリアしました');
        } catch (error) {
            console.error('蔵書クリア中にエラーが発生しました:', error);
            showMessage('❌ 蔵書のクリアに失敗しました: ' + error.message);
        } finally {
            this.hideLoading();
        }
    }

    renderBookshelfOverview() {
        const overviewSection = document.getElementById('bookshelves-overview');
        const grid = document.getElementById('bookshelves-grid');
        
        if (!this.userData.bookshelves || this.userData.bookshelves.length === 0) {
            overviewSection.style.display = 'none';
            return;
        }

        overviewSection.style.display = 'block';
        
        const itemsHtml = this.userData.bookshelves.map(bookshelf => {
            const bookCount = bookshelf.books ? bookshelf.books.length : 0;
            
            // Apply custom book order for preview if it exists
            let previewBooks = [];
            if (bookshelf.books && bookshelf.books.length > 0) {
                let orderedBooks = [...bookshelf.books];
                
                // Apply custom order if exists
                if (this.userData.bookOrder && this.userData.bookOrder[bookshelf.id]) {
                    const customOrder = this.userData.bookOrder[bookshelf.id];
                    orderedBooks.sort((a, b) => {
                        const aIndex = customOrder.indexOf(a);
                        const bIndex = customOrder.indexOf(b);
                        
                        if (aIndex === -1 && bIndex === -1) return 0;
                        if (aIndex === -1) return 1;
                        if (bIndex === -1) return -1;
                        return aIndex - bIndex;
                    });
                }
                
                previewBooks = orderedBooks.slice(0, 8);
            }
            
            const textOnlyClass = this.showImagesInOverview ? '' : 'text-only';
            const isPublic = bookshelf.isPublic || false;
            const publicBadge = isPublic ? html`<span class="public-badge">📤 公開中</span>` : '';



            return html`
                <div class="bookshelf-preview ${textOnlyClass}" data-bookshelf-id="${bookshelf.id}">
                    <div class="bookshelf-preview-header">
                        <h3>${bookshelf.emoji || '📚'} ${bookshelf.name} ${publicBadge}</h3>
                        <div class="bookshelf-preview-actions">
                            <button class="btn btn-small btn-secondary select-bookshelf" data-bookshelf-id="${bookshelf.id}">📚 表示</button>
                            ${isPublic ? html`<button class="btn btn-small btn-primary open-static-page" data-bookshelf-id="${bookshelf.id}">🌐 静的ページ</button>` : ''}
                        </div>
                    </div>
                    <p>${bookshelf.description || ''}</p>

                    <p class="book-count">${bookCount}冊</p>
                    <div class="bookshelf-preview-books">
                        ${previewBooks.map(asin => {
                            const book = this.books.find(b => b.bookId === asin);
                            if (book && book.productImage) {
                                return html`<div class="bookshelf-preview-book"><img src="${this.bookManager.getProductImageUrl(book)}" alt="${book.title}"></div>`;
                            } else {
                                return html`<div class="bookshelf-preview-book bookshelf-preview-placeholder">📖</div>`;
                            }
                        })}
                    </div>
                </div>
            `;
        });

        setHtml(grid, html`${itemsHtml}`);
        
        // Add click handlers for bookshelf actions
        grid.addEventListener('click', (e) => {
            if (e.target.classList.contains('select-bookshelf')) {
                // 本棚選択ボタン
                const bookshelfId = e.target.dataset.bookshelfId;
                document.getElementById('bookshelf-selector').value = bookshelfId;
                this.switchBookshelf(bookshelfId);

                // 本が表示されているエリアにスムーズスクロール
                setTimeout(() => {
                    const bookshelf = document.getElementById('bookshelf');
                    if (bookshelf) {
                        bookshelf.scrollIntoView({
                            behavior: 'smooth',
                            block: 'start'
                        });
                    }
                }, 100);
            } else if (e.target.classList.contains('open-static-page')) {
                // 静的ページボタン
                const bookshelfId = e.target.dataset.bookshelfId;
                this.openStaticPageById(bookshelfId);
            } else {
                // 本棚プレビューエリアをクリックした場合は本棚選択
                const bookshelfPreview = e.target.closest('.bookshelf-preview');
                if (bookshelfPreview && !e.target.closest('.bookshelf-preview-actions')) {
                    const bookshelfId = bookshelfPreview.dataset.bookshelfId;
                    document.getElementById('bookshelf-selector').value = bookshelfId;
                    this.switchBookshelf(bookshelfId);

                    // 本が表示されているエリアにスムーズスクロール
                    setTimeout(() => {
                        const bookshelf = document.getElementById('bookshelf');
                        if (bookshelf) {
                            bookshelf.scrollIntoView({
                                behavior: 'smooth',
                                block: 'start'
                            });
                        }
                    }, 100);
                }
            }
        });
    }

    async toggleBookshelfDisplay() {
        await this.session.updateSettings({ showImagesInOverview: !this.showImagesInOverview });
        this.showImagesInOverview = this.userData.settings.showImagesInOverview;
        
        const button = document.getElementById('toggle-bookshelf-display');
        button.textContent = this.showImagesInOverview ? '🖼️ 画像表示切替' : '📝 テキストのみ';
        
        this.renderBookshelfOverview();
    }

    showError(message) {
        const bookshelf = document.getElementById('bookshelf');
        setHtml(bookshelf, html`<div class="error-message">❌ ${message}</div>`);
    }
    
    /**
     * 押して星評価を付けるための、5 つの星の HTML を返す。
     * @param {number} rating - 今の星評価（0〜5）。この数までの星を、付いている色にする
     * @returns {import('./ui/html.js').SafeHtml[]}
     */
    generateStarRating(rating) {
        return [1, 2, 3, 4, 5].map(star => {
            const isActive = star <= rating;
            return html`<span class="star ${isActive ? 'active' : ''}" data-rating="${star}" style="color: ${isActive ? '#ffa500' : '#ddd'};">⭐</span>`;
        });
    }
    
    /**
     * 一覧のカードに出す、星評価の HTML を返す。
     * @param {number|undefined} rating - 星評価（1〜5）。0 と undefined は未評価
     * @returns {import('./ui/html.js').SafeHtml} 未評価なら空の HTML
     */
    displayStarRating(rating) {
        if (!rating) return html``;
        return html`<div class="book-rating"><span class="stars">${'⭐'.repeat(rating)}</span></div>`;
    }
    
    async saveRating(asin, rating) {
        await this.session.setRating(asin, rating);
    }
    
    /**
     * ローディング表示
     */
    showLoading() {
        const loading = document.getElementById('loading');
        if (loading) {
            loading.style.display = 'block';
        }
    }

    hideLoading() {
        const loading = document.getElementById('loading');
        if (loading) {
            loading.style.display = 'none';
        }
    }

    setupBookshelfDragAndDrop(container) {
        let draggedBookshelf = null;

        container.addEventListener('dragstart', (e) => {
            if (e.target.classList.contains('bookshelf-item')) {
                draggedBookshelf = e.target;
                e.target.classList.add('dragging');
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', e.target.dataset.id);
            }
        });

        container.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            
            const target = e.target.closest('.bookshelf-item');
            if (target && target !== draggedBookshelf) {
                target.style.borderTop = '2px solid #3498db';
            }
        });

        container.addEventListener('dragleave', (e) => {
            const target = e.target.closest('.bookshelf-item');
            if (target) {
                target.style.borderTop = '';
            }
        });

        container.addEventListener('drop', (e) => {
            e.preventDefault();
            
            const target = e.target.closest('.bookshelf-item');
            if (target && target !== draggedBookshelf) {
                const draggedId = draggedBookshelf.dataset.id;
                const targetId = target.dataset.id;
                this.reorderBookshelves(draggedId, targetId);
            }

            // Clear all visual feedback
            container.querySelectorAll('.bookshelf-item').forEach(item => {
                item.style.borderTop = '';
            });
        });

        container.addEventListener('dragend', (e) => {
            if (e.target.classList.contains('bookshelf-item')) {
                e.target.classList.remove('dragging');
                draggedBookshelf = null;
            }
            
            // Clear all visual feedback
            container.querySelectorAll('.bookshelf-item').forEach(item => {
                item.style.borderTop = '';
            });
        });
    }

    async reorderBookshelves(draggedId, targetId) {
        await this.session.moveBookshelf(draggedId, targetId);
        this.updateBookshelfSelector();
        this.renderBookshelfList();
    }

    /**
     * 静的共有モーダルを表示
     */
    showStaticShareModal(bookshelfId) {
        const bookshelf = this.userData.bookshelves.find(b => b.id === bookshelfId);
        if (!bookshelf) return;

        this.currentShareBookshelf = bookshelf;
        const modal = document.getElementById('static-share-modal');
        const form = document.getElementById('share-generation-form');
        const results = document.getElementById('share-results');

        // フォームを非表示、結果を表示
        form.style.display = 'none';
        results.style.display = 'block';

        modal.classList.add('show');
        
        // 自動的に静的ページを生成
        this.generateStaticPage();
    }

    /**
     * 静的共有モーダルを閉じる
     */
    closeStaticShareModal() {
        const modal = document.getElementById('static-share-modal');
        modal.classList.remove('show');
        this.currentShareBookshelf = null;
    }

    /**
     * 静的ページを生成
     */
    async generateStaticPage() {
        if (!this.currentShareBookshelf) return;


        const generateBtn = document.getElementById('generate-static-page');
        const form = document.getElementById('share-generation-form');
        const results = document.getElementById('share-results');
        const resultsContent = results.querySelector('.share-result-content');

        // ローディング状態
        generateBtn.disabled = true;
        generateBtn.textContent = '生成中...';

        try {
            const options = {};

            const result = await this.staticGenerator.generateStaticBookshelf(
                this.currentShareBookshelf.id,
                options
            );

            if (result.success) {
                // 本棚データに公開情報を保存
                const bookshelfId = this.currentShareBookshelf.id;
                await this.session.updateBookshelf(bookshelfId, {
                    staticPageInfo: {
                        filename: result.filename,
                        lastGenerated: new Date().toISOString(),
                        url: result.url
                    }
                });
                this.currentShareBookshelf = getBookshelf(this.userData, bookshelfId);

                const pageUrl = this.currentShareBookshelf.staticPageInfo.url;
                const safePageUrl = safeUrlOrNull(pageUrl);
                setHtml(resultsContent, html`
                    <div class="success-message">
                        <h3>✅ 静的ページが生成されました！</h3>
                        <div class="generation-info">
                            <p><strong>本棚:</strong> ${result.bookshelf.emoji} ${result.bookshelf.name}</p>
                            <p><strong>書籍数:</strong> ${result.totalBooks}冊</p>
                            <p><strong>ファイル名:</strong> ${result.filename}</p>
                            <p><strong>公開URL:</strong> ${safePageUrl === null ? pageUrl : html`<a href="${safePageUrl}" target="_blank">${pageUrl}</a>`}</p>
                            <p><strong>注意:</strong> GitHubにpushした後にURLが有効になります</p>
                        </div>

                        <div class="form-actions">
                            <button class="btn btn-primary copy-static-page-url">📋 URLをコピー</button>
                            <button class="btn btn-secondary close-static-share">閉じる</button>
                        </div>
                    </div>
                `);
                resultsContent.querySelector('.copy-static-page-url').addEventListener('click', () => {
                    navigator.clipboard.writeText(pageUrl);
                });
                resultsContent.querySelector('.close-static-share').addEventListener('click', () => {
                    this.closeStaticShareModal();
                });

                // フォームを隠して結果を表示
                form.style.display = 'none';
                results.style.display = 'block';

            } else {
                this.showShareGenerationError('生成に失敗しました', result.error);
            }

        } catch (error) {
            console.error('静的ページ生成エラー:', error);
            this.showShareGenerationError('生成中にエラーが発生しました', error.message);
        } finally {
            // ボタンを元に戻す
            generateBtn.disabled = false;
            generateBtn.textContent = '📄 静的ページを生成';
        }
    }

    /**
     * 共有ページを作る画面に、作れなかったことと、やり直すボタンを出す。
     * @param {string} heading - 見出しに出す、何が起きたか
     * @param {string} reason - 作れなかった理由
     */
    showShareGenerationError(heading, reason) {
        const form = document.getElementById('share-generation-form');
        const results = document.getElementById('share-results');
        const resultsContent = results.querySelector('.share-result-content');
        setHtml(resultsContent, html`
            <div class="error-message">
                <h3>❌ ${heading}</h3>
                <p>エラー: ${reason}</p>
                <button class="btn btn-secondary retry-static-share">再試行</button>
            </div>
        `);
        resultsContent.querySelector('.retry-static-share').addEventListener('click', () => {
            form.style.display = 'block';
            results.style.display = 'none';
        });
        form.style.display = 'none';
        results.style.display = 'block';
    }

    /**
     * 静的ページボタンの表示・非表示を制御
     */
    updateStaticPageButton(bookshelfId) {
        const button = document.getElementById('view-static-page');
        if (!button) return;

        if (bookshelfId === 'all') {
            button.style.display = 'none';
        } else {
            const bookshelf = this.userData.bookshelves?.find(b => b.id === bookshelfId);
            if (bookshelf && bookshelf.isPublic) {
                button.style.display = 'inline-block';
            } else {
                button.style.display = 'none';
            }
        }
    }

    /**
     * 現在選択中の本棚の静的ページを開く
     */
    openStaticPage() {
        const currentBookshelfId = document.getElementById('bookshelf-selector').value;
        if (currentBookshelfId === 'all') return;

        this.openStaticPageById(currentBookshelfId);
    }

    /**
     * 指定IDの本棚の静的ページを開く
     */
    openStaticPageById(bookshelfId) {
        const bookshelf = this.userData.bookshelves?.find(b => b.id === bookshelfId);
        if (!bookshelf || !bookshelf.isPublic) {
            showMessage('この本棚は公開されていません');
            return;
        }

        const staticUrl = `${window.location.origin}${window.location.pathname.replace('index.html', '')}static/${bookshelfId}.html`;
        window.open(staticUrl, '_blank');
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

// Global utility functions
function copyToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => {
            showMessage('URLをクリップボードにコピーしました！');
        }).catch(() => {
            fallbackCopyToClipboard(text);
        });
    } else {
        fallbackCopyToClipboard(text);
    }
}

function fallbackCopyToClipboard(text) {
    const textArea = document.createElement('textarea');
    textArea.value = text;
    textArea.style.position = 'fixed';
    textArea.style.left = '-999999px';
    textArea.style.top = '-999999px';
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    try {
        document.execCommand('copy');
        showMessage('URLをクリップボードにコピーしました！');
    } catch (err) {
        console.error('Failed to copy: ', err);
        showMessage('コピーに失敗しました。手動でURLを選択してコピーしてください。');
    }
    document.body.removeChild(textArea);
}

export { BookLogApp, LazyLoader };
