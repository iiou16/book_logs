/**
 * 起動時の、Kindle の本の自動の取り込みと、その結果の知らせ。
 * 定期的に取得した一覧（data/kindle.json）から新しい本を蔵書に足し、取得が失敗していれば、そのことも知らせる。
 */
import { DataFileReadError, KindleFileFormatError } from '../adapters/errors.js';
import { autoImportKindleBooks } from '../usecases/import-books.js';
import { html, setHtml } from './html.js';

/** 一覧や取得の記録のファイルを読めなかったときの例外。どのファイルをなぜ読めないかをメッセージに持つ */
const UNREADABLE_FILE_ERRORS = [DataFileReadError, KindleFileFormatError];

/**
 * 自動の取り込みが、ほかの部品から受け取るもの。
 * @typedef {Object} KindleAutoImportViewDependencies
 * @property {import('../usecases/library-session.js').LibrarySession} session - 新しい本を足す
 * @property {function(): Promise<import('../domain/book.js').BookRecord[]|null>} fetchKindleBooksOrNull -
 *     取得した一覧の本を読む。一覧が置かれていなければ null
 * @property {function(): Promise<import('../domain/kindle-fetch-status.js').KindleFetchStatus|null>} fetchKindleFetchStatusOrNull -
 *     最後に取得を試みた結果を読む。一度も試みていなければ null
 * @property {function(): Date} getNow - 今の時刻を返す。取り込んだ日時に使う
 * @property {function(): void} onImported - 本を取り込んだ後に呼ぶ処理
 */

class KindleAutoImportView {
    /**
     * @param {KindleAutoImportViewDependencies} dependencies
     */
    constructor(dependencies) {
        Object.assign(this, dependencies);
        this.notice = document.getElementById('kindle-auto-import-notice');
        this.messageList = document.getElementById('kindle-auto-import-messages');
    }

    /** 知らせを閉じるボタンの処理を登録する。起動時に 1 度だけ呼ぶ。 */
    bindControls() {
        document.getElementById('kindle-auto-import-notice-close').addEventListener('click', () => {
            this.notice.style.display = 'none';
        });
    }

    /**
     * 新しい本を蔵書に足し、取り込んだ冊数と、取得や読み込みの失敗を知らせる。知らせることがなければ、何も出さない。
     * @returns {Promise<void>} 蔵書を保存できなかったときは、保存先の例外で拒否する
     */
    async run() {
        const messages = [await this.importNewBooks(), await this.describeFetchFailure()]
            .filter(message => message !== null);
        if (messages.length === 0) {
            return;
        }
        setHtml(this.messageList, html`${messages.map(message => html`<li>${message}</li>`)}`);
        this.notice.style.display = 'flex';
    }

    /**
     * 取得した一覧から、新しい本を蔵書に足す。
     * @returns {Promise<string|null>} 知らせる文。足した本がなく、失敗もなければ null
     */
    async importNewBooks() {
        let kindleBooks;
        try {
            kindleBooks = await this.fetchKindleBooksOrNull();
        } catch (error) {
            if (!UNREADABLE_FILE_ERRORS.some(errorClass => error instanceof errorClass)) {
                throw error;
            }
            // 起動を止めると蔵書まで見られなくなるので、取り込みだけをやめて、理由を画面に出す
            return `⚠️ Kindle の本の一覧を読めなかったため、自動の取り込みをしていません: ${error.message}`;
        }
        if (kindleBooks === null) {
            return null;
        }

        const addedBooks = await autoImportKindleBooks(this.session, kindleBooks, this.getNow().getTime());
        if (addedBooks.length === 0) {
            return null;
        }
        this.onImported();
        return `📥 Kindle から新しい本を ${addedBooks.length} 冊取り込みました`;
    }

    /**
     * 最後の取得が失敗していれば、そのことを知らせる文を作る。
     * @returns {Promise<string|null>} 知らせる文。取得が成功しているか、一度も試みていなければ null
     */
    async describeFetchFailure() {
        let status;
        try {
            status = await this.fetchKindleFetchStatusOrNull();
        } catch (error) {
            if (!UNREADABLE_FILE_ERRORS.some(errorClass => error instanceof errorClass)) {
                throw error;
            }
            // 記録を読めないと、取得が失敗していても気づけないので、読めなかったことを画面に出す
            return `⚠️ Kindle の本の一覧を取得した結果の記録を読めません: ${error.message}`;
        }
        if (status === null || status.succeeded) {
            return null;
        }
        const attemptedAt = new Date(status.attemptedAt).toLocaleString('ja-JP');
        return `⚠️ Kindle の本の一覧を取得できませんでした（${attemptedAt}）: ${status.errorMessage}`;
    }
}

export { KindleAutoImportView };
