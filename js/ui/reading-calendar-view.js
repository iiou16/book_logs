/**
 * 読書の履歴か、買った本を、月のカレンダーで見せる画面。表示している月は、URL の `?month=YYYY-MM` に、出す記録の種類は、`?records=` に持つ。
 * 本棚の絞り込みは、マスの件数、内訳のカード、横のパネル、月の見出し、読書中の本に、同じように効かせる。当てはまらなくなった直しだけは、絞り込まない。
 * 買った本は、蔵書の本の購入日から出すので、読書の控えを読めなくても出せる。
 */
import { DataFileReadError, KindleFileFormatError } from '../adapters/errors.js';
import {
    addMonths, formatMonthLabel, formatMonthParam, intensityLevel, monthOfDate, monthRange, parseMonthParam
} from '../domain/calendar-grid.js';
import {
    ALL_BOOKS_SELECTION, UNSHELVED_SELECTION, countBooks, createBookshelfMatcher, groupReadingByDay, listBooksInProgress,
    listUnknownReadDays, selectEntriesInMonth, summarizeReadingMonth
} from '../domain/reading-calendar.js';
import { BookNotFoundError } from '../domain/errors.js';
import { groupPurchasesByDay, listPurchases, summarizePurchaseMonth } from '../domain/purchase-history.js';
import { listInsightReadDays } from '../domain/reading-history.js';
import { findSessionTitleOrNull } from '../domain/session-history.js';
import { RECORD_SUBJECT } from '../domain/record-subject.js';
import { assembleReadingHistoryWithoutLog } from '../usecases/reading-history.js';
import { formatBookshelfLabel } from './bookshelf-label.js';
import { renderCalendarGrid } from './calendar-grid-html.js';
import { html, setHtml } from './html.js';
import {
    formatMissingBookTitle, renderDayMarksOrNull, renderHoverCard, renderMonthSummary, renderPurchaseHoverCard, renderPurchaseMonthSummary,
    renderReadingNow
} from './reading-calendar-html.js';
import { ReadingPanelView } from './reading-panel-view.js';
import { RecordSubjectToggle } from './record-subject-toggle.js';
import { readUrlParam, writeUrlParam } from './url-params.js';

const MONTH_PARAM = 'month';
/** 内訳のカードの幅（px）。右端のマスで、カードが枠からはみ出さない位置を決めるのに使う */
const HOVERCARD_WIDTH = 240;
const LOADING_MESSAGE = '⏳ 読書の履歴を読み込んでいます…';
const NO_LOG_MESSAGE = 'ℹ️ 読書の記録を、まだ取得していません。蔵書のタブの「📖 読書の記録を今すぐ取得」で取得すると、ここに履歴が出ます';

/** 控えや、本の一覧のファイルを読めなかったときの例外。読めない理由をメッセージに持つ */
const UNREADABLE_FILE_ERRORS = [DataFileReadError, KindleFileFormatError];

/**
 * カレンダーが、ほかの部品から受け取るもの。
 * @typedef {Object} ReadingCalendarViewDependencies
 * @property {import('../usecases/library-session.js').LibrarySession} session - 蔵書、本棚、直しを読み、直しを保存する
 * @property {function(): Promise<import('../usecases/reading-history.js').ReadingLog|null>} fetchReadingLogOrNull -
 *     控えを読む。控えのフォルダがなければ null。読めないファイルがあれば DataFileReadError で拒否する
 * @property {function(import('../usecases/reading-history.js').ReadingLog):
 *     Promise<import('../domain/reading-corrections.js').CorrectedReadingHistory>} assembleReadingHistory -
 *     読んだ控えから、履歴を組み立てて、直しを重ねる。本の一覧を読めなければ DataFileReadError か KindleFileFormatError で拒否する
 * @property {function(string): string|null} findSeriesNameOrNull - 本の ID から、シリーズの名前を返す。シリーズに入っていなければ null
 * @property {function(Object): string|null} findCoverImageUrlOrNull - 本の表紙画像の URL を返す。表紙がなければ null
 * @property {function(Object): void} onShowBookDetail - 本を押したときに、その本で呼ぶ
 * @property {function(Date): string} toLocalDay - 日時を、この PC の時刻での日付にする。履歴を組み立てるときと同じものを渡す
 * @property {function(): Date} getNow - 今の時刻を返す。「今日」を決めるのに使う
 */

/**
 * 読んだ履歴。
 * @typedef {Object} LoadedRecords
 * @property {boolean} isLoaded - 1 度でも読み終えたか
 * @property {import('../usecases/reading-history.js').ReadingLog|null} log - 読んだ控え。控えのフォルダがないときと、読めなかったときは null
 * @property {import('../domain/reading-corrections.js').CorrectedReadingHistory|null} history - 組み立てた履歴。控えのフォルダがないときは、
 *     履歴が空で、保存してある直しが、すべて当てはまらなくなった直しになったもの。読み終える前と、組み立てられなかったときは null
 * @property {string|null} problem - 控えの読み込みか、履歴の組み立てに失敗した理由。失敗していなければ null
 */

/**
 * 表示する月と絞り込みに合わせてまとめた、カレンダーに描くもの。
 * @typedef {import('./reading-panel-view.js').PanelSource & {
 *     summary: import('../domain/reading-calendar.js').MonthSummary,
 *     purchaseSummary: import('../domain/purchase-history.js').PurchaseMonthSummary,
 *     inProgress: import('../domain/reading-history.js').ReadingEntry[]}} CalendarModel
 */

class ReadingCalendarView {
    /** @param {ReadingCalendarViewDependencies} dependencies */
    constructor(dependencies) {
        Object.assign(this, dependencies);
        this.calendar = document.getElementById('calendar');
        this.grid = document.getElementById('calendar-grid');
        this.hoverCard = document.getElementById('calendar-hovercard');
        this.bookshelfSelect = document.getElementById('calendar-bookshelf');
        this.readingNow = document.getElementById('reading-now');
        /** @type {LoadedRecords} */
        this.records = { isLoaded: false, log: null, history: null, problem: null };
        /** 読み込みを始めた回数。後から始めた読み込みの結果を、先に始めた読み込みの結果で書きつぶさないために数える */
        this.loadCount = 0;
        /** @type {Promise<import('../usecases/reading-history.js').ReadingLog|null>|null} いちばん新しい、控えの読み込み。1 度も読んでいなければ null */
        this.logReading = null;
        this.isShown = false;
        /** @type {string|null} 内訳のカードを出している日付 */
        this.hoverDate = null;
        this.panelView = new ReadingPanelView({
            session: this.session,
            toLocalDay: this.toLocalDay,
            getNow: this.getNow,
            describeBook: bookId => this.describeBook(bookId),
            onShowBook: bookId => this.showBook(bookId),
            onChanged: () => this.render()
        });
        this.subjectToggle = new RecordSubjectToggle({
            element: document.getElementById('calendar-subject'), onChanged: () => this.renderWithPanelClosed()
        });
        this.session.subscribe((snapshot, previous) => {
            const isHistoryInputChanged = snapshot.library !== previous.library
                || snapshot.userData.seriesOverrides !== previous.userData.seriesOverrides
                || snapshot.userData.readingCorrections !== previous.userData.readingCorrections;
            if (this.isShown && isHistoryInputChanged) {
                // 読み込みの途中の控えがあれば、それを待って使う。前に読んだ控えで組み立て直すと、後から届く新しい控えを、古い結果で書きつぶす
                this.refresh();
            } else if (this.isShown && snapshot.userData.bookshelves !== previous.userData.bookshelves) {
                this.render();
            }
        });
    }

    /** 月の移動、絞り込み、マス、確かめるものの一覧、読書中の本の操作を登録する。起動時に 1 度だけ呼ぶ。 */
    bindControls() {
        this.hoverCard.style.width = `${HOVERCARD_WIDTH}px`;
        document.getElementById('calendar-prev').addEventListener('click', () => this.showMonth(addMonths(this.currentMonth(), -1)));
        document.getElementById('calendar-next').addEventListener('click', () => this.showMonth(addMonths(this.currentMonth(), 1)));
        document.getElementById('calendar-today').addEventListener('click', () => this.showMonth(monthOfDate(this.today())));
        this.subjectToggle.bindControls();
        this.bookshelfSelect.addEventListener('change', () => this.render());
        this.grid.addEventListener('click', event => {
            const cell = event.target.closest('.cal__cell[data-date]');
            if (cell !== null) {
                this.panelView.open({ kind: 'day', date: cell.dataset.date });
            }
        });
        this.grid.addEventListener('mouseover', event => this.showHoverCard(event.target.closest('.cal__cell[data-date]')));
        this.grid.addEventListener('mouseleave', () => this.hideHoverCard());
        document.getElementById('calendar-review').addEventListener('click', event => {
            const button = event.target.closest('button[data-panel]');
            if (button !== null) {
                this.panelView.open({ kind: button.dataset.panel });
            }
        });
        this.readingNow.addEventListener('click', event => {
            const button = event.target.closest('button[data-action="open-book"]');
            if (button !== null) {
                this.showBook(button.dataset.bookId);
            }
        });
        this.panelView.bindControls();
    }

    /**
     * カレンダーの画面を出したときに呼ぶ。今あるデータで描いてから、控えを読み直して、描き直す。
     * @returns {Promise<void>} 拒否する場合は refresh と同じ
     */
    show() {
        this.isShown = true;
        this.render();
        this.logReading = this.fetchReadingLogOrNull();
        return this.refresh();
    }

    /** カレンダーの画面を隠したときに呼ぶ。隠れている間は、描き直さない。 */
    hide() {
        this.isShown = false;
    }

    /**
     * いちばん新しい控えの読み込みを待ち、履歴を組み立て直して、描き直す。
     * 前提: show を 1 度は呼んでいること。
     * @returns {Promise<void>} 控えや本の一覧を読めないときは、読めなかったことを画面に出して終わる。
     *     それ以外の失敗は、失敗したことを画面に出したうえで、その例外で拒否する
     */
    async refresh() {
        this.loadCount += 1;
        const loadNumber = this.loadCount;
        let records;
        let unexpectedError = null;
        try {
            const log = await this.logReading;
            const history = log === null
                ? assembleReadingHistoryWithoutLog(this.session, this.toLocalDay) : await this.assembleReadingHistory(log);
            records = { isLoaded: true, log, history, problem: null };
        } catch (error) {
            // どの失敗でも、読み込みの途中の表示や、前の履歴を残さないように、失敗したことを出す
            records = { isLoaded: true, log: null, history: null, problem: error instanceof Error ? error.message : String(error) };
            unexpectedError = UNREADABLE_FILE_ERRORS.some(errorClass => error instanceof errorClass) ? null : error;
        }
        if (loadNumber === this.loadCount) {
            this.records = records;
            this.render();
        }
        if (unexpectedError !== null) {
            throw unexpectedError;
        }
    }

    /** @returns {string} 今日の日付（YYYY-MM-DD） */
    today() {
        return this.toLocalDay(this.getNow());
    }

    /** @returns {import('../domain/calendar-grid.js').YearMonth} URL にある月。読めない値や、ありえない年のときは、今月 */
    currentMonth() {
        return parseMonthParam(readUrlParam(MONTH_PARAM), monthOfDate(this.today()));
    }

    /**
     * 表示する月を変える。横のパネルは、開いていれば閉じる（選んでいた日も外れる）。
     * @param {import('../domain/calendar-grid.js').YearMonth} month
     */
    showMonth(month) {
        writeUrlParam(MONTH_PARAM, formatMonthParam(month), { addHistory: false });
        this.renderWithPanelClosed();
    }

    /** 横のパネルを、開いていれば閉じて、描き直す。月か、出す記録の種類を変えると、パネルに出していたものが、合わなくなるためである。 */
    renderWithPanelClosed() {
        if (this.panelView.mode === null) {
            this.render();
        } else {
            // 閉じると、パネルの知らせで、描き直される
            this.panelView.close();
        }
    }

    /**
     * 本棚での絞り込みを外して、月を出す。ほかの画面が、すべての本から数えた履歴を、絞り込みに隠さずに確かめられるようにする。
     * @param {import('../domain/calendar-grid.js').YearMonth|null} month - 出す月。null なら、今の月のまま
     */
    showAllBooks(month) {
        this.bookshelfSelect.value = ALL_BOOKS_SELECTION;
        this.showMonth(month ?? this.currentMonth());
    }

    /**
     * @param {string} bookId
     * @returns {import('./reading-calendar-html.js').BookDescription}
     */
    describeBook(bookId) {
        const book = this.session.books.find(candidate => candidate.bookId === bookId);
        if (book === undefined) {
            const importedTitle = this.records.log === null ? null : findSessionTitleOrNull(this.records.log.sessionImports, bookId);
            return { bookId, title: formatMissingBookTitle(bookId, importedTitle), seriesName: null, coverImageUrl: null, isInLibrary: false };
        }
        return {
            bookId,
            title: book.title,
            seriesName: this.findSeriesNameOrNull(bookId),
            coverImageUrl: this.findCoverImageUrlOrNull(book),
            isInLibrary: true
        };
    }

    /**
     * @returns {string|null} 履歴を出せない理由（読み込みの途中か、読み込みや組み立てに失敗した）。出せるときは null。
     *     控えがまだないときは、空の履歴を出せるので、null
     */
    describeUnavailableReasonOrNull() {
        if (!this.records.isLoaded) {
            return LOADING_MESSAGE;
        }
        return this.records.problem === null ? null : `⚠️ 読書の履歴を組み立てられません: ${this.records.problem}`;
    }

    /**
     * 本の詳細を開く。
     * @param {string} bookId - 蔵書にある本の ID
     * @throws {BookNotFoundError} その本が、蔵書にないとき（描き直す前の、古いボタンを押したとき）
     */
    showBook(bookId) {
        const book = this.session.books.find(candidate => candidate.bookId === bookId);
        if (book === undefined) {
            throw new BookNotFoundError(`本が蔵書にありません: bookId=${bookId}`);
        }
        this.onShowBookDetail(book);
    }

    /**
     * 絞り込みの選択欄を、今の本棚で作り直す。選んでいた本棚がなくなっていたら、すべての本に戻す。
     */
    renderBookshelfOptions() {
        const { bookshelves } = this.session.userData;
        const selected = this.bookshelfSelect.value;
        this.bookshelfSelect.replaceChildren(
            new Option('📚 すべての本', ALL_BOOKS_SELECTION),
            ...bookshelves.map(bookshelf => new Option(formatBookshelfLabel(bookshelf), bookshelf.id)),
            new Option('どの本棚にも入っていない本', UNSHELVED_SELECTION)
        );
        const isLeft = [...this.bookshelfSelect.options].some(option => option.value === selected);
        this.bookshelfSelect.value = isLeft ? selected : ALL_BOOKS_SELECTION;
    }

    /**
     * 履歴と、買った本を、表示する月と絞り込みに合わせて、描くための形にまとめる。
     * @param {{month: import('../domain/calendar-grid.js').YearMonth, today: string, selection: string, subject: string}} view -
     *     表示する月、今日の日付、選んでいる絞り込み、出す記録の種類
     * @returns {CalendarModel}
     */
    buildModel({ month, today, selection, subject }) {
        const matchesBookshelf = createBookshelfMatcher(selection, this.session.userData.bookshelves);
        const dayPurchases = groupPurchasesByDay(
            listPurchases(this.session.books, this.toLocalDay).purchases.filter(purchase => matchesBookshelf(purchase.book.bookId))
        );
        const history = this.records.history ?? { entries: [], dismissedEntries: [], unmatchedCorrections: [] };
        const entries = history.entries.filter(entry => matchesBookshelf(entry.asin));
        const range = monthRange(month);
        const dayReadings = groupReadingByDay(entries);
        // どの本かが分からない日は、どの本棚の本でもないので、絞り込んでいるときは出さない
        const insightReadDays = selection === ALL_BOOKS_SELECTION && this.records.log !== null
            ? listInsightReadDays(this.records.log.followups) : [];
        const unknownReadDays = listUnknownReadDays(insightReadDays, history.entries);
        return {
            subject,
            dayReadings,
            dayPurchases,
            unknownReadDays: new Set(unknownReadDays),
            summary: summarizeReadingMonth(dayReadings, unknownReadDays, range),
            purchaseSummary: summarizePurchaseMonth(dayPurchases, range),
            pending: selectEntriesInMonth(entries.filter(entry => entry.day === null), range),
            dismissed: selectEntriesInMonth(history.dismissedEntries.filter(entry => matchesBookshelf(entry.asin)), range),
            unmatched: history.unmatchedCorrections,
            // 買った本は、蔵書の本から出すので、履歴を読めていなくても出せる
            unavailableReason: subject === RECORD_SUBJECT.bought ? null : this.describeUnavailableReasonOrNull(),
            inProgress: listBooksInProgress(entries, today)
        };
    }

    /** 画面の全体を、今のデータで描き直す。 */
    render() {
        const today = this.today();
        const month = this.currentMonth();
        const { selectedDay } = this.panelView;
        const range = monthRange(month);
        if (selectedDay !== null && (selectedDay < range.from || selectedDay > range.to)) {
            // ブラウザの「戻る」で月が変わったときに、格子にない日のパネルを残さない。閉じると、パネルの知らせで、描き直される
            this.panelView.close();
            return;
        }
        const { subject } = this.subjectToggle;
        if (subject === RECORD_SUBJECT.bought && this.panelView.mode !== null && this.panelView.mode.kind !== 'day') {
            // 出す記録の種類は、サマリーの側でも変えられる。読書の、確かめるものの一覧を、買った本のカレンダーの横に残さない
            this.panelView.close();
            return;
        }
        this.renderBookshelfOptions();
        this.subjectToggle.render();
        const model = this.buildModel({ month, today, selection: this.bookshelfSelect.value, subject });
        const isReading = model.subject === RECORD_SUBJECT.read;
        this.model = model;
        this.hideHoverCard();
        // 控えを読み終えたかを、要素に残す。読み終える前の、空の格子と見分けられるようにする
        this.calendar.dataset.loaded = String(this.records.isLoaded);
        document.getElementById('calendar-month').textContent = formatMonthLabel(month);
        // 履歴を読めていないときに、「0 冊」と言い切らない
        document.getElementById('calendar-summary').hidden = !isReading || model.unavailableReason !== null;
        setHtml(document.getElementById('calendar-summary'), renderMonthSummary(model.summary));
        setHtml(document.getElementById('calendar-purchase-summary'), renderPurchaseMonthSummary(model.purchaseSummary));
        setHtml(this.grid, renderCalendarGrid({
            month, today, selectedDay: this.panelView.selectedDay, describeDay: date => this.describeDay(date, model)
        }));
        this.renderStatus(isReading);
        const hasAnyRecord = isReading ? model.summary.hasAnyRecord : model.purchaseSummary.boughtBookCount > 0;
        document.getElementById('calendar-empty').hidden = model.unavailableReason !== null || hasAnyRecord;
        document.getElementById('calendar-review').hidden = !isReading;
        this.renderReview(model);
        this.readingNow.hidden = !isReading || model.inProgress.length === 0;
        setHtml(document.getElementById('reading-now-list'), renderReadingNow(model.inProgress, bookId => this.describeBook(bookId)));
        this.panelView.render(model);
    }

    /**
     * @param {string} date - YYYY-MM-DD
     * @param {CalendarModel} model
     * @returns {import('./calendar-grid-html.js').CalendarDayContent} 「買った本」を出しているときは、件数と濃さが、その日に買った冊数になる
     */
    describeDay(date, model) {
        if (model.subject === RECORD_SUBJECT.bought) {
            const boughtCount = (model.dayPurchases.get(date) ?? []).length;
            return {
                count: boughtCount,
                level: intensityLevel(boughtCount, model.purchaseSummary.maxDayCount),
                label: `${date} 買った本 ${boughtCount}冊`,
                marks: null
            };
        }
        const dayReading = model.dayReadings.get(date) ?? null;
        const count = dayReading === null ? 0 : countBooks(dayReading.read);
        return {
            count,
            level: intensityLevel(count, model.summary.maxDayCount),
            label: `${date} ${count}冊`,
            marks: renderDayMarksOrNull(dayReading, model.unknownReadDays.has(date))
        };
    }

    /**
     * 読み込みの途中であること、控えがないこと、読めなかった理由を出す。知らせることがなければ、隠す。
     * @param {boolean} isReading - 読書の履歴を出しているか。買った本を出しているときは、控えに頼らないので、何も知らせない
     */
    renderStatus(isReading) {
        const status = document.getElementById('calendar-status');
        let message = null;
        if (isReading) {
            message = this.describeUnavailableReasonOrNull() ?? (this.records.log === null ? NO_LOG_MESSAGE : null);
        }
        status.hidden = message === null;
        status.textContent = message ?? '';
    }

    /**
     * 確かめるもの（日付が決まっていない履歴、取り消した履歴、当てはまらなくなった直し）の件数を、一覧を開くボタンにして出す。
     * @param {import('./reading-panel-view.js').PanelSource} model
     */
    renderReview(model) {
        const buttons = [
            { panel: 'pending', count: model.pending.length, label: '❓ 日付が決まっていない履歴' },
            { panel: 'dismissed', count: model.dismissed.length, label: '🚫 取り消した履歴' },
            { panel: 'unmatched', count: model.unmatched.length, label: '⚠️ 当てはまらなくなった直し' }
        ].filter(button => button.count > 0);
        setHtml(document.getElementById('calendar-review'), html`${buttons.map(button =>
            html`<button type="button" class="btn btn-small" data-panel="${button.panel}">${button.label} ${button.count} 件</button>`)}`);
    }

    /**
     * その日の内訳のカードを、マスのすぐ下に出す。件数が 0 の日は、出さない。
     * @param {HTMLElement|null} cell - マウスを載せたマス。マスの外なら null
     */
    showHoverCard(cell) {
        if (cell === null || Number(cell.dataset.count) <= 0) {
            this.hideHoverCard();
            return;
        }
        if (cell.dataset.date === this.hoverDate) {
            return;
        }
        this.hoverDate = cell.dataset.date;
        setHtml(this.hoverCard, this.model.subject === RECORD_SUBJECT.bought
            ? renderPurchaseHoverCard(this.hoverDate, this.model.dayPurchases.get(this.hoverDate).map(book => this.describeBook(book.bookId)))
            : renderHoverCard(this.hoverDate, this.model.dayReadings.get(this.hoverDate), bookId => this.describeBook(bookId)));
        const cellRect = cell.getBoundingClientRect();
        const calendarRect = this.calendar.getBoundingClientRect();
        // 右端のマスで、カードが枠からはみ出さないように、左の位置を抑える
        const maxLeft = Math.max(0, calendarRect.width - HOVERCARD_WIDTH);
        this.hoverCard.style.left = `${Math.min(cellRect.left - calendarRect.left, maxLeft)}px`;
        this.hoverCard.style.top = `${cellRect.bottom - calendarRect.top}px`;
        this.hoverCard.hidden = false;
    }

    /** 内訳のカードを隠す。出していなければ、何もしない。 */
    hideHoverCard() {
        this.hoverDate = null;
        this.hoverCard.hidden = true;
    }
}

export { ReadingCalendarView };
