/**
 * Kindle の本の自動の取り込みと、その結果の知らせ。起動時と、画面のボタンで一覧を取得し終えた後に動く。
 * 取得した一覧（data/kindle.json）から新しい本を蔵書に足し、取得が失敗していれば、そのことも知らせる。
 */
import { DataFileReadError, KindleFileFormatError } from '../adapters/errors.js';
import { isFailureRecordedSince } from '../domain/kindle-fetch-status.js';
import { autoImportKindleBooks } from '../usecases/import-books.js';
import { html, setHtml } from './html.js';

/** 一覧や取得の記録のファイルを読めなかったときの例外。読めない理由をメッセージに持つ */
const UNREADABLE_FILE_ERRORS = [DataFileReadError, KindleFileFormatError];

/**
 * 自動の取り込みが、ほかの部品から受け取るもの。
 * @typedef {Object} KindleAutoImportViewDependencies
 * @property {import('../usecases/library-session.js').LibrarySession} session - 新しい本を足す
 * @property {import('../usecases/import-books.js').KnownKindleBooksStore} knownBooksStore - 確かめ済みの本の ID の保存先
 * @property {function(): Promise<import('../domain/book.js').BookRecord[]|null>} fetchKindleBooksOrNull -
 *     取得した一覧の本を読む。一覧が置かれていなければ null
 * @property {function(): Promise<import('../domain/kindle-fetch-status.js').KindleFetchStatus|null>} fetchKindleFetchStatusOrNull -
 *     最後に取得を試みた結果を読む。一度も試みていなければ null
 * @property {function(): Date} getNow - 今の時刻を返す。取り込んだ日時に使う
 * @property {function(): void} onImported - 本を取り込んだ後に呼ぶ処理
 */

const FAILED_WITHOUT_RECORD_MESSAGE = '⚠️ Kindle の本の一覧を取得できませんでした。今回の失敗の理由が記録されていないので、'
    + 'サーバー（./scripts/serve.sh）の表示（起動した端末。systemd のサービスなら journalctl --user -u book-logs）を確かめてください';

/**
 * 取得を試みた日時を、知らせに出す形にする。
 * @param {import('../domain/kindle-fetch-status.js').KindleFetchStatus} status
 * @returns {string}
 */
function formatAttemptedAt(status) {
    return new Date(status.attemptedAt).toLocaleString('ja-JP');
}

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
     * 新しい本を蔵書に足し、取り込んだ冊数、漫画かどうかの値を写した冊数、取得や読み込みの失敗を知らせる。知らせることがなければ、何も出さない。
     * 終わったら、成功でも失敗でも、知らせの欄の data-auto-import を done にする。
     * @param {Date|null} failedFetchStartedAtOrNull - 直前の取得が失敗したと分かっているときに、その取得を始めた時刻
     *     （取得の記録を書く PC の時計で測ったもの）。記録がその失敗のものでなければ、理由が記録されていないことも知らせる。
     *     直前の取得が失敗したと分かっていないとき（起動時や、取得が成功したとき）は null
     * @returns {Promise<string[]>} 知らせの欄に出した文。知らせることがなければ空。
     *     取り込みに失敗したときは、失敗したことを知らせに出したうえで、その例外で拒否する
     */
    async run(failedFetchStartedAtOrNull) {
        const messages = [];
        try {
            const fetchStatus = await this.readFetchStatus();
            if (failedFetchStartedAtOrNull !== null && !isFailureRecordedSince(fetchStatus.statusOrNull, failedFetchStartedAtOrNull)) {
                // 記録が前の取得のままだと、記録からは今回の失敗が分からない
                messages.push(FAILED_WITHOUT_RECORD_MESSAGE);
            }
            messages.push(...fetchStatus.messages);
            // 取り込みが失敗しても、取得の失敗には気づけるように、取り込みの前に出す
            this.showMessages(messages);
            messages.unshift(...await this.importNewBooks(fetchStatus.statusOrNull));
            return messages;
        } catch (error) {
            // 起動を終えた後に動くので、ここで出さないと、種類によってはどこにも表示されない
            messages.push(`⚠️ Kindle の本の自動の取り込みに失敗しました: ${error instanceof Error ? error.message : String(error)}`);
            throw error;
        } finally {
            this.showMessages(messages);
            this.notice.dataset.autoImport = 'done';
        }
    }

    /**
     * 知らせる文を、知らせの欄に出す。文がなければ、欄は今のままにする。
     * @param {readonly string[]} messages
     */
    showMessages(messages) {
        if (messages.length === 0) {
            return;
        }
        setHtml(this.messageList, html`${messages.map(message => html`<li>${message}</li>`)}`);
        this.notice.style.display = 'flex';
    }

    /**
     * 最後に取得を試みた結果を読む。
     * @returns {Promise<{statusOrNull: import('../domain/kindle-fetch-status.js').KindleFetchStatus|null, messages: string[]}>}
     *     statusOrNull は、一度も試みていないときと、記録を読めなかったときに null。
     *     messages は、取得が失敗していたとき、成功した取得の中でできなかったことがあるとき、記録を読めなかったときに、
     *     そのことを知らせる文
     */
    async readFetchStatus() {
        let status;
        try {
            status = await this.fetchKindleFetchStatusOrNull();
        } catch (error) {
            if (!UNREADABLE_FILE_ERRORS.some(errorClass => error instanceof errorClass)) {
                throw error;
            }
            // 記録を読めないと、取得が失敗していても気づけないので、読めなかったことを画面に出す
            return { statusOrNull: null, messages: [`⚠️ Kindle の本の一覧を取得した結果の記録を読めません: ${error.message}`] };
        }
        if (status === null) {
            return { statusOrNull: null, messages: [] };
        }
        if (status.succeeded) {
            return { statusOrNull: status, messages: status.notices.map(notice => `⚠️ ${notice}（${formatAttemptedAt(status)}）`) };
        }
        return {
            statusOrNull: status,
            messages: [`⚠️ Kindle の本の一覧を取得できませんでした（${formatAttemptedAt(status)}）: ${status.errorMessage}`]
        };
    }

    /**
     * 取得した一覧から、新しい本を蔵書に足す。
     *
     * 取得が成功した記録があるのに、一覧を読めないか、冊数が記録と違うときは、そのことも知らせる。
     * 取得した一覧がアプリに届いていないと、取得は成功し続けるのに、新しい本がいつまでも入らないためである。
     *
     * @param {import('../domain/kindle-fetch-status.js').KindleFetchStatus|null} statusOrNull - 最後に取得を試みた結果。なければ null
     * @returns {Promise<string[]>} 知らせる文。足した本も、漫画かどうかの値を写した本もなく、知らせる失敗もなければ空
     */
    async importNewBooks(statusOrNull) {
        const succeededStatusOrNull = statusOrNull !== null && statusOrNull.succeeded ? statusOrNull : null;
        let kindleBooks;
        try {
            kindleBooks = await this.fetchKindleBooksOrNull();
        } catch (error) {
            if (!UNREADABLE_FILE_ERRORS.some(errorClass => error instanceof errorClass)) {
                throw error;
            }
            // 起動を止めると蔵書まで見られなくなるので、取り込みだけをやめて、理由を画面に出す
            return [`⚠️ Kindle の本の一覧を読めなかったため、自動の取り込みをしていません: ${error.message}`];
        }
        if (kindleBooks === null) {
            return succeededStatusOrNull === null ? [] : [
                `⚠️ Kindle の本の一覧は取得できていますが（${formatAttemptedAt(succeededStatusOrNull)}）、`
                + 'アプリから data/kindle.json を読めないため、自動の取り込みをしていません。'
                + './scripts/serve.sh で起動しているか、.env の BOOKSHELF_DATA_DIR が正しいかを確かめてください'
            ];
        }

        const messages = [];
        const stores = { session: this.session, knownBooksStore: this.knownBooksStore };
        const { addedBooks, assignedCount, mangaOrComicUpdatedCount } = await autoImportKindleBooks(
            stores, kindleBooks, this.getNow().getTime()
        );
        if (addedBooks.length > 0) {
            this.onImported();
            const assignedNote = assignedCount > 0 ? `（うち ${assignedCount} 冊を本棚に入れました）` : '';
            messages.push(`📥 Kindle から新しい本を ${addedBooks.length} 冊取り込みました${assignedNote}`);
        }
        if (mangaOrComicUpdatedCount > 0) {
            messages.push(
                `🏷️ Amazon が漫画としているかの値を、蔵書の ${mangaOrComicUpdatedCount} 冊に写しました。`
                + '本棚に入れるには、「本棚管理」→「自動の振り分け」で「いまある本を振り分ける」を実行してください'
            );
        }
        if (succeededStatusOrNull !== null && succeededStatusOrNull.bookCount !== kindleBooks.length) {
            messages.push(
                `⚠️ 取得した一覧は ${succeededStatusOrNull.bookCount} 冊ですが、アプリが読んだ data/kindle.json は ${kindleBooks.length} 冊です。`
                + '取得した一覧とは別の、古いファイルを読んでいる可能性があります'
            );
        }
        return messages;
    }
}

export { KindleAutoImportView };
