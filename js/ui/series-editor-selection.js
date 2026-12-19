/**
 * 「シリーズにまとめる」画面を開いている間の、本の選択の状態。
 *
 * どの本を入れる・外すかは、チェックだけで決まる。検索やシリーズ名を変えても変わらない。
 */

/** 検索に当てはまった本を一覧に出す上限。多すぎると選びにくく描画も重くなるため、検索語を絞ってもらう */
const MAX_SEARCH_RESULTS = 100;

class SeriesEditorSelection {
    /**
     * @param {string[]} memberBookIds - シリーズ詳細から開いたときの、そのシリーズの巻の bookId。はじめからチェックが入る。
     *     サイドバーから開いたときは空
     * @param {{seriesManager: import('../domain/series.js').SeriesManager, seriesOverrides: Object<string, Object>}} context -
     *     seriesManager は、蔵書のシリーズを判定し終えたもの。seriesOverrides は、保存されている手動のシリーズ設定
     */
    constructor(memberBookIds, { seriesManager, seriesOverrides }) {
        this.seriesManager = seriesManager;
        this.seriesOverrides = seriesOverrides;
        this.memberBookIds = new Set(memberBookIds);
        /** @type {Map<string, boolean>} bookId ごとのチェックの状態。触れていない本はキーがない */
        this.checkedStates = new Map(memberBookIds.map(bookId => [bookId, true]));
        /** @type {Map<string, string>} bookId ごとの、利用者が巻数欄に入れた値 */
        this.volumeInputs = new Map();
    }

    /**
     * 本にチェックが入っているかを返す。
     * @param {string} bookId
     * @returns {boolean} 一度も触れていない本は、編集中のシリーズの巻なら true、それ以外は false
     */
    isSelected(bookId) {
        return this.checkedStates.get(bookId) === true;
    }

    setSelected(bookId, isChecked) {
        this.checkedStates.set(bookId, isChecked);
    }

    hasSelectedBook() {
        return [...this.checkedStates.values()].includes(true);
    }

    /**
     * 編集中のシリーズの巻のうち、チェックを外した本を返す。
     * @returns {string[]} 「シリーズにしない」にする本の bookId
     */
    getRemovedBookIds() {
        return [...this.memberBookIds].filter(bookId => !this.isSelected(bookId));
    }

    setVolumeInput(bookId, value) {
        this.volumeInputs.set(bookId, value);
    }

    /**
     * 本の巻数欄に入れる値を返す。
     * @param {{bookId: string, title: string}} book
     * @returns {string} 入力済みならその値、なければ手動で設定した巻数、それもなければタイトルから読み取った巻数。
     *     どれもなければ空文字
     */
    getVolumeInputValue(book) {
        if (this.volumeInputs.has(book.bookId)) {
            return this.volumeInputs.get(book.bookId);
        }
        if (Object.hasOwn(this.seriesOverrides, book.bookId) && this.seriesOverrides[book.bookId].excluded !== true) {
            return String(this.seriesOverrides[book.bookId].volumeNumber);
        }
        const { volumeNumber } = this.seriesManager.extractVolumeNumber(book.title);
        return volumeNumber === null ? '' : String(volumeNumber);
    }

    /**
     * 巻数欄の値で本を並べる比較関数。
     * @returns {number} Array.prototype.sort の比較関数の値。巻数が空や数でない本は、巻数のある本より後ろで、互いには同順
     */
    compareByVolume(bookA, bookB) {
        const volumeA = this.seriesManager.parseVolumeInputOrNull(this.getVolumeInputValue(bookA));
        const volumeB = this.seriesManager.parseVolumeInputOrNull(this.getVolumeInputValue(bookB));
        if (volumeA === null || volumeB === null) {
            return (volumeA === null ? 1 : 0) - (volumeB === null ? 1 : 0);
        }
        return volumeA - volumeB;
    }

    /**
     * 一覧に出す本を求める。
     * @param {readonly Object[]} books - 蔵書の本
     * @param {string} searchText - 「本を探す」に入っている文字。タイトルと著者から探す
     * @returns {{books: Object[], isTruncated: boolean}} books は、編集中のシリーズの巻とチェックした本を先に巻数順で、
     *     検索に当てはまる本を後に並べたもの。isTruncated は、検索に当てはまる本を上限で切ったかどうか
     */
    findListedBooks(books, searchText) {
        const query = this.seriesManager.normalizeForId(searchText);
        const pinnedBooks = books.filter(book => this.memberBookIds.has(book.bookId) || this.isSelected(book.bookId));
        const pinnedBookIds = new Set(pinnedBooks.map(book => book.bookId));
        const matchedBooks = query === '' ? [] : books.filter(book =>
            !pinnedBookIds.has(book.bookId)
            && this.seriesManager.normalizeForId(`${book.title} ${book.authors}`).includes(query));
        return {
            books: [
                ...pinnedBooks.sort((bookA, bookB) => this.compareByVolume(bookA, bookB)),
                ...matchedBooks.slice(0, MAX_SEARCH_RESULTS)
            ],
            isTruncated: matchedBooks.length > MAX_SEARCH_RESULTS
        };
    }

    /**
     * 本が今どのシリーズにいるかを、一覧の行に出す文で返す。
     * @param {{bookId: string}} book
     * @returns {string} 「今: シリーズにしない」「今: シリーズなし」「今: <シリーズ名>」のいずれか
     */
    describeCurrentSeries(book) {
        if (Object.hasOwn(this.seriesOverrides, book.bookId) && this.seriesOverrides[book.bookId].excluded === true) {
            return '今: シリーズにしない';
        }
        const series = this.seriesManager.getSeriesByBookId(book.bookId);
        return series === null ? '今: シリーズなし' : `今: ${series.seriesName}`;
    }
}

export { SeriesEditorSelection, MAX_SEARCH_RESULTS };
