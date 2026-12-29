/**
 * 「Kindle を今すぐ取得」のボタン。押すと、サーバーに Kindle の本の一覧を取得させ、終わったら新しい本を蔵書に足す。
 * 取得の途中であることと結果は、起動時の自動の取り込みと同じ、知らせの欄に出す。
 */
import { KindleFetchRequestError } from '../adapters/errors.js';
import { isFailureRecordedSince } from '../domain/kindle-fetch-status.js';

const IDLE_LABEL = '🔄 Kindle を今すぐ取得';
const FETCHING_LABEL = '⏳ Kindle を取得中…';
const FETCHING_MESSAGE = '⏳ Kindle の本の一覧を取得しています。終わると、新しい本を蔵書に足します';
const NO_NEW_BOOKS_MESSAGE = '✅ Kindle の本の一覧を取得しました。新しい本はありませんでした';
const FAILED_WITHOUT_RECORD_MESSAGE = '⚠️ Kindle の本の一覧を取得できませんでした。今回の失敗の理由が記録されていないので、'
    + 'サーバー（./scripts/serve.sh）の表示（起動した端末。systemd のサービスなら journalctl --user -u book-logs）を確かめてください';

/**
 * ボタンが、ほかの部品から受け取るもの。
 * @typedef {Object} KindleFetchNowViewDependencies
 * @property {function(): Promise<boolean>} requestKindleFetch - サーバーに一覧を取得させ、終わるまで待つ。
 *     取得に成功したら true、取得を始めたうえで失敗したら false。取得させられなかったら KindleFetchRequestError で拒否する
 * @property {function(): Promise<import('./kindle-auto-import-view.js').KindleAutoImportResult>} importFetchedBooks -
 *     取得した一覧から新しい本を蔵書に足し、取り込んだ冊数と、取得や読み込みの失敗を知らせの欄に出す。
 *     出した文と、読んだ取得の記録を返す。知らせることがなければ、何も出さない
 * @property {function(readonly string[]): void} showMessages - 知らせの欄に文を出す。前に出ていた文は置き換える
 * @property {function(): Date} getNow - 今の時刻を返す。取得の記録が、今回の取得のものかを見分けるのに使う
 */

class KindleFetchNowView {
    /**
     * @param {KindleFetchNowViewDependencies} dependencies
     */
    constructor(dependencies) {
        Object.assign(this, dependencies);
        this.button = document.getElementById('fetch-kindle-now');
    }

    /** ボタンを押したときの処理を登録する。起動時に 1 度だけ呼ぶ。 */
    bindControls() {
        this.button.addEventListener('click', () => this.fetchNow());
    }

    /**
     * ボタンを押せるようにする。ボタンは、押せない状態で画面に置いてある。
     * 起動時の自動の取り込みが終わってから呼ぶこと。取り込みが 2 つ同時に動かないようにするためである。
     */
    enable() {
        this.button.disabled = false;
    }

    /**
     * 一覧を取得させ、新しい本を蔵書に足して、結果を知らせの欄に出す。終わるまで、ボタンを押せなくする。
     * @returns {Promise<void>} サーバーが取得を断ったときなど、取得させられなかったときは、理由を知らせに出して、取り込まずに終わる。
     *     それ以外の失敗は、失敗したことを知らせに出したうえで、その例外で拒否する
     */
    async fetchNow() {
        this.button.disabled = true;
        this.button.textContent = FETCHING_LABEL;
        this.showMessages([FETCHING_MESSAGE]);
        const startedAt = this.getNow();
        try {
            let succeeded;
            try {
                succeeded = await this.requestKindleFetch();
            } catch (error) {
                // どの失敗でも、取得の途中の知らせを残さないように、失敗したことを出す
                this.showMessages([
                    `⚠️ Kindle の本の一覧を取得できませんでした: ${error instanceof Error ? error.message : String(error)}`
                ]);
                if (!(error instanceof KindleFetchRequestError)) {
                    throw error;
                }
                return;
            }
            await this.importAndShowOutcome(succeeded, startedAt);
        } finally {
            this.button.textContent = IDLE_LABEL;
            this.button.disabled = false;
        }
    }

    /**
     * 取得を終えた後に、新しい本を蔵書に足し、取り込みが知らせなかった結果を、知らせの欄に足す。
     * @param {boolean} succeeded - サーバーが返した、取得に成功したか
     * @param {Date} startedAt - 取得を始めさせた時刻
     * @returns {Promise<void>} 取り込みに失敗したときは、取り込みが知らせに出したうえで、その例外で拒否する
     */
    async importAndShowOutcome(succeeded, startedAt) {
        const { messages, fetchStatusOrNull } = await this.importFetchedBooks();
        if (!succeeded && !isFailureRecordedSince(fetchStatusOrNull, startedAt)) {
            // 記録が前の取得のままだと、取り込みは今回の失敗を知らせない。失敗が、ほかの知らせに紛れて消えないように、先頭に出す
            this.showMessages([FAILED_WITHOUT_RECORD_MESSAGE, ...messages]);
        } else if (messages.length === 0) {
            // 取得の途中の知らせが残らないように、知らせることがなくても、終わったことを出す
            this.showMessages([NO_NEW_BOOKS_MESSAGE]);
        }
    }
}

export { KindleFetchNowView };
