/**
 * 本を手で足す画面の、商品コード（Amazon / Kindle）の欄。
 */
import { GoogleBooksRequestError } from '../adapters/errors.js';
import { createManualBookRecord, isAmazonProductCode } from '../domain/book.js';
import { showMessage } from './dialogs.js';

/** 欄の下に出した成功や失敗の知らせを、消すまでの時間（ミリ秒） */
const STATUS_VISIBLE_MS = 5000;
const FETCH_BUTTON_LABELS = { idle: '📥 自動取得', loading: '取得中...' };

/**
 * 商品コードの欄が、ほかの部品から受け取るもの。
 * @typedef {Object} ProductCodeBookFormDependencies
 * @property {import('../adapters/google-books-client.js').GoogleBooksClient} googleBooks - タイトルと著者の自動取得に使う
 * @property {function(): Date} getNow - 今の時刻を返す。足した日時に使う
 * @property {function(import('../domain/book.js').BookRecord, string): Promise<boolean>} addBook - 本を蔵書に足す処理。
 *     2 つめの引数は、足せなかったときの知らせの先頭に付ける印。足したら true を返す
 */

class ProductCodeBookForm {
    /**
     * @param {ProductCodeBookFormDependencies} dependencies
     */
    constructor(dependencies) {
        Object.assign(this, dependencies);
        this.codeInput = document.getElementById('manual-asin');
        this.titleInput = document.getElementById('manual-title');
        this.authorsInput = document.getElementById('manual-authors');
        this.status = document.getElementById('asin-status');
        this.fetchButton = document.getElementById('fetch-book-info');
    }

    /** 欄のボタンとキーの処理を登録する。起動時に 1 度だけ呼ぶ。 */
    bindControls() {
        this.fetchButton.addEventListener('click', () => this.fetchBookInfo());
        document.getElementById('add-manually').addEventListener('click', () => this.addBookFromInputs());
        this.codeInput.addEventListener('keypress', event => {
            if (event.key === 'Enter') {
                event.preventDefault();
                // 取得中はボタンを押せなくしているので、キーからも重ねて取得しない
                if (!this.fetchButton.disabled) {
                    this.fetchBookInfo();
                }
            }
        });
    }

    /** 入力欄を空にして、欄の下の知らせを消す。 */
    reset() {
        this.codeInput.value = '';
        this.titleInput.value = '';
        this.authorsInput.value = '';
        this.hideStatus();
    }

    hideStatus() {
        this.status.style.display = 'none';
    }

    /**
     * 欄の下に、知らせを出す。
     * @param {'loading'|'success'|'error'} type - 'success' と 'error' の知らせは、しばらくすると消す
     * @param {string} message
     */
    showStatus(type, message) {
        this.status.className = `asin-status ${type}`;
        this.status.textContent = message;
        this.status.style.display = 'block';
        if (type !== 'loading') {
            setTimeout(() => this.hideStatus(), STATUS_VISIBLE_MS);
        }
    }

    /**
     * 欄の商品コードが、問い合わせたときのままかを返す。
     * 答えを待つ間に、利用者が商品コードを書き換えたり、画面を閉じたりすると、届いた答えは欄の本のものではなくなる。
     * @param {string} productCode - 問い合わせた商品コード
     * @returns {boolean}
     */
    isWaitingFor(productCode) {
        return this.codeInput.value.trim() === productCode;
    }

    /** 商品コードから、タイトルと著者を調べて、欄に入れる。見つからないときと、調べられないときは、手で入れるように知らせる。 */
    async fetchBookInfo() {
        const productCode = this.codeInput.value.trim();
        if (productCode === '') {
            this.showStatus('error', '商品コード（ASIN/ISBN-10）を入力してください');
            return;
        }
        if (!isAmazonProductCode(productCode)) {
            this.showStatus('error', '有効なフォーマットではありません（例: B012345678 または 4798121967）');
            return;
        }

        this.showStatus('loading', '📥 書籍情報を取得中...');
        this.fetchButton.disabled = true;
        this.fetchButton.textContent = FETCH_BUTTON_LABELS.loading;
        try {
            const volume = await this.googleBooks.findVolumeByProductCodeOrNull(productCode);
            if (!this.isWaitingFor(productCode)) {
                this.hideStatus();
                return;
            }
            // タイトルのない答えは、欄に入れるものがないので、見つからなかったときと同じに扱う
            const title = volume?.title ?? '';
            this.titleInput.value = title;
            this.authorsInput.value = volume?.authors ?? '';
            if (title === '') {
                this.showStatus('error', '❌ 情報取得できませんでした。手動で入力してください。');
                this.titleInput.focus();
            } else {
                this.showStatus('success', `✅ 自動取得成功: ${title}`);
            }
        } catch (error) {
            if (!(error instanceof GoogleBooksRequestError)) {
                throw error;
            }
            // 利用者には手で入れてもらえば足りるが、失敗の原因は、調べられるようにコンソールに残す
            console.error(error);
            if (this.isWaitingFor(productCode)) {
                this.showStatus('error', '❌ 取得に失敗しました。手動で入力してください。');
            } else {
                this.hideStatus();
            }
        } finally {
            this.fetchButton.disabled = false;
            this.fetchButton.textContent = FETCH_BUTTON_LABELS.idle;
        }
    }

    /** 欄の内容で、本を蔵書に足す。商品コードかタイトルが空なら、知らせて何もしない。 */
    async addBookFromInputs() {
        const fields = {
            bookId: this.codeInput.value.trim(),
            title: this.titleInput.value.trim(),
            authors: this.authorsInput.value.trim()
        };
        if (fields.bookId === '') {
            showMessage('📝 商品コード（ASIN/ISBN-10）を入力してください');
            return;
        }
        if (fields.title === '') {
            showMessage('📝 タイトルを入力してください');
            return;
        }
        await this.addBook(createManualBookRecord(fields, this.getNow().getTime()), '❌ ');
    }
}

export { ProductCodeBookForm };
