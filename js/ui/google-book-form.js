/**
 * 本を手で足す画面の、Google Play Books の欄。
 */
import { GoogleBooksRequestError } from '../adapters/errors.js';
import { createGoogleBookRecord, isGoogleVolumeId } from '../domain/book.js';
import { showMessage } from './dialogs.js';

const INVALID_VOLUME_ID_MESSAGE = '無効な形式です。ボリュームIDのみを入力してください（例: -DFzEAAAQBAJ）';

/**
 * Google Play Books の欄が、ほかの部品から受け取るもの。
 * @typedef {Object} GoogleBookFormDependencies
 * @property {import('../adapters/google-books-client.js').GoogleBooksClient} googleBooks - タイトルと著者の自動取得に使う
 * @property {function(): Date} getNow - 今の時刻を返す。足した日時に使う
 * @property {function(string): boolean} hasBook - その ID の本が蔵書にあるかを返す
 * @property {function(import('../domain/book.js').BookRecord, string): Promise<boolean>} addBook - 本を蔵書に足す処理。
 *     2 つめの引数は、足せなかったときの知らせの先頭に付ける印。足したら true を返す
 */

class GoogleBookForm {
    /**
     * @param {GoogleBookFormDependencies} dependencies
     */
    constructor(dependencies) {
        Object.assign(this, dependencies);
        this.volumeIdInput = document.getElementById('google-volume-id');
        this.titleInput = document.getElementById('google-title');
        this.authorsInput = document.getElementById('google-authors');
        this.status = document.getElementById('google-status');
        /**
         * 自動取得できた本の、ボリューム ID と表紙の URL。足すときに、同じ ID なら表紙に使う
         * @type {{volumeId: string, coverImageUrl: string|null}|null}
         */
        this.fetchedCover = null;
    }

    /** 欄のボタンとキーの処理を登録する。起動時に 1 度だけ呼ぶ。 */
    bindControls() {
        document.getElementById('fetch-google-book-info').addEventListener('click', () => this.fetchBookInfo());
        document.getElementById('add-from-google').addEventListener('click', () => this.addBookFromInputs());
        // 欄の下の知らせは、問い合わせたボリューム ID についてのものなので、ID を書き換えたら消す
        this.volumeIdInput.addEventListener('input', () => this.hideStatus());
        this.volumeIdInput.addEventListener('keypress', event => {
            if (event.key === 'Enter') {
                event.preventDefault();
                this.fetchBookInfo();
            }
        });
    }

    hideStatus() {
        this.status.style.display = 'none';
    }

    /**
     * @param {'loading'|'success'|'error'} type
     * @param {string} message
     */
    showStatus(type, message) {
        this.status.className = `google-status ${type}`;
        this.status.textContent = message;
        this.status.style.display = 'block';
    }

    /**
     * 欄のボリューム ID が、問い合わせたときのままかを返す。
     * 答えを待つ間に、利用者がボリューム ID を書き換えると、届いた答えは欄の本のものではなくなる。
     * @param {string} volumeId - 問い合わせたボリューム ID
     * @returns {boolean}
     */
    isWaitingFor(volumeId) {
        return this.volumeIdInput.value.trim() === volumeId;
    }

    /** ボリューム ID から、タイトルと著者を調べて、欄に入れる。調べられないときは、手で入れるように知らせる。 */
    async fetchBookInfo() {
        const volumeId = this.volumeIdInput.value.trim();
        if (volumeId === '') {
            this.showStatus('error', 'ボリュームIDを入力してください');
            return;
        }
        if (!isGoogleVolumeId(volumeId)) {
            this.showStatus('error', INVALID_VOLUME_ID_MESSAGE);
            return;
        }
        if (this.hasBook(volumeId)) {
            this.showStatus('error', 'この本は既に蔵書に追加されています');
            return;
        }

        this.showStatus('loading', '書籍情報を取得中...');
        this.fetchedCover = null;
        let volume;
        try {
            volume = await this.googleBooks.getVolume(volumeId);
        } catch (error) {
            if (!(error instanceof GoogleBooksRequestError)) {
                throw error;
            }
            // 利用者には手で入れてもらえば足りるが、失敗の原因は、調べられるようにコンソールに残す
            console.error(error);
            if (this.isWaitingFor(volumeId)) {
                this.showStatus('error', '自動取得に失敗しました。手動で入力してください。');
            }
            return;
        }
        if (!this.isWaitingFor(volumeId)) {
            return;
        }
        this.titleInput.value = volume.title ?? '';
        this.authorsInput.value = volume.authors ?? '';
        this.fetchedCover = { volumeId, coverImageUrl: volume.coverImageUrl };
        if (volume.title === null) {
            this.showStatus('error', 'タイトルを取得できませんでした。手動で入力してください。');
            this.titleInput.focus();
        } else {
            this.showStatus('success', '書籍情報を取得しました');
        }
    }

    /** 欄の内容で、本を蔵書に足して、欄を空に戻す。入力に不備があれば、知らせて何もしない。 */
    async addBookFromInputs() {
        const volumeId = this.volumeIdInput.value.trim();
        const title = this.titleInput.value.trim();
        if (volumeId === '') {
            showMessage('ボリュームIDを入力してください');
            return;
        }
        if (!isGoogleVolumeId(volumeId)) {
            showMessage(INVALID_VOLUME_ID_MESSAGE);
            return;
        }
        if (title === '') {
            showMessage('タイトルを入力してください');
            return;
        }

        const coverImageUrl = this.fetchedCover?.volumeId === volumeId ? this.fetchedCover.coverImageUrl : null;
        const fields = { bookId: volumeId, title, authors: this.authorsInput.value.trim(), coverImageUrl };
        const isAdded = await this.addBook(createGoogleBookRecord(fields, this.getNow().getTime()), '');
        if (isAdded) {
            this.volumeIdInput.value = '';
            this.titleInput.value = '';
            this.authorsInput.value = '';
            this.fetchedCover = null;
            this.hideStatus();
        }
    }
}

export { GoogleBookForm };
