/**
 * 本を手で足す画面。商品コード（Amazon / Kindle）の欄か、Google Play Books の欄に入れた本を、蔵書に足す。
 */
import { DuplicateBookError } from '../domain/errors.js';
import { describeAssignmentOrNull } from './bookshelf-rule-text.js';
import { showMessage } from './dialogs.js';
import { GoogleBookForm } from './google-book-form.js';
import { html, setHtml } from './html.js';
import { ProductCodeBookForm } from './product-code-book-form.js';

/**
 * 本を手で足す画面が、ほかの部品から受け取るもの。
 * @typedef {Object} AddBookViewDependencies
 * @property {import('../usecases/library-session.js').LibrarySession} session - 蔵書を読み、本を足す
 * @property {import('../adapters/google-books-client.js').GoogleBooksClient} googleBooks - タイトルと著者の自動取得に使う
 * @property {function(): Date} getNow - 今の時刻を返す。足した日時に使う
 * @property {function(): void} onBookAdded - 本を足した後に呼ぶ処理
 */

class AddBookView {
    /**
     * @param {AddBookViewDependencies} dependencies
     */
    constructor({ session, googleBooks, getNow, onBookAdded }) {
        this.session = session;
        this.onBookAdded = onBookAdded;
        this.modal = document.getElementById('add-book-modal');
        this.results = document.getElementById('add-book-results');
        const addBook = (book, failurePrefix) => this.addBook(book, failurePrefix);
        this.productCodeForm = new ProductCodeBookForm({ googleBooks, getNow, addBook });
        this.googleForm = new GoogleBookForm({
            googleBooks, getNow, addBook, hasBook: bookId => session.books.some(book => book.bookId === bookId)
        });
    }

    /** 画面と、2 つの欄の、ボタン・タブ・キーの処理を登録する。起動時に 1 度だけ呼ぶ。 */
    bindControls() {
        document.getElementById('add-book-manually').addEventListener('click', () => this.open());
        document.getElementById('add-book-modal-close').addEventListener('click', () => this.close());
        document.querySelectorAll('.source-tab').forEach(tab => {
            tab.addEventListener('click', () => this.switchSourceTab(tab.dataset.source));
        });
        this.productCodeForm.bindControls();
        this.googleForm.bindControls();
    }

    open() {
        this.modal.classList.add('show');
    }

    /** 画面を閉じて、商品コードの欄と、足した結果の表示を空に戻す。 */
    close() {
        this.modal.classList.remove('show');
        this.productCodeForm.reset();
        this.results.style.display = 'none';
        this.results.replaceChildren();
    }

    /**
     * 商品コードの欄と、Google Play Books の欄を切り替える。
     * @param {string} source - 'amazon' か 'google'
     */
    switchSourceTab(source) {
        document.querySelectorAll('.source-tab').forEach(tab => {
            tab.classList.toggle('active', tab.dataset.source === source);
        });
        document.getElementById('amazon-form').classList.toggle('hidden', source !== 'amazon');
        document.getElementById('google-form').classList.toggle('hidden', source !== 'google');
        this.productCodeForm.hideStatus();
        this.googleForm.hideStatus();
    }

    /**
     * 本を蔵書に足して、結果を出す。決まりに従って本棚に入ったときは、そのことも出す。同じ ID の本が蔵書にあるときは、知らせて足さない。
     * @param {import('../domain/book.js').BookRecord} book
     * @param {string} failurePrefix - 足せなかったときの知らせの、先頭に付ける印
     * @returns {Promise<boolean>} 足したら true。同じ ID の本があって足さなかったら false
     */
    async addBook(book, failurePrefix) {
        try {
            await this.session.addBooks([book], null);
        } catch (error) {
            if (!(error instanceof DuplicateBookError)) {
                throw error;
            }
            showMessage(`${failurePrefix}追加に失敗しました: ${error.message}`);
            return false;
        }

        const assignmentNote = describeAssignmentOrNull(this.session.userData, book.bookId);
        setHtml(this.results, html`
            <div class="add-success">
                <h3>✅ 書籍を追加しました</h3>
                <div class="added-book-info">
                    <p><strong>タイトル:</strong> ${book.title}</p>
                    <p><strong>著者:</strong> ${book.authors}</p>
                    <p><strong>商品コード:</strong> ${book.bookId}</p>
                    ${assignmentNote !== null ? html`<p class="auto-assign-note">${assignmentNote}</p>` : ''}
                </div>
            </div>
        `);
        this.results.style.display = 'block';
        this.onBookAdded();
        return true;
    }
}

export { AddBookView };
