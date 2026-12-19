import { SeriesManager, InvalidSeriesOverrideError } from './domain/series.js';
import { confirmAction, showMessage } from './ui/dialogs.js';
import { html, setHtml } from './ui/html.js';

// Series Editor - 「シリーズにまとめる」画面
// 自動判定でシリーズにまとまらない本をまとめたり、誤ってまとまった本を外したりする

/**
 * 検索に当てはまった本を一覧に出す上限。多すぎると選びにくく描画も重くなるため、検索語を絞ってもらう。
 */
const SERIES_EDITOR_MAX_SEARCH_RESULTS = 100;

/**
 * 画面を開いている間の選択の状態。どの本を入れる・外すかはチェック（selection）だけで決まる。
 * @typedef {Object} EditorState
 * @property {Set<string>} memberBookIds - シリーズ詳細から開いたときの、そのシリーズの巻の bookId。
 *     サイドバーから開いたときは空。ここにあってチェックの外れた本を「シリーズにしない」にする
 * @property {Map<string, boolean>} selection - bookId ごとのチェックの状態。触れていない本はキーが無い
 * @property {Map<string, string>} volumeInputs - bookId ごとの、利用者が巻数欄に入れた値
 * @property {boolean} isNameEdited - シリーズ名を利用者が決めたか（シリーズ詳細から開いたときは最初から true）。
 *     true の間は検索語をシリーズ名に写さない
 */

/**
 * 「シリーズにまとめる」画面を提供する。
 *
 * 2 つの開き方がある。
 * - 新しくまとめる（サイドバーから）: チェックした本を、入力した名前のシリーズに入れる。
 *   今あるシリーズと同じ名前ならそのシリーズに加わる。今入っている本には手を付けない
 * - シリーズを編集する（シリーズ詳細から）: そのシリーズの巻をチェックした状態で開く。
 *   本を足す・チェックを外して外す（「シリーズにしない」設定にする）・名前を変える、ができる
 *
 * どの本を入れる・外すかはチェックだけで決まり、検索やシリーズ名を変えても変わらない。
 * 保存先は BookLogApp の userData.seriesOverrides。
 */
class SeriesEditor {
    /**
     * @param {BookLogApp} bookshelf - 蔵書・シリーズ判定・ユーザーデータを持つ本棚。初期化済みであること
     */
    constructor(bookshelf) {
        this.bookshelf = bookshelf;
        this.overlay = null;
        this.escapeKeyHandler = null;
        /** @type {EditorState|null} 画面を開いている間だけ持つ選択の状態。閉じている間は null */
        this.state = null;
    }

    /**
     * 画面を開く。すでに開いていれば閉じてから開き直す。
     *
     * @param {string|null} seriesId - 編集するシリーズの ID。null なら新しくまとめる画面として開く
     * @throws {Error} seriesId のシリーズが見つからない場合
     */
    open(seriesId) {
        const series = seriesId === null ? null : this.bookshelf.seriesManager.getSeriesById(seriesId);
        if (seriesId !== null && series === null) {
            throw new Error(`シリーズが見つかりません: ${seriesId}`);
        }

        this.close();
        const isEditingSeries = series !== null;
        const memberBookIds = new Set(isEditingSeries ? series.volumes.map(({ book }) => book.bookId) : []);
        this.state = {
            memberBookIds,
            selection: new Map([...memberBookIds].map(bookId => [bookId, true])),
            volumeInputs: new Map(),
            isNameEdited: isEditingSeries
        };

        this.overlay = this.createOverlay(isEditingSeries);
        document.body.appendChild(this.overlay);
        if (isEditingSeries) {
            this.overlay.querySelector('.series-editor-name').value = series.seriesName;
        }
        this.setupEventListeners();
        this.renderRows();

        // 次の描画までに閉じられると this.overlay は null になるため、開いた画面を変数で持っておく
        const overlay = this.overlay;
        requestAnimationFrame(() => overlay.classList.add('active'));
    }

    /**
     * 画面を閉じる。開いていなければ何もしない。
     */
    close() {
        if (this.escapeKeyHandler !== null) {
            document.removeEventListener('keydown', this.escapeKeyHandler);
            this.escapeKeyHandler = null;
        }
        if (this.overlay !== null) {
            this.overlay.remove();
            this.overlay = null;
        }
        this.state = null;
    }

    /**
     * 画面の骨組みを作る。利用者のデータ（シリーズ名など）は HTML に埋め込まず、あとで DOM で入れる。
     *
     * @param {boolean} isEditingSeries - シリーズ詳細から開いたか。見出しと説明の文を変える
     * @returns {HTMLElement} 画面のオーバーレイ
     */
    createOverlay(isEditingSeries) {
        const overlay = document.createElement('div');
        overlay.className = 'series-editor-overlay';
        setHtml(overlay, html`
            <div class="series-modal series-editor">
                <div class="series-modal-header">
                    <h2 class="series-modal-title"></h2>
                    <button class="series-modal-close series-editor-close">&times;</button>
                </div>
                <div class="series-modal-actions">
                    <label class="series-editor-field">
                        <span>シリーズ名</span>
                        <input type="text" class="series-editor-name" list="series-editor-name-options">
                        <datalist id="series-editor-name-options"></datalist>
                    </label>
                    <label class="series-editor-field">
                        <span>本を探す</span>
                        <input type="search" class="series-editor-search" placeholder="タイトルや著者の一部">
                    </label>
                    <p class="series-editor-help"></p>
                </div>
                <div class="series-modal-body">
                    <div class="series-editor-rows"></div>
                    <p class="series-editor-note"></p>
                </div>
                <div class="series-editor-footer">
                    <button class="btn btn-secondary series-editor-cancel">キャンセル</button>
                    <button class="btn btn-primary series-editor-save">保存</button>
                </div>
            </div>
        `);
        overlay.querySelector('.series-modal-title').textContent =
            isEditingSeries ? '✏️ シリーズを編集' : '📚 シリーズにまとめる';
        overlay.querySelector('.series-editor-help').textContent = isEditingSeries
            ? '本を探してチェックを入れると巻を足せます。チェックを外した本はシリーズから外し、どのシリーズにも入らなくなります。'
            : 'チェックした本を、このシリーズ名でまとめます。今あるシリーズと同じ名前にすると、そのシリーズに加わります。';
        overlay.querySelector('#series-editor-name-options').replaceChildren(
            ...this.bookshelf.seriesGroups.map(series => new Option(series.seriesName))
        );
        return overlay;
    }

    /**
     * 画面の入力・ボタン・ESC キーの処理を登録する。ESC キーの処理は close() で外す。
     */
    setupEventListeners() {
        const nameInput = this.overlay.querySelector('.series-editor-name');
        const searchInput = this.overlay.querySelector('.series-editor-search');

        // シリーズ名を自分で入れるか本を選ぶまでは、検索語をそのままシリーズ名の案にする（同じ語を 2 回打たずに済むように）。
        // 本を選んだあとは、別の題名の本を探し直してもシリーズ名が変わらないように写さない
        searchInput.addEventListener('input', () => {
            if (!this.state.isNameEdited && !this.hasSelectedBook()) {
                nameInput.value = searchInput.value;
            }
            this.renderRows();
        });
        nameInput.addEventListener('input', () => {
            this.state.isNameEdited = true;
        });

        this.overlay.querySelector('.series-editor-close').addEventListener('click', () => this.close());
        this.overlay.querySelector('.series-editor-cancel').addEventListener('click', () => this.close());
        this.overlay.querySelector('.series-editor-save').addEventListener('click', () => this.save());
        this.overlay.addEventListener('click', (event) => {
            if (event.target === this.overlay) {
                this.close();
            }
        });
        this.escapeKeyHandler = (event) => {
            if (event.key === 'Escape') {
                this.close();
            }
        };
        document.addEventListener('keydown', this.escapeKeyHandler);
    }

    /**
     * 本にチェックが入っているかを返す。
     *
     * @param {string} bookId - 調べる本
     * @returns {boolean} チェックが入っていれば true。一度も触れていない本は、編集中のシリーズの巻なら true、それ以外は false
     */
    isSelected(bookId) {
        return this.state.selection.get(bookId) === true;
    }

    /**
     * チェックの入った本が 1 冊でもあるかを返す。
     *
     * @returns {boolean} チェックの入った本があれば true
     */
    hasSelectedBook() {
        return [...this.state.selection.values()].includes(true);
    }

    /**
     * 一覧に出す本を求める。編集中のシリーズの巻とチェックした本を先に巻数順で、検索に当てはまる本を後に並べる。
     *
     * @returns {{books: Object[], isTruncated: boolean}} isTruncated は検索結果を上限で切ったかどうか
     */
    findListedBooks() {
        const seriesManager = this.bookshelf.seriesManager;
        const query = seriesManager.normalizeForId(this.overlay.querySelector('.series-editor-search').value);

        const pinnedBooks = this.bookshelf.books.filter(book =>
            this.state.memberBookIds.has(book.bookId) || this.isSelected(book.bookId));
        const pinnedBookIds = new Set(pinnedBooks.map(book => book.bookId));

        const matchedBooks = query === '' ? [] : this.bookshelf.books.filter(book =>
            !pinnedBookIds.has(book.bookId)
            && seriesManager.normalizeForId(`${book.title} ${book.authors}`).includes(query)
        );

        return {
            books: [
                ...pinnedBooks.sort((bookA, bookB) => this.compareByVolume(bookA, bookB)),
                ...matchedBooks.slice(0, SERIES_EDITOR_MAX_SEARCH_RESULTS)
            ],
            isTruncated: matchedBooks.length > SERIES_EDITOR_MAX_SEARCH_RESULTS
        };
    }

    /**
     * 巻数欄の値で本を並べる比較関数。
     *
     * @param {Object} bookA - 比べる本
     * @param {Object} bookB - 比べる本
     * @returns {number} Array.prototype.sort の比較関数の値。巻数が空や数でない本は、巻数のある本より後ろで、互いには同順
     */
    compareByVolume(bookA, bookB) {
        const seriesManager = this.bookshelf.seriesManager;
        const volumeA = seriesManager.parseVolumeInputOrNull(this.getVolumeInputValue(bookA));
        const volumeB = seriesManager.parseVolumeInputOrNull(this.getVolumeInputValue(bookB));
        if (volumeA === null || volumeB === null) {
            return (volumeA === null ? 1 : 0) - (volumeB === null ? 1 : 0);
        }
        return volumeA - volumeB;
    }

    /**
     * 本の巻数欄に入れる値を返す。入力済みならその値、無ければ手動で設定した巻数、
     * それも無ければタイトルから読み取った巻数を使う。どれも無ければ空文字。
     *
     * @param {Object} book - 一覧の本
     * @returns {string} 巻数欄の値
     */
    getVolumeInputValue(book) {
        if (this.state.volumeInputs.has(book.bookId)) {
            return this.state.volumeInputs.get(book.bookId);
        }
        const seriesOverrides = this.bookshelf.userData.seriesOverrides;
        if (Object.hasOwn(seriesOverrides, book.bookId) && seriesOverrides[book.bookId].excluded !== true) {
            return String(seriesOverrides[book.bookId].volumeNumber);
        }
        const { volumeNumber } = this.bookshelf.seriesManager.extractVolumeNumber(book.title);
        return volumeNumber === null ? '' : String(volumeNumber);
    }

    /**
     * 本が今どのシリーズにいるかを、一覧の行に出す文で返す。
     *
     * @param {Object} book - 一覧の本
     * @returns {string} 「今: シリーズにしない」「今: シリーズなし」「今: <シリーズ名>」のいずれか
     */
    describeCurrentSeries(book) {
        const seriesOverrides = this.bookshelf.userData.seriesOverrides;
        if (Object.hasOwn(seriesOverrides, book.bookId) && seriesOverrides[book.bookId].excluded === true) {
            return '今: シリーズにしない';
        }
        const series = this.bookshelf.seriesManager.getSeriesByBookId(book.bookId);
        return series === null ? '今: シリーズなし' : `今: ${series.seriesName}`;
    }

    /**
     * 本の一覧を描き直す。画面を開いたときと、検索語が変わったときに呼ぶ。
     */
    renderRows() {
        const { books, isTruncated } = this.findListedBooks();

        this.overlay.querySelector('.series-editor-rows').replaceChildren(
            ...books.map(book => this.createRow(book))
        );
        let note = '';
        if (isTruncated) {
            note = `検索に当てはまる本が多いため、先頭の ${SERIES_EDITOR_MAX_SEARCH_RESULTS} 冊だけを出しています。検索語を絞ってください。`;
        } else if (books.length === 0) {
            note = '「本を探す」にタイトルや著者の一部を入れてください。';
        }
        this.overlay.querySelector('.series-editor-note').textContent = note;
    }

    /**
     * 一覧の 1 行（チェック・タイトル・今のシリーズ・巻数欄）を作る。
     */
    createRow(book) {
        const row = document.createElement('div');
        row.className = 'series-editor-row';
        setHtml(row, html`
            <label class="series-editor-row-main">
                <input type="checkbox" class="series-editor-check">
                <span class="series-editor-row-text">
                    <span class="series-editor-row-title"></span>
                    <span class="series-editor-row-meta"></span>
                </span>
            </label>
            <label class="series-editor-row-volume">
                <input type="text" inputmode="numeric" class="series-editor-volume">
                <span>巻</span>
            </label>
        `);
        row.querySelector('.series-editor-row-title').textContent = book.title;
        row.querySelector('.series-editor-row-meta').textContent =
            `${book.authors} ／ ${this.describeCurrentSeries(book)}`;

        const checkbox = row.querySelector('.series-editor-check');
        checkbox.checked = this.isSelected(book.bookId);
        checkbox.addEventListener('change', () => this.state.selection.set(book.bookId, checkbox.checked));

        const volumeInput = row.querySelector('.series-editor-volume');
        volumeInput.value = this.getVolumeInputValue(book);
        volumeInput.addEventListener('input', () => this.state.volumeInputs.set(book.bookId, volumeInput.value));
        return row;
    }

    /**
     * 画面での選択を保存し、本棚を描き直して画面を閉じる。
     * 入力に誤りがあるか、確認で取りやめた場合は保存せず画面を開いたままにする。
     */
    async save() {
        const checkedBooks = this.bookshelf.books.filter(book => this.isSelected(book.bookId));
        const removedBookIds = [...this.state.memberBookIds].filter(bookId => !this.isSelected(bookId));
        if (checkedBooks.length === 0 && removedBookIds.length === 0) {
            showMessage('📚 シリーズに入れる本にチェックを入れてください');
            return;
        }

        const request = {
            seriesName: this.overlay.querySelector('.series-editor-name').value,
            checkedVolumes: checkedBooks.map(book => ({
                bookId: book.bookId,
                title: book.title,
                volumeInput: this.getVolumeInputValue(book)
            })),
            removedBookIds
        };
        let changes;
        try {
            changes = this.bookshelf.seriesManager.planSeriesAssignment(request);
        } catch (error) {
            if (!(error instanceof InvalidSeriesOverrideError)) {
                throw error;
            }
            showMessage(`📚 ${error.message}`);
            return;
        }

        const seriesOverrides = { ...this.bookshelf.userData.seriesOverrides, ...changes };
        const removedBookIdSet = new Set(removedBookIds);
        const currentSeriesBookIds = [...this.bookshelf.bookToSeriesMap.keys()];
        const keptBookIds = [
            ...checkedBooks.map(book => book.bookId),
            ...currentSeriesBookIds.filter(bookId => !removedBookIdSet.has(bookId))
        ];
        if (!this.confirmIfNotGrouped(keptBookIds, seriesOverrides)) {
            return;
        }

        await this.bookshelf.session.setSeriesOverrides(seriesOverrides);
        this.bookshelf.refreshBookList();
        this.bookshelf.updateStats();
        this.close();
    }

    /**
     * シリーズに入っているはずの本が、保存後の設定でシリーズにまとまらなくなる（同じシリーズの本が 1 冊だけになる）
     * 場合に、保存してよいかを確かめる。
     *
     * チェックした本に加えて、今シリーズに入っている本も見る。別のシリーズへ移した本の元のシリーズが
     * 1 冊だけ残る場合も、利用者が気付かないうちにシリーズが無くなるため。
     *
     * @param {string[]} keptBookIds - シリーズに入っているはずの本の bookId。チェックした本と、
     *     今シリーズに入っている本のうち外すと選んでいない本
     * @param {Object<string, SeriesOverride>} seriesOverrides - 保存しようとしている手動のシリーズ設定全体
     * @returns {boolean} 保存してよければ true。まとまらなくなる本が無いときも true
     */
    confirmIfNotGrouped(keptBookIds, seriesOverrides) {
        // 本棚の SeriesManager は判定結果を持っていて本棚の表示に使うため、保存前の試算は別のインスタンスで行い、
        // 取りやめたときに本棚のシリーズが変わらないようにする
        const { bookToSeriesMap } = new SeriesManager().detectAndGroupSeries(this.bookshelf.books, seriesOverrides);
        if (keptBookIds.every(bookId => bookToSeriesMap.has(bookId))) {
            return true;
        }
        return confirmAction('📚 同じシリーズの本が 1 冊だけなので、シリーズとしてまとめて表示されません。このまま保存しますか？');
    }
}

export { SeriesEditor };
