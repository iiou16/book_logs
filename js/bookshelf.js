import { StorageKeyConflictError, migrateLegacyStorageKeys } from './adapters/storage-keys.js';
import { LocalStorageLibraryRepository } from './adapters/local-storage-repository.js';
import {
    fetchConfig, fetchHighlightFile, fetchHighlightIndexOrNull, fetchLibraryFileOrNull
} from './adapters/data-file-source.js';
import { CorruptStoredDataError, DataFileReadError } from './adapters/errors.js';
import { GoogleBooksClient } from './adapters/google-books-client.js';
import { BookManager } from './book-manager.js';
import { InvalidLibraryFileError, InvalidSettingsError, InvalidUserDataError } from './domain/errors.js';
import { getBookshelf } from './domain/user-data.js';
import { openLibrarySession } from './usecases/library-session.js';
import { confirmAction, showMessage } from './ui/dialogs.js';
import { html, safeUrlOrNull, setHtml } from './ui/html.js';
import { BookDetailView } from './ui/book-detail-view.js';
import { ALL_BOOKS_BOOKSHELF_ID, BookListView } from './ui/book-list-view.js';
import { formatBookshelfLabel } from './ui/bookshelf-label.js';
import { AddBookView } from './ui/add-book-view.js';
import { BookshelfManagerView } from './ui/bookshelf-manager-view.js';
import { BookshelfMembership } from './ui/bookshelf-membership.js';
import { BookshelfOverviewView } from './ui/bookshelf-overview-view.js';
import { ImportView } from './ui/import-view.js';
import { SeriesDetailView } from './ui/series-detail-view.js';
import { SeriesEditorView } from './ui/series-editor-view.js';
import { HighlightsLoader } from './usecases/highlights-loader.js';
import { applyLibraryFile, clearAllLibraryData, createLibraryFileData } from './usecases/transfer-library.js';
import { SeriesManager } from './domain/series.js';
import { StaticBookshelfGenerator } from './static-bookshelf-generator.js';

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
        this.staticGenerator = new StaticBookshelfGenerator(this.bookManager, this.session);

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
            onShareBookshelf: bookshelfId => this.showStaticShareModal(bookshelfId)
        });
        this.bookshelfOverviewView = new BookshelfOverviewView({
            session: this.session,
            findCoverImageUrlOrNull: book => this.findCoverImageUrlOrNull(book),
            onSelectBookshelf: bookshelfId => {
                document.getElementById('bookshelf-selector').value = bookshelfId;
                this.switchBookshelf(bookshelfId);
            },
            onOpenStaticPage: bookshelfId => this.openStaticPageById(bookshelfId)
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
        this.importView.bindControls();
        this.addBookView.bindControls();

        document.getElementById('open-series-editor').addEventListener('click', () => {
            this.seriesEditor.open(null);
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
            this.updateStaticPageButton(currentBookshelfId);
        } else {
            selector.value = ALL_BOOKS_BOOKSHELF_ID;
            this.switchBookshelf(ALL_BOOKS_BOOKSHELF_ID);
        }
    }

    switchBookshelf(bookshelfId) {
        this.updateStaticPageButton(bookshelfId);
        this.bookListView.showBookshelf(bookshelfId);
        this.updateStats();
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

            // 適用したファイルは表示の設定も書き換えるので、一覧の状態と操作部品を合わせ直す
            this.bookListView.applySettings();
            this.refreshBookList();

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
            this.refreshBookList();

            showMessage('✅ 全データを完全にクリアしました');
        } catch (error) {
            console.error('蔵書クリア中にエラーが発生しました:', error);
            showMessage('❌ 蔵書のクリアに失敗しました: ' + error.message);
        } finally {
            this.hideLoading();
        }
    }

    showError(message) {
        const bookshelf = document.getElementById('bookshelf');
        setHtml(bookshelf, html`<div class="error-message">❌ ${message}</div>`);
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

        if (bookshelfId === ALL_BOOKS_BOOKSHELF_ID) {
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
        if (currentBookshelfId === ALL_BOOKS_BOOKSHELF_ID) return;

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
