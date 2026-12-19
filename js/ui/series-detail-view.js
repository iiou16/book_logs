/**
 * シリーズ詳細の画面。シリーズの全巻を並べ、本棚への追加と削除、シリーズの編集の入口を置く。
 */
import { SeriesNotFoundError } from '../domain/errors.js';
import { createBookCardElement } from './book-card.js';
import { formatBookshelfLabel } from './bookshelf-label.js';
import { html, setHtml } from './html.js';

/** 閉じるときの、消えていくアニメーションの長さ（ミリ秒）。CSS の .series-modal-overlay の transition に合わせる */
const CLOSE_ANIMATION_MS = 300;

/**
 * シリーズ詳細が、ほかの部品から受け取るもの。
 * @typedef {Object} SeriesDetailViewDependencies
 * @property {import('../usecases/library-session.js').LibrarySession} session - 本棚と、表紙の大きさの設定を読む
 * @property {function(string): Object|null} findSeriesOrNull - シリーズの ID からシリーズを引く。なければ null
 * @property {function(Object): import('./book-card.js').BookCardContent} describeBookCard - 本のカードに出すものを返す
 * @property {function(): string} getListViewMode - 一覧の今の表示モード（'covers' か 'list'）を返す。巻の並びを、同じモードで開く
 * @property {function(Object): void} onShowBookDetail - 巻の「詳細」を押したときに、その本を渡して呼ぶ処理
 * @property {function(string): void} onEditSeries - 「シリーズを編集」を押したときに、シリーズの ID を渡して呼ぶ処理
 * @property {function(string): void} onAddToBookshelf - 全巻を本棚に足すボタンを押したときに、シリーズの ID を渡して呼ぶ処理。
 *     足す先の本棚は、id="series-bookshelf-select" の選択欄で選ばれている
 * @property {function(string): void} onRemoveFromBookshelf - 全巻を本棚から外すボタンを押したときに、シリーズの ID を渡して呼ぶ処理
 * @property {function(): void} onCardsRendered - 巻のカードを文書に入れた後に呼ぶ処理。表紙の遅延読み込みを始めるために使う
 */

class SeriesDetailView {
    /**
     * @param {SeriesDetailViewDependencies} dependencies
     */
    constructor(dependencies) {
        Object.assign(this, dependencies);
        this.overlay = null;
        this.escapeKeyHandler = event => {
            if (event.key === 'Escape') {
                this.close();
            }
        };
    }

    /**
     * シリーズ詳細を開く。開いているときは、閉じてから開き直す。
     *
     * 巻の並びは、一覧の表示モード（表紙／リスト）で開き、画面の中のボタンで切り替えられる。
     * 画面の中で切り替えても、一覧の表示モードは変えない。
     *
     * @param {string} seriesId
     * @throws {SeriesNotFoundError} seriesId のシリーズが見つからない場合
     */
    show(seriesId) {
        const series = this.findSeriesOrNull(seriesId);
        if (series === null) {
            throw new SeriesNotFoundError(`シリーズが見つかりません: ${seriesId}`);
        }

        this.removeOverlays();
        this.overlay = this.createOverlay(series);
        document.body.appendChild(this.overlay);
        const overlay = this.overlay;
        requestAnimationFrame(() => overlay.classList.add('active'));

        // 巻のカード生成は例外を投げうるので、閉じる操作（×・画面の外側・ESC）を先に有効にしてから描く
        this.bindControls(series);
        this.renderVolumes(overlay, series, this.getListViewMode());
    }

    /** シリーズ詳細を閉じる。開いていなければ何もしない。 */
    close() {
        document.removeEventListener('keydown', this.escapeKeyHandler);
        if (this.overlay === null) {
            return;
        }
        const overlay = this.overlay;
        this.overlay = null;
        overlay.classList.remove('active');
        setTimeout(() => overlay.remove(), CLOSE_ANIMATION_MS);
    }

    /** 文書に残っているシリーズ詳細を、消えていく途中のものも含めて取り除く。 */
    removeOverlays() {
        document.removeEventListener('keydown', this.escapeKeyHandler);
        document.querySelectorAll('.series-modal-overlay').forEach(overlay => overlay.remove());
        this.overlay = null;
    }

    createOverlay(series) {
        const overlay = document.createElement('div');
        overlay.className = 'series-modal-overlay';
        setHtml(overlay, html`
            <div class="series-modal">
                <div class="series-modal-header">
                    <div>
                        <h2 class="series-modal-title">${series.seriesName}</h2>
                        <div class="series-modal-author">${series.authors}</div>
                    </div>
                    <button class="series-modal-close">&times;</button>
                </div>
                <div class="series-modal-actions">
                    <div class="series-view-toggle">
                        <button class="btn" data-view="covers">表紙表示</button>
                        <button class="btn" data-view="list">リスト表示</button>
                    </div>
                    <div>
                        <button class="btn series-edit-button">✏️ シリーズを編集（巻の追加・除外）</button>
                    </div>
                    <div class="series-bookshelf-add">
                        <select id="series-bookshelf-select" class="form-select">
                            <option value="">本棚を選択...</option>
                            ${this.session.userData.bookshelves.map(bookshelf =>
                                html`<option value="${bookshelf.id}">${formatBookshelfLabel(bookshelf)}</option>`)}
                        </select>
                        <button id="add-series-to-bookshelf" class="btn btn-primary">
                            全${series.volumes.length}巻を追加
                        </button>
                        <button id="remove-series-from-bookshelf" class="btn btn-danger">
                            全巻を削除
                        </button>
                    </div>
                </div>
                <div class="series-modal-body">
                    <div class="series-volumes-list"></div>
                </div>
            </div>
        `);
        return overlay;
    }

    bindControls(series) {
        const { overlay } = this;
        const { seriesId } = series;
        overlay.querySelector('.series-modal-close').addEventListener('click', () => this.close());
        overlay.addEventListener('click', event => {
            if (event.target === overlay) {
                this.close();
            }
        });
        document.addEventListener('keydown', this.escapeKeyHandler);

        overlay.querySelectorAll('.series-view-toggle .btn').forEach(button => {
            button.addEventListener('click', () => this.renderVolumes(overlay, series, button.dataset.view));
        });
        // 編集画面で巻を足したり外したりすると、このシリーズ詳細の内容は古くなるため、閉じてから開く
        overlay.querySelector('.series-edit-button').addEventListener('click', () => {
            this.close();
            this.onEditSeries(seriesId);
        });
        overlay.querySelector('#add-series-to-bookshelf').addEventListener('click', () => this.onAddToBookshelf(seriesId));
        overlay.querySelector('#remove-series-from-bookshelf').addEventListener('click', () => {
            this.onRemoveFromBookshelf(seriesId);
        });
    }

    /**
     * 巻の並びを、指定した表示モードで描き直す。
     *
     * 巻は一覧と同じカードで描く。「詳細」を押すと、シリーズ詳細を閉じてから本の詳細を開く。
     * 両方の画面が重なると、本の詳細で変えた評価やメモが、裏のカードに反映されないためである。
     *
     * 閉じるアニメーションの間も画面の中のボタンは押せるため、this.overlay ではなく、受け取った画面を描く。
     *
     * @param {HTMLElement} overlay - createOverlay が作った画面
     * @param {Object} series - 表示するシリーズ。全巻（series.volumes）を、その並び順のまま描く
     * @param {string} view - 'covers' なら表紙表示、'list' ならリスト表示
     */
    renderVolumes(overlay, series, view) {
        overlay.querySelectorAll('.series-view-toggle .btn').forEach(button => {
            button.classList.toggle('active', button.dataset.view === view);
        });

        const volumesList = overlay.querySelector('.series-volumes-list');
        const { coverSize } = this.session.userData.settings;
        volumesList.className = `series-volumes-list bookshelf view-${view} size-${coverSize}`;
        volumesList.replaceChildren(...series.volumes.map(({ book }) =>
            createBookCardElement(this.describeBookCard(book), view, () => {
                this.close();
                this.onShowBookDetail(book);
            })));
        this.onCardsRendered();
    }
}

export { SeriesDetailView };
