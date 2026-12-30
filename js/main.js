// アプリの起動。部品を作ってつなぐだけにして、処理は各モジュールに置く
import {
    fetchConfig, fetchHighlightFile, fetchHighlightIndexOrNull, fetchKindleBooksOrNull, fetchKindleFetchStatusOrNull,
    fetchReadingFetchStatusOrNull,
    fetchLibraryFileOrNull
} from './adapters/data-file-source.js';
import { GoogleBooksClient } from './adapters/google-books-client.js';
import { requestKindleFetch, requestReadingFetch } from './adapters/kindle-fetch-client.js';
import { toLocalDay } from './adapters/local-day.js';
import { fetchReadingLogOrNull } from './adapters/reading-log-client.js';
import { KnownKindleBooksStore } from './adapters/known-kindle-books-store.js';
import { LegacyBrowserStorage } from './adapters/legacy-browser-storage.js';
import { ServerLibraryRepository } from './adapters/server-library-repository.js';
import { APP_VIEW } from './domain/app-view.js';
import { isAmazonProductCode } from './domain/book.js';
import { SeriesManager } from './domain/series.js';
import { HighlightsLoader } from './usecases/highlights-loader.js';
import { importLegacyData } from './usecases/legacy-data.js';
import { openLibrarySession } from './usecases/library-session.js';
import { assembleReadingHistory } from './usecases/reading-history.js';
import { SeriesCatalog } from './usecases/series-catalog.js';
import { AddBookView } from './ui/add-book-view.js';
import { showBookCount } from './ui/book-count-view.js';
import { BookDetailView } from './ui/book-detail-view.js';
import {
    describeCardLinkTargets, describeDetailLinks, describeSharedBookLinks, findCoverImageUrlOrNull
} from './ui/book-links.js';
import { BookListView, UNSHELVED_BOOKS_BOOKSHELF_ID } from './ui/book-list-view.js';
import { BookshelfManagerView } from './ui/bookshelf-manager-view.js';
import { BookshelfMembership } from './ui/bookshelf-membership.js';
import { BookshelfOverviewView } from './ui/bookshelf-overview-view.js';
import { BookshelfRulesView } from './ui/bookshelf-rules-view.js';
import { BookshelfSelectorView } from './ui/bookshelf-selector-view.js';
import { DataTransferView } from './ui/data-transfer-view.js';
import { ImportView } from './ui/import-view.js';
import { KindleAutoImportView } from './ui/kindle-auto-import-view.js';
import { KindleFetchNowView } from './ui/kindle-fetch-now-view.js';
import { ReadingCalendarView } from './ui/reading-calendar-view.js';
import { ReadingFetchView } from './ui/reading-fetch-view.js';
import { ReadingSummaryView } from './ui/reading-summary-view.js';
import { LazyImageLoader } from './ui/lazy-image-loader.js';
import { LegacyDataNoticeView } from './ui/legacy-data-notice-view.js';
import { notifyIfOperationFailed } from './ui/operation-failure-notice.js';
import { SeriesDetailView } from './ui/series-detail-view.js';
import { SeriesEditorView } from './ui/series-editor-view.js';
import { ShareView } from './ui/share-view.js';
import { hideLoading, showStartupError } from './ui/startup-view.js';
import { ViewTabs } from './ui/view-tabs.js';

/**
 * 画面どうしをつなぐために、作った部品を置く入れ物。
 * 画面は互いを呼び合うため、後から作る画面も、呼ばれる時点でここから引けるようにする。
 * @typedef {Object} AppParts
 * @property {import('./usecases/library-session.js').LibrarySession} session
 * @property {import('./usecases/legacy-data.js').LegacyImportSources} legacySources - ブラウザに残っているデータの読み取り元と、取り込み先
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
 * @property {BookshelfRulesView} [bookshelfRulesView]
 * @property {BookshelfMembership} [bookshelfMembership]
 * @property {BookshelfSelectorView} [bookshelfSelectorView]
 * @property {ShareView} [shareView]
 * @property {DataTransferView} [dataTransferView]
 * @property {ImportView} [importView]
 * @property {KindleAutoImportView} [kindleAutoImportView]
 * @property {KindleFetchNowView} [kindleFetchNowView]
 * @property {ReadingFetchView} [readingFetchView]
 * @property {ReadingCalendarView} [readingCalendarView]
 * @property {ReadingSummaryView} [readingSummaryView]
 * @property {ViewTabs} [viewTabs]
 * @property {LegacyDataNoticeView} [legacyDataNoticeView]
 * @property {AddBookView} [addBookView]
 */

/**
 * サーバーへ要求を送る。window.fetch は、window から切り離して呼ぶと失敗するので、包んで渡す。
 * @param {string} url
 * @param {RequestInit} init
 * @returns {Promise<Response>}
 */
function fetchFromServer(url, init) {
    return fetch(url, init);
}

/**
 * 画面より先に要る部品と、画面どうしが共通に使う処理を作る。
 * @param {import('./usecases/library-session.js').LibrarySession} session - 開き終えたセッション
 * @param {import('./usecases/legacy-data.js').LegacyImportSources} legacySources - ブラウザに残っているデータの読み取り元と、取り込み先
 * @param {LazyImageLoader} lazyImageLoader - 本の一覧の場所を見張り始めたもの
 * @returns {AppParts} 画面はまだ入っていない
 */
function createSharedParts(session, legacySources, lazyImageLoader) {
    const seriesManager = new SeriesManager();
    /** @type {AppParts} */
    const parts = {
        session,
        legacySources,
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
 * 本棚の管理画面、自動の振り分けの画面、本棚の一覧、本棚の選択欄、本棚への追加と削除を作り、本棚や蔵書が変わったら選択欄を作り直し、
 * どの本棚にも入っていない本の一覧を出していれば、本棚の変化を一覧に反映するようにする。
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
    parts.bookshelfRulesView = new BookshelfRulesView({
        session,
        getNow: parts.getNow,
        // 振り分けは蔵書を変えないので、冊数の表示は更新しない。振り分けた後も、見ていたページの続きから本を分けられるようにする
        onAssigned: () => parts.bookListView.refreshKeepingPage()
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
        const isBookshelvesChanged = snapshot.userData.bookshelves !== previous.userData.bookshelves;
        // 選択欄は、どの本棚にも入っていない本の冊数を出すので、蔵書が変わったときも作り直す
        if (isBookshelvesChanged || snapshot.library !== previous.library) {
            parts.bookshelfSelectorView.render();
        }
        // 本棚の中身の変化を、その場で一覧に反映する（入れた本は消え、外した本は出る）。続けて次の本を分けられるように、ページは変えない
        if (isBookshelvesChanged && parts.bookListView.currentBookshelfId === UNSHELVED_BOOKS_BOOKSHELF_ID) {
            parts.bookListView.refreshKeepingPage();
        }
    });
}

/**
 * 共有ページ、データの出し入れ、Kindle の取り込み（手で選ぶ画面、自動の取り込み、一覧を今すぐ取得するボタン、読書の記録の取得のボタンと知らせ）、
 * ブラウザに残っているデータの知らせ、本を手で足す画面を作る。
 * 前提: createBookViews を呼び終えていること。
 * @param {AppParts} parts
 */
function createTransferViews(parts) {
    const { session, legacySources, getNow, refreshBookList } = parts;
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
        knownBooksStore: new KnownKindleBooksStore(fetchFromServer),
        fetchKindleBooksOrNull,
        fetchKindleFetchStatusOrNull,
        getNow,
        onImported: refreshBookList
    });
    parts.kindleFetchNowView = new KindleFetchNowView({
        requestKindleFetch: () => requestKindleFetch(fetchFromServer),
        importFetchedBooks: failedFetchStartedAtOrNull => parts.kindleAutoImportView.run(failedFetchStartedAtOrNull),
        showMessages: messages => parts.kindleAutoImportView.showMessages(messages)
    });
    parts.readingFetchView = new ReadingFetchView({
        requestReadingFetch: () => requestReadingFetch(fetchFromServer),
        fetchReadingFetchStatusOrNull,
        fetchReadingLogOrNull: () => fetchReadingLogOrNull(fetchFromServer),
        assembleReadingHistory: log => assembleReadingHistory(log, { fetchKindleBooksOrNull, toLocalDay }, session),
        getNow
    });
    parts.legacyDataNoticeView = new LegacyDataNoticeView({
        legacyStorage: legacySources.legacyStorage,
        replaceWithLegacyData: async () => {
            // 画面のセッションとは別の保存先で置き換える。セッションの保存先は、置き換える前の版を持ったままになるので、
            // 読み込み直すまでの間にセッションが古い内容を保存しようとしても、サーバーが断る
            const sources = { ...legacySources, repository: new ServerLibraryRepository(fetchFromServer) };
            await importLegacyData(sources, getNow(), { replaceExisting: true });
        },
        getNow,
        reloadPage: () => window.location.reload()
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
 * 読書のカレンダーと、読書のサマリー、主な画面（蔵書・カレンダー・サマリー）を切り替えるタブを作る。
 * 前提: createBookViews を呼び終えていること。
 * @param {AppParts} parts
 */
function createReadingViews(parts) {
    const { session, seriesCatalog, getNow } = parts;
    const readingSources = {
        session,
        fetchReadingLogOrNull: () => fetchReadingLogOrNull(fetchFromServer),
        assembleReadingHistory: log => assembleReadingHistory(log, { fetchKindleBooksOrNull, toLocalDay }, session),
        toLocalDay,
        getNow
    };
    parts.readingCalendarView = new ReadingCalendarView({
        ...readingSources,
        findSeriesNameOrNull: bookId => seriesCatalog.findSeriesNameOrNull(bookId),
        findCoverImageUrlOrNull,
        onShowBookDetail: book => parts.bookDetailView.show(book)
    });
    parts.readingSummaryView = new ReadingSummaryView({
        ...readingSources,
        findSeriesOfBookOrNull: bookId => seriesCatalog.findSeriesOfBookOrNull(bookId),
        onOpenCalendar: month => {
            parts.readingCalendarView.showAllBooks(month);
            parts.viewTabs.open(APP_VIEW.calendar);
        }
    });
    parts.viewTabs = new ViewTabs({
        onViewShown: view => {
            if (view === APP_VIEW.calendar) {
                parts.readingCalendarView.show();
            } else {
                parts.readingCalendarView.hide();
            }
            if (view === APP_VIEW.summary) {
                parts.readingSummaryView.show();
            }
        }
    });
}

/**
 * 画面のボタンや入力欄を、作った画面につなぐ。
 * @param {AppParts} parts
 */
function bindControls(parts) {
    parts.bookListView.bindControls();
    parts.bookshelfManagerView.bindControls();
    parts.bookshelfRulesView.bindControls();
    parts.bookshelfOverviewView.bindControls();
    parts.shareView.bindControls();
    parts.dataTransferView.bindControls();
    parts.importView.bindControls();
    parts.kindleAutoImportView.bindControls();
    parts.kindleFetchNowView.bindControls();
    parts.readingFetchView.bindControls();
    parts.legacyDataNoticeView.bindControls();
    parts.addBookView.bindControls();
    parts.bookshelfSelectorView.bindControls();
    parts.readingCalendarView.bindControls();
    parts.readingSummaryView.bindControls();
    parts.viewTabs.bindControls();
    document.getElementById('open-series-editor').addEventListener('click', () => parts.seriesEditorView.open(null));
}

/**
 * データベースのデータを読み（まだ何も取り込んでいなければ、ブラウザに残っているデータと蔵書ファイルを取り込み）、
 * 画面を作ってつなぎ、最初の表示を出す。
 * @throws {Error} データベースやデータファイルを読めなかったとき、取り込めなかったとき、設定の値が不正なとき
 */
async function startApp() {
    const lazyImageLoader = new LazyImageLoader();
    // 本のカードは後から足されるため、足されるたびに遅延読み込みの対象に加える
    lazyImageLoader.watch(document.getElementById('bookshelf'));

    const legacySources = {
        repository: new ServerLibraryRepository(fetchFromServer),
        legacyStorage: new LegacyBrowserStorage(localStorage),
        fetchLibraryFileOrNull,
        fetchConfig
    };
    const session = await openLibrarySession(legacySources, new Date());

    const parts = createSharedParts(session, legacySources, lazyImageLoader);
    createBookViews(parts);
    createBookshelfViews(parts);
    createTransferViews(parts);
    createReadingViews(parts);
    parts.refreshBookList();
    bindControls(parts);
    parts.viewTabs.showFromUrl();
    parts.bookshelfSelectorView.render();
    parts.bookshelfOverviewView.render();
    parts.legacyDataNoticeView.showIfNeeded();
    // 自動の取り込みに失敗しても、読み込めた蔵書は見られるように、終わるのを待たずに起動を終える。
    // 失敗は、自動の取り込みが知らせの欄に出したうえで、window の unhandledrejection に届く。
    // 取り込みが 2 つ同時に動かないように、成功でも失敗でも、終わってから「今すぐ取得」のボタンを押せるようにする
    parts.kindleAutoImportView.run(null).finally(() => parts.kindleFetchNowView.enable());
    // 読書の記録の知らせも、同じく、起動を終えた後に出す。本の一覧の取り込みとは、互いを待たない
    parts.readingFetchView.showStartupNotices().finally(() => parts.readingFetchView.enable());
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
