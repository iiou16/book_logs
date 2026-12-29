/**
 * Kindle の取り込みの画面。ファイルを選び、ファイルの本から取り込む本を選んで、蔵書に足す。
 */
import { KindleFileFormatError } from '../adapters/errors.js';
import { readKindleFile } from '../adapters/kindle-file-parser.js';
import { createExistingBookChecker, importKindleBooks } from '../usecases/import-books.js';
import { formatAcquiredDate } from './date-text.js';
import { showMessage } from './dialogs.js';
import { html, setHtml } from './html.js';

/**
 * 取り込みの画面が、ほかの部品から受け取るもの。
 * @typedef {Object} ImportViewDependencies
 * @property {import('../usecases/library-session.js').LibrarySession} session - 蔵書を読み、取り込んだ本を足す
 * @property {function(): Date} getNow - 今の時刻を返す。取り込んだ日時に使う
 * @property {function(): void} onImported - 本を取り込んだ後に呼ぶ処理
 */

class ImportView {
    /**
     * @param {ImportViewDependencies} dependencies
     */
    constructor(dependencies) {
        Object.assign(this, dependencies);
        this.modal = document.getElementById('import-modal');
        this.fileOptions = document.querySelector('.import-options');
        this.selection = document.getElementById('book-selection');
        this.bookList = document.getElementById('book-list');
        this.results = document.getElementById('import-results');
        /** @type {import('../domain/book.js').BookRecord[]|null} 読み込んだファイルの本。本を選ぶ画面を出している間だけ持つ */
        this.pendingBooks = null;
    }

    /**
     * 画面のボタンとチェック欄の処理を登録する。起動時に 1 度だけ呼ぶ。
     * 画面を開くたびに呼ぶと、1 回の操作で処理が何度も走る。
     */
    bindControls() {
        document.getElementById('import-kindle').addEventListener('click', () => this.open());
        document.getElementById('import-modal-close').addEventListener('click', () => this.close());
        document.getElementById('import-from-file').addEventListener('click', () => this.loadSelectedFile());
        document.getElementById('hide-existing-books').addEventListener('change', () => this.renderBookList());
        document.getElementById('select-all-books').addEventListener('click', () => this.setAllChecked(true));
        document.getElementById('deselect-all-books').addEventListener('click', () => this.setAllChecked(false));
        this.bookList.addEventListener('change', () => this.updateSelectedCount());
        document.getElementById('import-selected-books').addEventListener('click', () => this.importSelectedBooks());
        document.getElementById('cancel-import').addEventListener('click', () => this.cancelImport());
    }

    /**
     * 画面を、ファイルを選ぶ欄から始まる状態で開く。
     * 前回は、取り込みを終えた後や、本を選ぶ途中で閉じられていることがあるため、開くたびにファイルを選ぶ欄へ戻す。
     */
    open() {
        this.showFileOptions();
        this.modal.classList.add('show');
    }

    /** 画面を閉じて、取り込みの結果の表示を消す。 */
    close() {
        this.modal.classList.remove('show');
        this.results.style.display = 'none';
        this.results.replaceChildren();
    }

    /**
     * 本を選ぶ画面を隠して、ファイルを選ぶ欄を出す。読み込んだファイルの本も捨てる。
     * ファイルを選ぶ欄で選んだファイルと、取り込みの結果の表示は、そのまま残す。
     */
    showFileOptions() {
        this.selection.style.display = 'none';
        this.fileOptions.style.display = 'block';
        this.pendingBooks = null;
    }

    cancelImport() {
        this.showFileOptions();
    }

    /** 選ばれているファイルを読んで、本を選ぶ画面を出す。ファイルを本の一覧として読めなければ、知らせて何もしない。 */
    async loadSelectedFile() {
        const [file] = document.getElementById('kindle-file-input').files;
        if (file === undefined) {
            showMessage('📁 ファイルを選択してください');
            return;
        }

        try {
            this.pendingBooks = await readKindleFile(file);
        } catch (error) {
            if (!(error instanceof KindleFileFormatError)) {
                throw error;
            }
            showMessage(`❌ ファイルの読み込みに失敗しました: ${error.message}`);
            return;
        }
        this.fileOptions.style.display = 'none';
        this.selection.style.display = 'block';
        this.renderBookList();
    }

    /** 読み込んだファイルの本を、チェック欄つきで並べ直す。チェックはすべて外れる。 */
    renderBookList() {
        const isExisting = createExistingBookChecker(this.session.books);
        const hidesExisting = document.getElementById('hide-existing-books').checked;
        // チェック欄の値は、this.pendingBooks の中の位置。隠した本があっても、位置は変わらない
        const rows = this.pendingBooks
            .map((book, index) => ({ book, index, isExisting: isExisting(book) }))
            .filter(row => !(hidesExisting && row.isExisting));

        setHtml(this.bookList, html`${rows.map(({ book, index, isExisting: isExistingBook }) => html`
            <div class="book-selection-item ${isExistingBook ? 'existing-book' : ''}" data-book-index="${index}">
                <input type="checkbox" id="book-${index}" value="${index}">
                <div class="book-selection-info">
                    <div class="book-selection-title">${book.title} ${isExistingBook ? '(既にインポート済み)' : ''}</div>
                    <div class="book-selection-author">${book.authors}</div>
                    <div class="book-selection-meta">${formatAcquiredDate(book.acquiredTime)}</div>
                </div>
            </div>
        `)}`);
        this.bookList.querySelectorAll('.existing-book input[type="checkbox"]').forEach(checkbox => {
            checkbox.disabled = true;
        });

        // インポート済みの冊数は、隠した本も含めて数える。隠すかどうかを切り替えても、新規とインポート済みの冊数を変えないため
        const existingCount = this.pendingBooks.filter(isExisting).length;
        const total = this.pendingBooks.length;
        document.getElementById('book-list-stats').textContent =
            `📊 総数: ${total}冊 | 新規: ${total - existingCount}冊 | インポート済み: ${existingCount}冊 | 表示中: ${rows.length}冊`;
        this.updateSelectedCount();
    }

    /**
     * 選べる本のチェックを、まとめて入れるか外す。
     * @param {boolean} isChecked
     */
    setAllChecked(isChecked) {
        this.bookList.querySelectorAll('input[type="checkbox"]:not([disabled])').forEach(checkbox => {
            checkbox.checked = isChecked;
        });
        this.updateSelectedCount();
    }

    updateSelectedCount() {
        const count = this.bookList.querySelectorAll('input[type="checkbox"]:checked').length;
        document.getElementById('selected-count').textContent = count;
        document.getElementById('import-selected-books').disabled = count === 0;
    }

    /** チェックの入った本を蔵書に取り込み、結果を出して、本を選ぶ画面を隠す。 */
    async importSelectedBooks() {
        const selectedBooks = [...this.bookList.querySelectorAll('input[type="checkbox"]:checked')]
            .map(checkbox => this.pendingBooks[Number(checkbox.value)]);
        if (selectedBooks.length === 0) {
            showMessage('📚 インポートする本を選択してください');
            return;
        }

        // 取り込みが終わる前にもう一度押されると、同じ本を二重に足そうとして失敗するため、終わるまで押せなくする
        const importButton = document.getElementById('import-selected-books');
        importButton.disabled = true;
        let result;
        try {
            result = await importKindleBooks(this.session, selectedBooks, this.getNow().getTime());
        } finally {
            this.updateSelectedCount();
        }
        this.showResult(result);
        this.onImported();
        this.selection.style.display = 'none';
    }

    /**
     * @param {import('../usecases/import-books.js').ImportResult} result
     */
    showResult(result) {
        setHtml(this.results, html`
            <div class="import-summary">
                <h3>📊 インポート結果</h3>
                <div class="import-stats">
                    <div class="stat-item">
                        <span class="stat-value">${result.total}</span>
                        <span class="stat-label">総書籍数</span>
                    </div>
                    <div class="stat-item">
                        <span class="stat-value success">${result.added}</span>
                        <span class="stat-label">新規追加</span>
                    </div>
                    <div class="stat-item">
                        <span class="stat-value">${result.skipped}</span>
                        <span class="stat-label">スキップ</span>
                    </div>
                </div>
                <p class="import-note">✅ インポートが完了しました。新規追加: ${result.added}冊${
                    result.assigned > 0 ? `（うち ${result.assigned}冊を本棚に入れました）` : ''}</p>
            </div>
        `);
        this.results.style.display = 'block';
    }
}

export { ImportView };
