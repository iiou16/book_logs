// 自動の取り込みで確かめ済みの、Kindle の本の ID を、サーバーのデータベースに保存し、読み込む
import { ServerRequestError, StoredDataReadError, StoredDataWriteError } from './errors.js';
import { requestServerApi } from './server-api.js';

const KNOWN_KINDLE_BOOK_IDS_API_PATH = 'api/known-kindle-book-ids';

/**
 * 確かめ済みの Kindle の本の ID の保存先。
 *
 * 蔵書・ユーザーデータとは別に読み書きする。本を 1 冊も足さない起動でも、確かめた本は覚える必要があり、
 * そのたびに蔵書やユーザーデータまで送り直さないためである。
 */
class KnownKindleBooksStore {
    /**
     * @param {(url: string, init: RequestInit) => Promise<Response>} fetchFunction - 要求を送る関数。ブラウザでは fetch を包んで渡す
     */
    constructor(fetchFunction) {
        this.fetchFunction = fetchFunction;
    }

    /**
     * 確かめ済みの本の ID を読む。
     * @returns {Promise<string[]|null>} 確かめ済みの本の ID。蔵書にない本も含む。まだ保存していなければ null
     * @throws {StoredDataReadError} サーバーに届かないとき、サーバーが失敗を返したとき、応答が JSON でないか、ID が文字列の配列でも null でもないとき
     */
    async loadOrNull() {
        let payload;
        try {
            payload = await requestServerApi(this.fetchFunction, { method: 'GET', path: KNOWN_KINDLE_BOOK_IDS_API_PATH });
        } catch (error) {
            if (!(error instanceof ServerRequestError)) {
                throw error;
            }
            throw new StoredDataReadError(
                `確かめ済みの Kindle の本の ID を、データベースから読み込めませんでした: ${error.message}`, { cause: error }
            );
        }
        const bookIds = payload?.bookIds;
        if (bookIds === null) {
            return null;
        }
        if (!Array.isArray(bookIds) || !bookIds.every(bookId => typeof bookId === 'string')) {
            throw new StoredDataReadError('サーバーが返した、確かめ済みの Kindle の本の ID が、文字列の配列ではありません');
        }
        return bookIds;
    }

    /**
     * 確かめ済みの本の ID を保存する。前に保存していた ID は置き換える。
     * @param {readonly string[]} bookIds - 確かめ済みの本の ID。同じ ID は 1 度だけ
     * @returns {Promise<void>}
     * @throws {StoredDataWriteError} サーバーに届かないとき、サーバーが保存を断ったとき
     */
    async save(bookIds) {
        try {
            await requestServerApi(this.fetchFunction, {
                method: 'PUT', path: KNOWN_KINDLE_BOOK_IDS_API_PATH, body: { bookIds }
            });
        } catch (error) {
            if (!(error instanceof ServerRequestError)) {
                throw error;
            }
            throw new StoredDataWriteError(
                `確かめ済みの Kindle の本の ID を、データベースに保存できませんでした: ${error.message}`, { cause: error }
            );
        }
    }
}

export { KnownKindleBooksStore };
