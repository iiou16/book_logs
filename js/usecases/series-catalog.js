// 蔵書から判定した、今のシリーズ
/**
 * 蔵書と、そこから判定したシリーズを持ち、蔵書か手動のシリーズ設定が変わるたびに判定し直す。
 * 画面は、シリーズを自分で判定せず、ここから読む。
 */
class SeriesCatalog {
    /**
     * 前提: この蔵書を読む画面より先に作ること。セッションは購読した順に知らせるため、
     * 後から作ると、画面が判定し直す前のシリーズを読む。
     * @param {import('./library-session.js').LibrarySession} session - 蔵書とユーザーデータの状態を持つセッション
     * @param {import('../domain/series.js').SeriesManager} seriesManager - シリーズの判定。判定の結果をここに持たせる
     */
    constructor(session, seriesManager) {
        this.session = session;
        this.seriesManager = seriesManager;
        /** @type {Object[]} シリーズを判定したときの蔵書の本 */
        this.books = [];
        /** @type {Object[]} 判定したシリーズ */
        this.seriesGroups = [];
        /** @type {Map<string, string>} 本の ID から、その本が入るシリーズの ID への対応 */
        this.bookToSeriesMap = new Map();

        this.reload();
        session.subscribe((snapshot, previous) => {
            const seriesInputChanged = snapshot.library !== previous.library
                || snapshot.userData.seriesOverrides !== previous.userData.seriesOverrides;
            if (seriesInputChanged) {
                this.reload();
            }
        });
    }

    /** セッションが持つ最新の蔵書と手動のシリーズ設定で、シリーズを判定し直す。 */
    reload() {
        this.books = this.session.books;
        // SeriesManager は判定の結果を覚えているため、消してから判定し直す
        this.seriesManager.clearCache();
        const { seriesGroups, bookToSeriesMap } = this.seriesManager.detectAndGroupSeries(
            this.books, this.session.userData.seriesOverrides
        );
        this.seriesGroups = seriesGroups;
        this.bookToSeriesMap = bookToSeriesMap;
    }

    /**
     * 指定した ID のシリーズを返す。
     * @param {string} seriesId
     * @returns {Object|null} その ID のシリーズがなければ null
     */
    findSeriesOrNull(seriesId) {
        return this.seriesManager.getSeriesById(seriesId);
    }

    /**
     * 本が入っているシリーズを返す。
     * @param {string} bookId
     * @returns {Object|null} どのシリーズにも入っていなければ null
     */
    findSeriesOfBookOrNull(bookId) {
        const seriesId = this.bookToSeriesMap.get(bookId);
        return seriesId === undefined ? null : this.findSeriesOrNull(seriesId);
    }

    /**
     * 本が入っているシリーズの名前を返す。
     * @param {string} bookId
     * @returns {string|null} どのシリーズにも入っていなければ null
     */
    findSeriesNameOrNull(bookId) {
        const series = this.findSeriesOfBookOrNull(bookId);
        return series === null ? null : series.seriesName;
    }
}

export { SeriesCatalog };
