/**
 * 読書の履歴か、買った本を集計して、振り返る画面。集計する期間（年か、全期間）は、URL の `?year=` に、集計する記録の種類は、`?records=` に持つ。
 * 履歴を直す操作は置かない。確かめるものが残っていることを知らせて、カレンダーへ送る。
 * 買った本は、蔵書の本の購入日から集計するので、読書の控えを読めなくても出せる（積読だけは、読書の履歴を使う）。
 */
import { DataFileReadError, KindleFileFormatError } from '../adapters/errors.js';
import { monthOfDate } from '../domain/calendar-grid.js';
import { RECORD_SUBJECT } from '../domain/record-subject.js';
import { findSessionTitleOrNull } from '../domain/session-history.js';
import { clampYear, parseYearParam } from '../domain/summary-params.js';
import { summarizePurchases } from '../usecases/purchase-summary.js';
import { assembleReadingHistoryWithoutLog } from '../usecases/reading-history.js';
import { summarizeReading } from '../usecases/reading-summary.js';
import { html, setHtml } from './html.js';
import { renderPurchaseSummary } from './purchase-summary-html.js';
import { formatMissingBookTitle } from './reading-calendar-html.js';
import { renderReadingSummary, renderReview } from './reading-summary-html.js';
import { RecordSubjectToggle } from './record-subject-toggle.js';
import { readUrlParam, writeUrlParam } from './url-params.js';

const YEAR_PARAM = 'year';
const LOADING_MESSAGE = '⏳ 読書の履歴を読み込んでいます…';
const NO_LOG_BACKLOG_CAVEAT = 'ℹ️ 読書の記録を、まだ取得していないので、Kindle の読書の状態だけで数えています';
const NO_LOG_MESSAGE = 'ℹ️ 読書の記録を、まだ取得していません。蔵書のタブの「📖 読書の記録を今すぐ取得」で取得すると、ここに集計が出ます';

/** 控えや、本の一覧のファイルを読めなかったときの例外。読めない理由をメッセージに持つ */
const UNREADABLE_FILE_ERRORS = [DataFileReadError, KindleFileFormatError];

/**
 * サマリーが、ほかの部品から受け取るもの。
 * @typedef {Object} ReadingSummaryViewDependencies
 * @property {import('../usecases/library-session.js').LibrarySession} session - 蔵書、本棚、直しを読む
 * @property {function(): Promise<import('../usecases/reading-history.js').ReadingLog|null>} fetchReadingLogOrNull -
 *     控えを読む。控えのフォルダがなければ null。読めないファイルがあれば DataFileReadError で拒否する
 * @property {function(import('../usecases/reading-history.js').ReadingLog):
 *     Promise<import('../domain/reading-corrections.js').CorrectedReadingHistory>} assembleReadingHistory -
 *     読んだ控えから、履歴を組み立てて、直しを重ねる。本の一覧を読めなければ DataFileReadError か KindleFileFormatError で拒否する
 * @property {function(string): {seriesId: string, seriesName: string}|null} findSeriesOfBookOrNull -
 *     本の ID から、その本が入るシリーズを返す。シリーズに入っていなければ null
 * @property {function(import('../domain/calendar-grid.js').YearMonth|null): void} onOpenCalendar -
 *     カレンダーへの入口を押したときに、開く月で呼ぶ。月を決めない入口なら null
 * @property {function(Date): string} toLocalDay - 日時を、この PC の時刻での日付にする。履歴を組み立てるときと同じものを渡す
 * @property {function(): Date} getNow - 今の時刻を返す。「今日」を決めるのに使う
 */

/**
 * 読んだ履歴。
 * @typedef {Object} LoadedRecords
 * @property {boolean} isLoaded - 1 度でも読み終えたか
 * @property {import('../usecases/reading-history.js').ReadingLog|null} log - 読んだ控え。控えのフォルダがないときと、読めなかったときは null
 * @property {import('../domain/reading-corrections.js').CorrectedReadingHistory|null} history - 組み立てた履歴。
 *     読み終える前と、組み立てられなかったときは null
 * @property {string|null} problem - 控えの読み込みか、履歴の組み立てに失敗した理由。失敗していなければ null
 */

class ReadingSummaryView {
    /** @param {ReadingSummaryViewDependencies} dependencies */
    constructor(dependencies) {
        Object.assign(this, dependencies);
        this.root = document.getElementById('summary');
        this.yearSelect = document.getElementById('summary-year');
        this.prevButton = document.getElementById('summary-prev-year');
        this.nextButton = document.getElementById('summary-next-year');
        this.allTimeButton = document.getElementById('summary-all-time');
        this.subjectToggle = new RecordSubjectToggle({
            element: document.getElementById('summary-subject'), onChanged: () => this.resetGranularityAndRender()
        });
        /** @type {LoadedRecords} */
        this.records = { isLoaded: false, log: null, history: null, problem: null };
        /** 読み込みを始めた回数。後から始めた読み込みの結果を、先に始めた読み込みの結果で書きつぶさないために数える */
        this.loadCount = 0;
        /** @type {string|null} 利用者が選んだ、推移のまとめ方。選んでいなければ null で、期間に合わせた既定にする */
        this.granularity = null;
        /** @type {number|null} 前の年・次の年の移動の、基準の年。決まらないうちは null */
        this.displayYear = null;
    }

    /** 集計する記録の種類と期間の切り替え、推移のまとめ方の切り替え、カレンダーへの入口の操作を登録する。起動時に 1 度だけ呼ぶ。 */
    bindControls() {
        this.subjectToggle.bindControls();
        this.prevButton.addEventListener('click', () => this.selectYear(clampYear(this.displayYear - 1)));
        this.nextButton.addEventListener('click', () => this.selectYear(clampYear(this.displayYear + 1)));
        this.yearSelect.addEventListener('change', () => this.selectYear(Number(this.yearSelect.value)));
        this.allTimeButton.addEventListener('click', () => this.selectYear(null));
        this.root.addEventListener('click', event => {
            const button = event.target.closest('button[data-action]');
            if (button === null) {
                return;
            }
            if (button.dataset.action === 'set-granularity') {
                this.granularity = button.dataset.granularity;
                this.render();
            } else if (button.dataset.action === 'open-calendar') {
                this.onOpenCalendar(button.dataset.month === '' ? null : monthOfDate(`${button.dataset.month}-01`));
            }
        });
    }

    /**
     * サマリーの画面を出したときに呼ぶ。今あるデータで描いてから、控えを読み直し、履歴を組み立て直して、描き直す。
     * @returns {Promise<void>} 控えや本の一覧を読めないときは、読めなかったことを画面に出して終わる。
     *     それ以外の失敗は、失敗したことを画面に出したうえで、その例外で拒否する
     */
    async show() {
        this.render();
        this.loadCount += 1;
        const loadNumber = this.loadCount;
        let records;
        let unexpectedError = null;
        try {
            const log = await this.fetchReadingLogOrNull();
            const history = log === null
                ? assembleReadingHistoryWithoutLog(this.session, this.toLocalDay) : await this.assembleReadingHistory(log);
            records = { isLoaded: true, log, history, problem: null };
        } catch (error) {
            // どの失敗でも、読み込みの途中の表示や、前の集計を残さないように、失敗したことを出す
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

    /** @returns {number|null} URL にある年。値がないか、読めない値のときは null（全期間） */
    currentYear() {
        return parseYearParam(readUrlParam(YEAR_PARAM));
    }

    /**
     * 集計する期間を変える。推移のまとめ方は、期間に合わせた既定に戻す。
     * @param {number|null} year - 年。全期間なら null
     */
    selectYear(year) {
        writeUrlParam(YEAR_PARAM, year === null ? null : String(year), { addHistory: false });
        this.resetGranularityAndRender();
    }

    /** 推移のまとめ方を、期間に合わせた既定に戻して、描き直す。期間か、集計する記録の種類を変えたときに呼ぶ。 */
    resetGranularityAndRender() {
        this.granularity = null;
        this.render();
    }

    /**
     * @param {string} bookId
     * @returns {{title: string, series: {id: string, title: string}|null}} 集計に使う、本の題名とシリーズ。蔵書にない本は、題名の代わりの文
     */
    describeBook(bookId) {
        const book = this.session.books.find(candidate => candidate.bookId === bookId);
        const series = this.findSeriesOfBookOrNull(bookId);
        const importedTitle = book !== undefined || this.records.log === null
            ? null : findSessionTitleOrNull(this.records.log.sessionImports, bookId);
        return {
            title: book === undefined ? formatMissingBookTitle(bookId, importedTitle) : book.title,
            series: series === null ? null : { id: series.seriesId, title: series.seriesName }
        };
    }

    /**
     * @param {number|null} year
     * @returns {import('../usecases/reading-summary.js').ReadingSummary|null} 集計。履歴を読めていないとき（読み込みの途中と、読めなかったとき）は null
     */
    summarizeOrNull(year) {
        if (this.records.history === null) {
            return null;
        }
        return summarizeReading(this.records, this.describeLibrary(), { year, today: this.toLocalDay(this.getNow()), toLocalDay: this.toLocalDay });
    }

    /** @returns {import('../usecases/reading-summary.js').ReadingSummaryLibrary} 集計に使う、今の本棚と、本の題名とシリーズの引き方 */
    describeLibrary() {
        return { bookshelves: this.session.userData.bookshelves, describeBook: bookId => this.describeBook(bookId) };
    }

    /** 画面の全体を、今のデータで描き直す。 */
    render() {
        const year = this.currentYear();
        // 履歴を読み終えたかを、要素に残す。読み終える前の、空の画面と見分けられるようにする
        this.root.dataset.loaded = String(this.records.isLoaded);
        this.subjectToggle.render();
        if (this.subjectToggle.subject === RECORD_SUBJECT.bought) {
            this.renderPurchases(year);
        } else {
            this.renderReading(year);
        }
    }

    /**
     * 読書の履歴の集計を描く。
     * @param {number|null} year - 選んでいる年。全期間なら null
     */
    renderReading(year) {
        const reading = this.summarizeOrNull(year);
        this.renderPeriod(year, reading);
        this.renderStatus(this.describeUnavailableReasonOrNull() ?? (this.records.log === null ? NO_LOG_MESSAGE : null));
        setHtml(document.getElementById('summary-review'), reading === null ? html`` : renderReview(reading.figures));
        // 本ごとの記録がなくても、読書インサイトの読んだ日があれば、読んだ日数とヒートマップを出す
        const hasRecord = reading !== null && (reading.summary.overview.totalCount > 0 || reading.figures.readDayCount > 0);
        // 控えがないときは、まだ取得していないことを出しているので、重ねて出さない
        const emptyText = reading === null || hasRecord || this.records.log === null ? null : 'この期間の読書の記録はありません';
        this.renderContent(emptyText, hasRecord
            ? renderReadingSummary(reading, { year, granularity: this.granularity, bookshelves: this.session.userData.bookshelves })
            : null);
    }

    /**
     * 買った本の集計を描く。蔵書の本から集計するので、読書の履歴を読めていなくても出す。積読だけは、履歴を読めていなければ、その理由を出す。
     * @param {number|null} year - 選んでいる年。全期間なら null
     */
    renderPurchases(year) {
        const purchase = summarizePurchases(
            { books: this.session.books, history: this.records.history }, this.describeLibrary(), { year, toLocalDay: this.toLocalDay }
        );
        this.renderPeriod(year, purchase);
        this.renderStatus(null);
        setHtml(document.getElementById('summary-review'), html``);
        if (purchase.summary.overview.totalCount === 0) {
            const undatedNote = purchase.undatedBookCount === 0 ? '' : `（購入日の分からない本が ${purchase.undatedBookCount} 冊あります）`;
            this.renderContent(`この期間に買った本はありません${undatedNote}`, null);
            return;
        }
        const unavailableReason = this.describeUnavailableReasonOrNull();
        const caveat = unavailableReason === null && this.records.log === null ? NO_LOG_BACKLOG_CAVEAT : null;
        this.renderContent(null, renderPurchaseSummary(purchase, {
            year, granularity: this.granularity, bookshelves: this.session.userData.bookshelves,
            backlogNotice: { unavailableReason, caveat }
        }));
    }

    /**
     * 記録がないことの知らせと、集計のまとまりを、出すか隠す。
     * @param {string|null} emptyText - 記録がないことを知らせる文。知らせないなら null
     * @param {import('./html.js').SafeHtml|null} contentHtml - 集計のまとまり。出さないなら null
     */
    renderContent(emptyText, contentHtml) {
        const empty = document.getElementById('summary-empty');
        empty.hidden = emptyText === null;
        empty.textContent = emptyText ?? '';
        const content = document.getElementById('summary-content');
        content.hidden = contentHtml === null;
        if (contentHtml !== null) {
            setHtml(content, contentHtml);
        }
    }

    /**
     * @returns {string|null} 読書の履歴を出せない理由（読み込みの途中か、読み込みや組み立てに失敗した）。出せるときは null。
     *     控えがまだないときは、空の履歴を出せるので、null
     */
    describeUnavailableReasonOrNull() {
        if (!this.records.isLoaded) {
            return LOADING_MESSAGE;
        }
        return this.records.problem === null ? null : `⚠️ 読書の履歴を組み立てられません: ${this.records.problem}`;
    }

    /**
     * 期間の切り替えを、今の期間と、選べる年に合わせる。
     * @param {number|null} year - 選んでいる年。全期間なら null
     * @param {{availableYears: number[], heatmapYear: number|null}|null} reading - 集計が決めた、選べる年と、ヒートマップの年。
     *     集計できていなければ null
     */
    renderPeriod(year, reading) {
        const availableYears = reading === null ? [] : reading.availableYears;
        // 基準の年は、選んでいる年。全期間なら、ヒートマップの年。決まらないうちは、ない年へ動かないように、移動を押せなくする
        this.displayYear = year ?? (reading === null ? null : reading.heatmapYear);
        this.prevButton.disabled = this.displayYear === null || availableYears.length === 0 || this.displayYear <= availableYears.at(0);
        this.nextButton.disabled = this.displayYear === null || availableYears.length === 0 || this.displayYear >= availableYears.at(-1);
        // URL の年が、選べる年の外でも、選択欄に出して、どの年を集計しているかが分かるようにする
        const years = year === null || availableYears.includes(year) ? availableYears : [...availableYears, year].sort((left, right) => left - right);
        this.yearSelect.replaceChildren(
            Object.assign(new Option('年を選ぶ', ''), { disabled: true }),
            ...years.toReversed().map(candidate => new Option(`${candidate}年`, String(candidate)))
        );
        this.yearSelect.value = year === null ? '' : String(year);
        this.yearSelect.disabled = years.length === 0;
        this.allTimeButton.setAttribute('aria-pressed', String(year === null));
    }

    /**
     * 読み込みの途中であること、控えがないこと、読めなかった理由を出す。
     * @param {string|null} message - 知らせる文。知らせることがなければ null で、欄を隠す
     */
    renderStatus(message) {
        const status = document.getElementById('summary-status');
        status.hidden = message === null;
        status.textContent = message ?? '';
    }
}

export { ReadingSummaryView };
