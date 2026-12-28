// アプリの起動。部品を作ってつなぐだけにして、処理は各モジュールに置く
import {
    fetchConfig, fetchHighlightFile, fetchHighlightIndexOrNull, fetchKindleBooksOrNull, fetchKindleFetchStatusOrNull,
    fetchLibraryFileOrNull
} from './adapters/data-file-source.js';
import { GoogleBooksClient } from './adapters/google-books-client.js';
import { KnownKindleBooksStore } from './adapters/known-kindle-books-store.js';
import { LocalStorageLibraryRepository } from './adapters/local-storage-repository.js';
import { migrateLegacyStorageKeys } from './adapters/storage-keys.js';
import { isAmazonProductCode } from './domain/book.js';
import { SeriesManager } from './domain/series.js';
import { HighlightsLoader } from './usecases/highlights-loader.js';
import { openLibrarySession } from './usecases/library-session.js';
import { SeriesCatalog } from './usecases/series-catalog.js';
import { AddBookView } from './ui/add-book-view.js';
import { showBookCount } from './ui/book-count-view.js';
import { BookDetailView } from './ui/book-detail-view.js';
import {
    describeCardLinkTargets, describeDetailLinks, describeSharedBookLinks, findCoverImageUrlOrNull
} from './ui/book-links.js';
import { BookListView } from './ui/book-list-view.js';
import { BookshelfManagerView } from './ui/bookshelf-manager-view.js';
import { BookshelfMembership } from './ui/bookshelf-membership.js';
import { BookshelfOverviewView } from './ui/bookshelf-overview-view.js';
import { BookshelfSelectorView } from './ui/bookshelf-selector-view.js';
import { DataTransferView } from './ui/data-transfer-view.js';
import { ImportView } from './ui/import-view.js';
import { KindleAutoImportView } from './ui/kindle-auto-import-view.js';
import { LazyImageLoader } from './ui/lazy-image-loader.js';
import { notifyIfOperationFailed } from './ui/operation-failure-notice.js';
import { SeriesDetailView } from './ui/series-detail-view.js';
import { SeriesEditorView } from './ui/series-editor-view.js';
import { ShareView } from './ui/share-view.js';
import { hideLoading, showStartupError } from './ui/startup-view.js';

/**
 * 画面どうしをつなぐために、作った部品を置く入れ物。
 * 画面は互いを呼び合うため、後から作る画面も、呼ばれる時点でここから引けるようにする。
 * @typedef {Object} AppParts
 * @property {import('./usecases/library-session.js').LibrarySession} session
 * @property {SeriesManager} seriesManager
 * @property {SeriesCatalog} seriesCatalog
 * @property {LazyImageLoader} lazyImageLoader
 * @property {function(): Date} getNow - 今の時刻を返す
 * @property {function(Object): import('./ui/book-card.js').BookCardContent} describeBookCard - 本のカードに出すものを返す
 * @property {function(): void} refreshBookList - 蔵書や、絞り込みに関わるデータが変わった後に、一覧を選び直して、冊数の表示を更新する
 * @property {function(string): void} switchBookshelf - 一覧に出す本棚を切り替える
 * @property {BookListView} [bookListView]
 * @property {BookDetailView} [bookDetailView]
 * @property {SeriesEditorView} [seriesEditorView]
 * @property {SeriesDetailView} [seriesDetailView]
 * @property {BookshelfManagerView} [bookshelfManagerView]
 * @property {BookshelfOverviewView} [bookshelfOverviewView]
 * @property {BookshelfMembership} [bookshelfMembership]
 * @property {BookshelfSelectorView} [bookshelfSelectorView]
 * @property {ShareView} [shareView]
 * @property {DataTransferView} [dataTransferView]
 * @property {ImportView} [importView]
 * @property {KindleAutoImportView} [kindleAutoImportView]
 * @property {AddBookView} [addBookView]
 */

/**
 * 画面より先に要る部品と、画面どうしが共通に使う処理を作る。
 * @param {import('./usecases/library-session.js').LibrarySession} session - 開き終えたセッション
 * @param {LazyImageLoader} lazyImageLoader - 本の一覧の場所を見張り始めたもの
 * @returns {AppParts} 画面はまだ入っていない
 */
function createSharedParts(session, lazyImageLoader) {
    const seriesManager = new SeriesManager();
    /** @type {AppParts} */
    const parts = {
        session,
        seriesManager,
        seriesCatalog: new SeriesCatalog(session, seriesManager),
        lazyImageLoader,
        getNow: () => new Date(),
        describeBookCard: book => ({
            book,
            note: session.userData.notes[book.bookId],
            linkTargets: describeCardLinkTargets(book, session.userData.settings.affiliateId),
            coverImageUrl: findCoverImageUrlOrNull(book)
        }),
        refreshBookList: () => {
            parts.bookListView.applyFilters();
            showBookCount(parts.seriesCatalog.books.length);
        },
        switchBookshelf: bookshelfId => {
            parts.shareView.updateOpenButton(bookshelfId);
            parts.bookListView.showBookshelf(bookshelfId);
            showBookCount(parts.seriesCatalog.books.length);
        }
    };
    return parts;
}

/**
 * 本の一覧、本の詳細、シリーズの詳細、「シリーズにまとめる」画面を作る。
 * @param {AppParts} parts
 */
function createBookViews(parts) {
    const { session, seriesCatalog, seriesManager, describeBookCard, refreshBookList } = parts;
    const highlightsLoader = new HighlightsLoader({ fetchHighlightIndexOrNull, fetchHighlightFile });
    parts.seriesEditorView = new SeriesEditorView({
        session,
        seriesManager,
        getSeriesView: () => ({
            seriesGroups: seriesCatalog.seriesGroups, bookToSeriesMap: seriesCatalog.bookToSeriesMap
        }),
        onSaved: refreshBookList
    });
    parts.seriesDetailView = new SeriesDetailView({
        session,
        findSeriesOrNull: seriesId => seriesCatalog.findSeriesOrNull(seriesId),
        describeBookCard,
        getListViewMode: () => parts.bookListView.currentView,
        onShowBookDetail: book => parts.bookDetailView.show(book),
        onEditSeries: seriesId => parts.seriesEditorView.open(seriesId),
        onAddToBookshelf: seriesId => parts.bookshelfMembership.addSeriesToSelectedBookshelf(seriesId),
        onRemoveFromBookshelf: seriesId => parts.bookshelfMembership.removeSeriesFromSelectedBookshelf(seriesId),
        onCardsRendered: () => parts.lazyImageLoader.observeImages()
    });
    parts.bookListView = new BookListView({
        session,
        getLibraryView: () => ({ books: seriesCatalog.books, seriesGroups: seriesCatalog.seriesGroups }),
        describeBookCard,
        findCoverImageUrlOrNull,
        onShowBookDetail: book => parts.bookDetailView.show(book),
        onShowSeriesDetail: seriesId => parts.seriesDetailView.show(seriesId)
    });
    parts.bookDetailView = new BookDetailView({
        session,
        describeBookLinks: book => describeDetailLinks(book, session.userData.settings.affiliateId),
        isValidBookId: isAmazonProductCode,
        loadHighlights: bookId => highlightsLoader.loadHighlights(bookId),
        onBookEdited: refreshBookList,
        onBookDeleted: refreshBookList,
        onAddToBookshelf: bookId => parts.bookshelfMembership.addBookToSelectedBookshelf(bookId),
        onRemoveFromBookshelf: (bookId, bookshelfId) =>
            parts.bookshelfMembership.removeBookFromBookshelf(bookId, bookshelfId)
    });
}

/**
 * 本棚の管理画面、本棚の一覧、本棚の選択欄、本棚への追加と削除を作り、本棚が変わったら選択欄を作り直すようにする。
 * 前提: createBookViews を呼び終えていること。
 * @param {AppParts} parts
 */
function createBookshelfViews(parts) {
    const { session } = parts;
    parts.bookshelfManagerView = new BookshelfManagerView({
        session,
        getNow: parts.getNow,
        onShareBookshelf: bookshelfId => parts.shareView.open(bookshelfId)
    });
    parts.bookshelfSelectorView = new BookshelfSelectorView({
        session,
        getCurrentBookshelfId: () => parts.bookListView.currentBookshelfId,
        onSwitchBookshelf: parts.switchBookshelf,
        // 公開の設定が変わっていることがあるので、共有ページを開くボタンを合わせ直す
        onBookshelfKept: bookshelfId => parts.shareView.updateOpenButton(bookshelfId)
    });
    parts.bookshelfOverviewView = new BookshelfOverviewView({
        session,
        findCoverImageUrlOrNull,
        onSelectBookshelf: bookshelfId => parts.bookshelfSelectorView.select(bookshelfId),
        onOpenStaticPage: bookshelfId => parts.shareView.openSharedPage(bookshelfId)
    });
    parts.bookshelfMembership = new BookshelfMembership({
        session,
        findSeriesOrNull: seriesId => parts.seriesCatalog.findSeriesOrNull(seriesId),
        onBooksRemoved: bookshelfId => {
            if (parts.bookListView.currentBookshelfId === bookshelfId) {
                parts.refreshBookList();
            }
        },
        closeBookDetail: () => parts.bookDetailView.close()
    });
    session.subscribe((snapshot, previous) => {
        if (snapshot.userData.bookshelves !== previous.userData.bookshelves) {
            parts.bookshelfSelectorView.render();
        }
    });
}

/**
 * 共有ページ、データの出し入れ、Kindle の取り込み（手で選ぶ画面と、起動時の自動の取り込み）、本を手で足す画面を作る。
 * 前提: createBookViews を呼び終えていること。
 * @param {AppParts} parts
 */
function createTransferViews(parts) {
    const { session, getNow, refreshBookList } = parts;
    parts.shareView = new ShareView({
        session,
        describeSharedBook: book => describeSharedBookLinks(book, session.userData.settings.affiliateId),
        getNow
    });
    parts.dataTransferView = new DataTransferView({
        session,
        getNow,
        onServerDataApplied: () => {
            parts.bookListView.applySettings();
            refreshBookList();
        },
        onLibraryCleared: refreshBookList
    });
    parts.importView = new ImportView({ session, getNow, onImported: refreshBookList });
    parts.kindleAutoImportView = new KindleAutoImportView({
        session,
        knownBooksStore: new KnownKindleBooksStore(localStorage),
        fetchKindleBooksOrNull,
        fetchKindleFetchStatusOrNull,
        getNow,
        onImported: refreshBookList
    });
    parts.addBookView = new AddBookView({
        session,
        // window.fetch は、window から切り離して呼ぶと失敗するので、包んで渡す
        googleBooks: new GoogleBooksClient(url => fetch(url)),
        getNow,
        onBookAdded: refreshBookList
    });
}

/**
 * 画面のボタンや入力欄を、作った画面につなぐ。
 * @param {AppParts} parts
 */
function bindControls(parts) {
    parts.bookListView.bindControls();
    parts.bookshelfManagerView.bindControls();
    parts.bookshelfOverviewView.bindControls();
    parts.shareView.bindControls();
    parts.dataTransferView.bindControls();
    parts.importView.bindControls();
    parts.kindleAutoImportView.bindControls();
    parts.addBookView.bindControls();
    parts.bookshelfSelectorView.bindControls();
    document.getElementById('open-series-editor').addEventListener('click', () => parts.seriesEditorView.open(null));
}

/**
 * 保存されているデータを読み、画面を作ってつなぎ、最初の表示を出す。
 * @throws {Error} 保存されているデータやデータファイルを読めなかったとき、設定の値が不正なとき
 */
async function startApp() {
    const lazyImageLoader = new LazyImageLoader();
    // 本のカードは後から足されるため、足されるたびに遅延読み込みの対象に加える
    lazyImageLoader.watch(document.getElementById('bookshelf'));

    // セッションが蔵書とユーザーデータを localStorage から読むため、その前に移す
    migrateLegacyStorageKeys(localStorage);
    const session = await openLibrarySession({
        repository: new LocalStorageLibraryRepository(localStorage),
        fetchLibraryFileOrNull,
        fetchConfig
    }, new Date());

    const parts = createSharedParts(session, lazyImageLoader);
    createBookViews(parts);
    createBookshelfViews(parts);
    createTransferViews(parts);
    parts.refreshBookList();
    bindControls(parts);
    parts.bookshelfSelectorView.render();
    parts.bookshelfOverviewView.render();
    // 自動の取り込みに失敗しても、読み込めた蔵書は見られるように、終わるのを待たずに起動を終える。
    // 失敗は、自動の取り込みが知らせの欄に出したうえで、window の unhandledrejection に届く
    parts.kindleAutoImportView.run();
}

window.addEventListener('error', event => notifyIfOperationFailed(event.error));
window.addEventListener('unhandledrejection', event => notifyIfOperationFailed(event.reason));

document.addEventListener('DOMContentLoaded', async () => {
    try {
        await startApp();
    } catch (error) {
        // 起動のどこで失敗しても、読み込み中の表示のまま止まらないように、ここで受けて画面に出す
        console.error('起動に失敗しました:', error);
        showStartupError(error);
    } finally {
        hideLoading();
    }
});
