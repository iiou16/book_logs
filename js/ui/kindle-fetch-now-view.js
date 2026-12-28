/**
 * 「Kindle を今すぐ取得」のボタン。押すと、サーバーに Kindle の本の一覧を取得させ、終わったら新しい本を蔵書に足す。
 * 取得の途中であることと結果は、起動時の自動の取り込みと同じ、知らせの欄に出す。
 */
import { KindleFetchRequestError } from '../adapters/errors.js';

const IDLE_LABEL = '🔄 Kindle を今すぐ取得';
const FETCHING_LABEL = '⏳ Kindle を取得中…';
const FETCHING_MESSAGE = '⏳ Kindle の本の一覧を取得しています。終わると、新しい本を蔵書に足します';
const NO_NEW_BOOKS_MESSAGE = '✅ Kindle の本の一覧を取得しました。新しい本はありませんでした';
const FAILED_WITHOUT_RECORD_MESSAGE = '⚠️ Kindle の本の一覧を取得できませんでした。理由の記録がないので、'
    + 'サーバー（./scripts/serve.sh）を起動した端末の表示を確かめてください';

/**
 * ボタンが、ほかの部品から受け取るもの。
 * @typedef {Object} KindleFetchNowViewDependencies
 * @property {function(): Promise<boolean>} requestKindleFetch - サーバーに一覧を取得させ、終わるまで待つ。
 *     取得に成功したら true、取得を始めたうえで失敗したら false。取得を始められなかったら KindleFetchRequestError で拒否する
 * @property {function(): Promise<string[]>} importFetchedBooks - 取得した一覧から新しい本を蔵書に足し、
 *     取り込んだ冊数と、取得や読み込みの失敗を知らせの欄に出す。出した文を返す。知らせることがなければ、何も出さずに空を返す
 * @property {function(readonly string[]): void} showMessages - 知らせの欄に文を出す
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
     * @returns {Promise<void>} 取得を始められなかったときは、理由を知らせに出して、何もせずに終わる。
     *     それ以外の失敗は、失敗したことを知らせに出したうえで、その例外で拒否する
     */
    async fetchNow() {
        this.button.disabled = true;
        this.button.textContent = FETCHING_LABEL;
        this.showMessages([FETCHING_MESSAGE]);
        try {
            const succeeded = await this.requestFetch();
            if (succeeded === null) {
                return;
            }
            const shownMessages = await this.importFetchedBooks();
            if (shownMessages.length === 0) {
                // 取得の途中の知らせが残らないように、知らせることがなくても、終わったことを出す
                this.showMessages([succeeded ? NO_NEW_BOOKS_MESSAGE : FAILED_WITHOUT_RECORD_MESSAGE]);
            }
        } finally {
            this.button.textContent = IDLE_LABEL;
            this.button.disabled = false;
        }
    }

    /**
     * サーバーに一覧を取得させる。取得できなかった理由があれば、知らせの欄に出す。
     * @returns {Promise<boolean|null>} 取得に成功したら true、取得を始めたうえで失敗したら false。
     *     取得を始められなかったら（理由は知らせに出してある）null
     */
    async requestFetch() {
        try {
            return await this.requestKindleFetch();
        } catch (error) {
            // どの失敗でも、取得の途中の知らせを残さないように、失敗したことを出す
            this.showMessages([
                `⚠️ Kindle の本の一覧の取得を始められませんでした: ${error instanceof Error ? error.message : String(error)}`
            ]);
            if (!(error instanceof KindleFetchRequestError)) {
                throw error;
            }
            return null;
        }
    }
}

export { KindleFetchNowView };
