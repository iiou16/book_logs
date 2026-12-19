/**
 * 「シリーズにまとめる」画面。自動判定でシリーズにまとまらない本をまとめたり、誤ってまとまった本を外したりする。
 *
 * 2 つの開き方がある。
 * - 新しくまとめる（サイドバーから）: チェックした本を、入力した名前のシリーズに入れる。
 *   今あるシリーズと同じ名前ならそのシリーズに加わる。今入っている本には手を付けない
 * - シリーズを編集する（シリーズ詳細から）: そのシリーズの巻をチェックした状態で開く。
 *   本を足す・チェックを外して外す（「シリーズにしない」設定にする）・名前を変える、ができる
 */
import { SeriesNotFoundError } from '../domain/errors.js';
import { InvalidSeriesOverrideError, SeriesManager } from '../domain/series.js';
import { confirmAction, showMessage } from './dialogs.js';
import { html, setHtml } from './html.js';
import { MAX_SEARCH_RESULTS, SeriesEditorSelection } from './series-editor-selection.js';

const TITLES = { edit: '✏️ シリーズを編集', create: '📚 シリーズにまとめる' };
const HELP_TEXTS = {
    edit: '本を探してチェックを入れると巻を足せます。チェックを外した本はシリーズから外し、どのシリーズにも入らなくなります。',
    create: 'チェックした本を、このシリーズ名でまとめます。今あるシリーズと同じ名前にすると、そのシリーズに加わります。'
};

/**
 * 「シリーズにまとめる」画面が、ほかの部品から受け取るもの。
 * @typedef {Object} SeriesEditorViewDependencies
 * @property {import('../usecases/library-session.js').LibrarySession} session - 蔵書と手動のシリーズ設定を読み、設定を保存する
 * @property {SeriesManager} seriesManager - 蔵書のシリーズを判定し終えたもの。巻数の読み取りと、シリーズを引くのに使う
 * @property {function(): {seriesGroups: readonly Object[], bookToSeriesMap: Map<string, string>}} getSeriesView -
 *     今の蔵書から判定したシリーズと、本の ID からシリーズの ID を引く対応を返す
 * @property {function(): void} onSaved - 保存した後に呼ぶ処理
 */

class SeriesEditorView {
    /**
     * @param {SeriesEditorViewDependencies} dependencies
     */
    constructor(dependencies) {
        Object.assign(this, dependencies);
        this.overlay = null;
        this.escapeKeyHandler = null;
        /** @type {SeriesEditorSelection|null} 画面を開いている間だけ持つ、本の選択の状態 */
        this.selection = null;
        /** シリーズ名を利用者が決めたか。true の間は、検索語をシリーズ名に写さない */
        this.isNameEdited = false;
    }

    /**
     * 画面を開く。すでに開いていれば閉じてから開き直す。
     * @param {string|null} seriesId - 編集するシリーズの ID。null なら新しくまとめる画面として開く
     * @throws {SeriesNotFoundError} seriesId のシリーズが見つからない場合
     */
    open(seriesId) {
        const series = seriesId === null ? null : this.seriesManager.getSeriesById(seriesId);
        if (seriesId !== null && series === null) {
            throw new SeriesNotFoundError(`シリーズが見つかりません: ${seriesId}`);
        }

        this.close();
        const isEditingSeries = series !== null;
        this.selection = new SeriesEditorSelection(
            isEditingSeries ? series.volumes.map(({ book }) => book.bookId) : [],
            { seriesManager: this.seriesManager, seriesOverrides: this.session.userData.seriesOverrides }
        );
        this.isNameEdited = isEditingSeries;

        this.overlay = this.createOverlay(isEditingSeries ? 'edit' : 'create');
        document.body.appendChild(this.overlay);
        if (isEditingSeries) {
            this.overlay.querySelector('.series-editor-name').value = series.seriesName;
        }
        this.bindControls();
        this.renderRows();

        // 次の描画までに閉じられると this.overlay は null になるため、開いた画面を変数で持っておく
        const overlay = this.overlay;
        requestAnimationFrame(() => overlay.classList.add('active'));
    }

    /** 画面を閉じる。開いていなければ何もしない。 */
    close() {
        if (this.escapeKeyHandler !== null) {
            document.removeEventListener('keydown', this.escapeKeyHandler);
            this.escapeKeyHandler = null;
        }
        if (this.overlay !== null) {
            this.overlay.remove();
            this.overlay = null;
        }
        this.selection = null;
    }

    /**
     * 画面の骨組みを作る。
     * @param {'edit'|'create'} mode - シリーズ詳細から開いたなら 'edit'。見出しと説明の文を変える
     * @returns {HTMLElement} 画面のオーバーレイ
     */
    createOverlay(mode) {
        const overlay = document.createElement('div');
        overlay.className = 'series-editor-overlay';
        setHtml(overlay, html`
            <div class="series-modal series-editor">
                <div class="series-modal-header">
                    <h2 class="series-modal-title">${TITLES[mode]}</h2>
                    <button class="series-modal-close series-editor-close">&times;</button>
                </div>
                <div class="series-modal-actions">
                    <label class="series-editor-field">
                        <span>シリーズ名</span>
                        <input type="text" class="series-editor-name" list="series-editor-name-options">
                        <datalist id="series-editor-name-options">
                            ${this.getSeriesView().seriesGroups.map(series => html`<option value="${series.seriesName}"></option>`)}
                        </datalist>
                    </label>
                    <label class="series-editor-field">
                        <span>本を探す</span>
                        <input type="search" class="series-editor-search" placeholder="タイトルや著者の一部">
                    </label>
                    <p class="series-editor-help">${HELP_TEXTS[mode]}</p>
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
        return overlay;
    }

    /** 画面の入力・ボタン・ESC キーの処理を登録する。ESC キーの処理は close() で外す。 */
    bindControls() {
        const nameInput = this.overlay.querySelector('.series-editor-name');
        const searchInput = this.overlay.querySelector('.series-editor-search');

        // シリーズ名を自分で入れるか本を選ぶまでは、検索語をそのままシリーズ名の案にする（同じ語を 2 回打たずに済むように）。
        // 本を選んだあとは、別の題名の本を探し直してもシリーズ名が変わらないように写さない
        searchInput.addEventListener('input', () => {
            if (!this.isNameEdited && !this.selection.hasSelectedBook()) {
                nameInput.value = searchInput.value;
            }
            this.renderRows();
        });
        nameInput.addEventListener('input', () => {
            this.isNameEdited = true;
        });

        this.overlay.querySelector('.series-editor-close').addEventListener('click', () => this.close());
        this.overlay.querySelector('.series-editor-cancel').addEventListener('click', () => this.close());
        this.overlay.querySelector('.series-editor-save').addEventListener('click', () => this.save());
        this.overlay.addEventListener('click', event => {
            if (event.target === this.overlay) {
                this.close();
            }
        });
        this.escapeKeyHandler = event => {
            if (event.key === 'Escape') {
                this.close();
            }
        };
        document.addEventListener('keydown', this.escapeKeyHandler);
    }

    /** 本の一覧を描き直す。画面を開いたときと、検索語が変わったときに呼ぶ。 */
    renderRows() {
        const searchText = this.overlay.querySelector('.series-editor-search').value;
        const { books, isTruncated } = this.selection.findListedBooks(this.session.books, searchText);

        this.overlay.querySelector('.series-editor-rows').replaceChildren(...books.map(book => this.createRow(book)));
        let note = '';
        if (isTruncated) {
            note = `検索に当てはまる本が多いため、先頭の ${MAX_SEARCH_RESULTS} 冊だけを出しています。検索語を絞ってください。`;
        } else if (books.length === 0) {
            note = '「本を探す」にタイトルや著者の一部を入れてください。';
        }
        this.overlay.querySelector('.series-editor-note').textContent = note;
    }

    /**
     * 一覧の 1 行（チェック・タイトル・今のシリーズ・巻数欄）を作る。
     * @param {Object} book
     * @returns {HTMLElement}
     */
    createRow(book) {
        const row = document.createElement('div');
        row.className = 'series-editor-row';
        setHtml(row, html`
            <label class="series-editor-row-main">
                <input type="checkbox" class="series-editor-check">
                <span class="series-editor-row-text">
                    <span class="series-editor-row-title">${book.title}</span>
                    <span class="series-editor-row-meta">${book.authors} ／ ${this.selection.describeCurrentSeries(book)}</span>
                </span>
            </label>
            <label class="series-editor-row-volume">
                <input type="text" inputmode="numeric" class="series-editor-volume">
                <span>巻</span>
            </label>
        `);

        const checkbox = row.querySelector('.series-editor-check');
        checkbox.checked = this.selection.isSelected(book.bookId);
        checkbox.addEventListener('change', () => this.selection.setSelected(book.bookId, checkbox.checked));

        const volumeInput = row.querySelector('.series-editor-volume');
        volumeInput.value = this.selection.getVolumeInputValue(book);
        volumeInput.addEventListener('input', () => this.selection.setVolumeInput(book.bookId, volumeInput.value));
        return row;
    }

    /**
     * 画面での選択を保存して、画面を閉じる。
     * 入力に誤りがあるか、確認で取りやめた場合は、保存せず画面を開いたままにする。
     */
    async save() {
        const checkedBooks = this.session.books.filter(book => this.selection.isSelected(book.bookId));
        const removedBookIds = this.selection.getRemovedBookIds();
        if (checkedBooks.length === 0 && removedBookIds.length === 0) {
            showMessage('📚 シリーズに入れる本にチェックを入れてください');
            return;
        }

        let changes;
        try {
            changes = this.seriesManager.planSeriesAssignment({
                seriesName: this.overlay.querySelector('.series-editor-name').value,
                checkedVolumes: checkedBooks.map(book => ({
                    bookId: book.bookId, title: book.title, volumeInput: this.selection.getVolumeInputValue(book)
                })),
                removedBookIds
            });
        } catch (error) {
            if (!(error instanceof InvalidSeriesOverrideError)) {
                throw error;
            }
            showMessage(`📚 ${error.message}`);
            return;
        }

        const seriesOverrides = { ...this.session.userData.seriesOverrides, ...changes };
        const keptBookIds = [
            ...checkedBooks.map(book => book.bookId),
            ...[...this.getSeriesView().bookToSeriesMap.keys()].filter(bookId => !removedBookIds.includes(bookId))
        ];
        if (!this.confirmIfNotGrouped(keptBookIds, seriesOverrides)) {
            return;
        }

        await this.session.setSeriesOverrides(seriesOverrides);
        this.onSaved();
        this.close();
    }

    /**
     * シリーズに入っているはずの本が、保存後の設定でシリーズにまとまらなくなる（同じシリーズの本が 1 冊だけになる）
     * 場合に、保存してよいかを確かめる。
     *
     * チェックした本に加えて、今シリーズに入っている本も見る。別のシリーズへ移した本の元のシリーズが
     * 1 冊だけ残る場合も、利用者が気付かないうちにシリーズがなくなるため。
     *
     * @param {string[]} keptBookIds - シリーズに入っているはずの本の bookId。チェックした本と、
     *     今シリーズに入っている本のうち外すと選んでいない本
     * @param {Object<string, Object>} seriesOverrides - 保存しようとしている手動のシリーズ設定全体
     * @returns {boolean} 保存してよければ true。まとまらなくなる本がないときも true
     */
    confirmIfNotGrouped(keptBookIds, seriesOverrides) {
        // 受け取った SeriesManager は判定結果を持っていて一覧の表示に使われるため、保存前の試算は別のインスタンスで行い、
        // 取りやめたときに一覧のシリーズが変わらないようにする
        const { bookToSeriesMap } = new SeriesManager().detectAndGroupSeries(this.session.books, seriesOverrides);
        if (keptBookIds.every(bookId => bookToSeriesMap.has(bookId))) {
            return true;
        }
        return confirmAction('📚 同じシリーズの本が 1 冊だけなので、シリーズとしてまとめて表示されません。このまま保存しますか？');
    }
}

export { SeriesEditorView };
