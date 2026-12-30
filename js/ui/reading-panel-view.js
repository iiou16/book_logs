/**
 * カレンダーの横のパネル。選んだ日の一覧（読書の履歴と、その日に買った本）か、月ごとの確かめるもの
 * （日付が決まっていない履歴、取り消した履歴、当てはまらなくなった直し）を出し、履歴を直す操作を受けて、保存する。
 */
import { StoredDataWriteError } from '../adapters/errors.js';
import { formatDayLabel } from '../domain/calendar-grid.js';
import { InvalidReadingCorrectionError, ReadingDayOutOfPeriodError } from '../domain/errors.js';
import { listPeriodDays, readBookIdOfEntryId } from '../domain/reading-history.js';
import { RECORD_SUBJECT } from '../domain/record-subject.js';
import { getReadingCorrections } from '../domain/user-data.js';
import { correctReadingEntry } from '../usecases/reading-history.js';
import { showMessage } from './dialogs.js';
import { setHtml } from './html.js';
import { OPENED_LABEL } from './reading-calendar-html.js';
import { renderEntryItem, renderPanel, renderPurchaseItem, renderUnmatchedItem } from './reading-panel-html.js';

/** 直しを保存できなかったことを表す例外。理由を、パネルに出す */
const CORRECTION_ERRORS = [ReadingDayOutOfPeriodError, InvalidReadingCorrectionError, StoredDataWriteError];
/** 履歴を直すボタンの data-action と、その操作で変える項目 */
const CHANGES_BY_ACTION = Object.freeze({
    'mark-finished': { finished: true },
    'unmark-finished': { finished: false },
    dismiss: { dismissed: true },
    restore: { dismissed: false }
});

/**
 * パネルに出しているもの。
 * @typedef {{kind: 'day', date: string}|{kind: 'pending'}|{kind: 'dismissed'}|{kind: 'unmatched'}} PanelMode
 */

/**
 * パネルが描くのに使う、カレンダーのデータ。
 * @typedef {Object} PanelSource
 * @property {string} subject - カレンダーに出している記録の種類（RECORD_SUBJECT のどれか）
 * @property {ReadonlyMap<string, import('../domain/reading-calendar.js').DayReading>} dayReadings - 日ごとの内訳
 * @property {ReadonlyMap<string, readonly import('../domain/book.js').BookRecord[]>} dayPurchases - 日ごとの、買った本
 * @property {ReadonlySet<string>} unknownReadDays - どの本かが分からない、読んだ日
 * @property {import('../domain/reading-history.js').ReadingEntry[]} pending - 表示している月の、日付が決まっていない履歴
 * @property {import('../domain/reading-history.js').ReadingEntry[]} dismissed - 表示している月の、取り消した履歴
 * @property {{entryId: string, correction: import('../domain/reading-corrections.js').ReadingCorrection}[]} unmatched - 当てはまらなくなった直し
 * @property {string|null} unavailableReason - 履歴を読めていない理由（読み込みの途中か、読めなかった）。読めていれば null。
 *     「買った本」を出しているときは、履歴に頼らないので、いつも null
 */

/**
 * パネルが、ほかの部品から受け取るもの。
 * @typedef {Object} ReadingPanelViewDependencies
 * @property {import('../usecases/library-session.js').LibrarySession} session - 直しを読み、保存する
 * @property {function(Date): string} toLocalDay - 履歴を組み立てたときと同じ、日付への変換
 * @property {function(): Date} getNow - 今の時刻を返す。直した日時に使う
 * @property {function(string): import('./reading-calendar-html.js').BookDescription} describeBook - 本の ID から、画面に出す説明を返す
 * @property {function(string): void} onShowBook - 本を押したときに、本の ID で呼ぶ
 * @property {function(): void} onChanged - パネルに出すものか、保存できなかった理由が変わったときに呼ぶ。呼ばれた側が、全体を描き直す
 */

class ReadingPanelView {
    /** @param {ReadingPanelViewDependencies} dependencies */
    constructor(dependencies) {
        Object.assign(this, dependencies);
        this.panel = document.getElementById('calendar-panel');
        /** @type {PanelMode|null} 出しているもの。閉じていれば null */
        this.mode = null;
        /** @type {string|null} 直しを保存できなかった理由 */
        this.errorMessage = null;
        /** @type {Map<string, import('../domain/reading-history.js').ReadingEntry>} 今出している履歴。操作されたときに、履歴の ID から引く */
        this.shownEntries = new Map();
    }

    /** @returns {string|null} 選んでいる日付。日の一覧を出していなければ null */
    get selectedDay() {
        return this.mode !== null && this.mode.kind === 'day' ? this.mode.date : null;
    }

    /** パネルの中の操作の処理を登録する。起動時に 1 度だけ呼ぶ。 */
    bindControls() {
        this.panel.addEventListener('click', event => {
            const button = event.target.closest('button[data-action]');
            if (button !== null) {
                this.handleAction(button.dataset.action, button);
            }
        });
        this.panel.addEventListener('change', event => {
            if (event.target.matches('select[data-action="set-day"]')) {
                // 空の値は、決まりで決めた日付に戻すことを表す
                this.correct(event.target, { day: event.target.value === '' ? null : event.target.value });
            }
        });
        this.panel.addEventListener('keydown', event => {
            if (event.key === 'Escape') {
                event.stopPropagation();
                this.close();
            }
        });
    }

    /**
     * パネルを開き、閉じるボタンに、キーボードの操作の起点を移す。
     * @param {PanelMode} mode
     */
    open(mode) {
        this.mode = mode;
        this.errorMessage = null;
        this.onChanged();
        this.panel.querySelector('[data-action="close-panel"]').focus();
    }

    /** パネルを閉じる。閉じているときは、何もしない。 */
    close() {
        if (this.mode === null) {
            return;
        }
        this.mode = null;
        this.errorMessage = null;
        this.onChanged();
    }

    /**
     * パネルを描き直す。閉じていれば、隠す。
     * @param {PanelSource} source
     */
    render(source) {
        this.panel.hidden = this.mode === null;
        if (this.mode === null) {
            return;
        }
        const focused = this.panel.contains(document.activeElement) ? document.activeElement : null;
        const focusedEntryId = focused?.closest('[data-entry-id]')?.dataset.entryId ?? null;
        this.shownEntries = new Map();
        const described = this.describeContent(source);
        // 履歴を読めていないときに、「記録はありません」と言い切らない。買った本は、履歴に頼らないので、そのまま出す
        const content = source.unavailableReason === null
            ? described : { ...described, emptyText: source.unavailableReason, sections: [] };
        this.panel.setAttribute('aria-label', content.title);
        setHtml(this.panel, renderPanel({ ...content, errorMessage: this.errorMessage }));
        if (focused !== null) {
            this.restoreFocus(focusedEntryId);
        }
        this.panel.querySelectorAll('select[data-action="set-day"]').forEach(select => {
            select.value = select.dataset.value;
        });
    }

    /**
     * 描き直す前に操作していた履歴の項目へ、キーボードの操作の起点を戻す。項目がなくなっていれば、閉じるボタンへ移す。
     * 描き直すと、操作していた要素がなくなり、起点がパネルの外へ出て、Esc キーで閉じられなくなるためである。
     * @param {string|null} entryId - 操作していた履歴の ID。履歴の項目の中にいなかったときは null
     */
    restoreFocus(entryId) {
        const item = entryId === null ? undefined
            : [...this.panel.querySelectorAll('[data-entry-id]')].find(element => element.dataset.entryId === entryId);
        const target = item?.querySelector('button, select') ?? this.panel.querySelector('[data-action="close-panel"]');
        target.focus();
    }

    /**
     * @param {PanelSource} source
     * @returns {import('./reading-panel-html.js').PanelContent} 今の種類のパネルに出すもの。出す履歴を、shownEntries に控える
     * @throws {Error} パネルの種類が、決めた 4 つのどれでもないとき
     */
    describeContent(source) {
        const items = (entries, isDismissed) => entries.map(entry => this.renderEntry(entry, isDismissed));
        if (this.mode.kind === 'day') {
            const { date } = this.mode;
            const purchased = (source.dayPurchases.get(date) ?? []).map(book => renderPurchaseItem(this.describeBook(book.bookId)));
            if (source.subject === RECORD_SUBJECT.bought) {
                return {
                    title: `${formatDayLabel(date)}に買った本`, emptyText: 'この日に買った本はありません',
                    sections: [{ heading: null, items: purchased }], supplements: []
                };
            }
            const dayReading = source.dayReadings.get(date) ?? { read: [], opened: [], pending: [] };
            return {
                title: `${formatDayLabel(date)}の読書`,
                emptyText: source.unknownReadDays.has(date)
                    ? 'この日は、読んだ日です。どの本を読んだかは、分かりません' : 'この日の記録はありません',
                sections: [
                    { heading: null, items: items(dayReading.read, false) },
                    { heading: OPENED_LABEL, items: items(dayReading.opened, false) },
                    { heading: '日付が決まっていない履歴（この日かもしれない）', items: items(dayReading.pending, false) }
                ],
                supplements: [{ heading: '🛒 この日に買った本', items: purchased }]
            };
        }
        if (this.mode.kind === 'pending') {
            return {
                title: '日付が決まっていない履歴', emptyText: 'この月に、日付が決まっていない履歴はありません',
                sections: [{ heading: null, items: items(source.pending, false) }], supplements: []
            };
        }
        if (this.mode.kind === 'dismissed') {
            return {
                title: '取り消した履歴', emptyText: 'この月に、取り消した履歴はありません',
                sections: [{ heading: null, items: items(source.dismissed, true) }], supplements: []
            };
        }
        if (this.mode.kind === 'unmatched') {
            return {
                title: '当てはまらなくなった直し', emptyText: '当てはまらなくなった直しはありません',
                sections: [{
                    heading: null,
                    items: source.unmatched.map(unmatched =>
                        renderUnmatchedItem(unmatched, this.describeBook(readBookIdOfEntryId(unmatched.entryId))))
                }],
                supplements: []
            };
        }
        throw new Error(`パネルに出すものの種類を、知りません: ${this.mode.kind}`);
    }

    /**
     * @param {import('../domain/reading-history.js').ReadingEntry} entry
     * @param {boolean} isDismissed
     * @returns {import('./html.js').SafeHtml}
     */
    renderEntry(entry, isDismissed) {
        this.shownEntries.set(entry.entryId, entry);
        return renderEntryItem({
            entry,
            book: this.describeBook(entry.asin),
            periodDays: listPeriodDays(entry.periodStartedAt, entry.periodEndedAt, this.toLocalDay),
            isCorrected: Object.hasOwn(getReadingCorrections(this.session.userData), entry.entryId),
            isDismissed
        });
    }

    /**
     * @param {string} action - 押されたボタンの data-action
     * @param {HTMLElement} button
     * @throws {Error} action が、パネルの置いている操作のどれでもないとき。直す操作で、操作された履歴を、今出している履歴の中に見つけられないとき
     * @throws {import('../domain/errors.js').BookNotFoundError} 本を開く操作で、その本が蔵書にないとき
     */
    handleAction(action, button) {
        if (action === 'close-panel') {
            this.close();
        } else if (action === 'open-book') {
            this.onShowBook(button.dataset.bookId);
        } else if (action === 'remove-correction') {
            const { entryId } = button.closest('[data-entry-id]').dataset;
            this.save(() => this.session.removeReadingCorrection(entryId));
        } else if (Object.hasOwn(CHANGES_BY_ACTION, action)) {
            this.correct(button, CHANGES_BY_ACTION[action]);
        } else {
            // 知らない操作を、何も変えない直しとして保存すると、中身のない直しが、利用者のデータに残る
            throw new Error(`パネルに、知らない操作のボタンがあります: ${action}`);
        }
    }

    /**
     * 操作された要素のある履歴を、直して保存する。
     * @param {HTMLElement} control - 履歴の項目の中の、操作された要素
     * @param {{day?: string|null, finished?: boolean, dismissed?: boolean}} changes
     * @returns {Promise<void>} 拒否する場合は save と同じ
     * @throws {Error} 操作された履歴を、今出している履歴の中に見つけられないとき
     */
    correct(control, changes) {
        const { entryId } = control.closest('[data-entry-id]').dataset;
        const entry = this.shownEntries.get(entryId);
        if (entry === undefined) {
            throw new Error(`操作された履歴を、パネルに出している履歴の中に見つけられません: ${entryId}`);
        }
        return this.save(() => correctReadingEntry(this.session, entry, changes, { updatedAt: this.getNow(), toLocalDay: this.toLocalDay }));
    }

    /**
     * 直しを保存する。保存できたら、セッションの知らせを通じて、カレンダーが描き直される。
     * @param {function(): Promise<void>} saveChange
     * @returns {Promise<void>} 直しが受け付けられないか、保存を断られたときは、理由をパネルに出して終わる。保存の結果を待つ間に、
     *     パネルを閉じるか、別の一覧に変えていたときは、理由を、ダイアログで知らせる。それ以外の失敗は、その例外で拒否する
     */
    async save(saveChange) {
        const modeAtSave = this.mode;
        this.errorMessage = null;
        try {
            await saveChange();
        } catch (error) {
            if (!CORRECTION_ERRORS.some(errorClass => error instanceof errorClass)) {
                throw error;
            }
            const message = `直しを保存できませんでした: ${error.message}`;
            if (this.mode !== modeAtSave) {
                // 直したときのパネルは、もう出ていない。パネルに出すと、見えないか、別の日の履歴の失敗に見える
                showMessage(message);
                return;
            }
            this.errorMessage = message;
            // 選択欄を、保存されている値に戻すためにも、描き直す
            this.onChanged();
        }
    }
}

export { ReadingPanelView };
