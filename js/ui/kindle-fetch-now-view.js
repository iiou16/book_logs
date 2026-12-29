/**
 * 「Kindle を今すぐ取得」のボタン。押すと、サーバーに Kindle の本の一覧を取得させ、終わったら新しい本を蔵書に足す。
 * 取得の途中であることと結果は、起動時の自動の取り込みと同じ、知らせの欄に出す。
 */
import { KindleFetchRequestError } from '../adapters/errors.js';

const IDLE_LABEL = '🔄 Kindle を今すぐ取得';
const FETCHING_LABEL = '⏳ Kindle を取得中…';
const FETCHING_MESSAGE = '⏳ Kindle の本の一覧を取得しています。Amazon のサインインが要るときは、サーバーを動かしている PC の画面に'
    + 'ブラウザのウィンドウが開くので、そこでサインインしてください。終わると、新しい本を蔵書に足します';
const NO_NEW_BOOKS_MESSAGE = '✅ Kindle の本の一覧を取得しました。新しい本はありませんでした';

/**
 * ボタンが、ほかの部品から受け取るもの。
 * @typedef {Object} KindleFetchNowViewDependencies
 * @property {function(): Promise<import('../adapters/kindle-fetch-client.js').KindleFetchOutcome>} requestKindleFetch -
 *     サーバーに一覧を取得させ、終わるまで待って、結果を返す。結果を受け取れなかったら KindleFetchRequestError で拒否する
 * @property {function(Date|null): Promise<string[]>} importFetchedBooks -
 *     取得した一覧から新しい本を蔵書に足し、取り込んだ冊数と、取得や読み込みの失敗を知らせの欄に出して、出した文を返す。
 *     取得が失敗していたら、その取得を始めた時刻を渡す。成功していたら null を渡す。知らせることがなければ、何も出さない
 * @property {function(readonly string[]): void} showMessages - 知らせの欄に文を出す。前に出ていた文は置き換える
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
     * @returns {Promise<void>} サーバーが取得を断ったときなど、取得の結果を受け取れなかったときは、理由を知らせに出して、取り込まずに終わる。
     *     それ以外の失敗は、失敗したことを知らせに出したうえで、その例外で拒否する
     */
    async fetchNow() {
        this.button.disabled = true;
        this.button.textContent = FETCHING_LABEL;
        try {
            await this.fetchAndImport();
        } finally {
            this.button.textContent = IDLE_LABEL;
            this.button.disabled = false;
        }
    }

    /**
     * 一覧を取得させ、新しい本を蔵書に足して、途中であることと結果を、知らせの欄に出す。
     * @returns {Promise<void>} 拒否する場合は fetchNow と同じ
     */
    async fetchAndImport() {
        this.showMessages([FETCHING_MESSAGE]);
        let outcome;
        try {
            outcome = await this.requestKindleFetch();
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
        const messages = await this.importFetchedBooks(outcome.succeeded ? null : outcome.startedAt);
        if (messages.length === 0) {
            // 取得の途中の知らせが残らないように、知らせることがなくても、終わったことを出す
            this.showMessages([NO_NEW_BOOKS_MESSAGE]);
        }
    }
}

export { KindleFetchNowView };
