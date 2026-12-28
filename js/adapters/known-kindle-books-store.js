// 自動の取り込みで確かめ済みの、Kindle の本の ID を、ブラウザ（localStorage）に保存し、読み込む
import { CorruptStoredDataError, StoredDataWriteError } from './errors.js';
import { STORAGE_KEYS } from './storage-keys.js';

/**
 * 確かめ済みの Kindle の本の ID の保存先。
 *
 * ユーザーデータとは別のキーに持つ。ユーザーデータに入れると、本を 1 冊も足さない起動でもユーザーデータが保存され、
 * それまでブラウザに何も保存していなかった利用者が、以後、蔵書ファイルのメモや本棚を読めなくなるためである。
 */
class KnownKindleBooksStore {
    /**
     * @param {Storage} storage - 読み書きする保存先。ブラウザでは localStorage を渡す
     */
    constructor(storage) {
        this.storage = storage;
    }

    /**
     * 確かめ済みの本の ID を読む。
     * @returns {string[]|null} 確かめ済みの本の ID。蔵書にない本も含む。まだ保存していなければ null
     * @throws {CorruptStoredDataError} 保存されているデータが JSON として読めないとき、文字列の配列でないとき
     */
    loadOrNull() {
        const key = STORAGE_KEYS.knownKindleBookIds;
        const text = this.storage.getItem(key);
        if (text === null) {
            return null;
        }
        let bookIds;
        try {
            bookIds = JSON.parse(text);
        } catch (error) {
            if (!(error instanceof SyntaxError)) {
                throw error;
            }
            throw new CorruptStoredDataError(
                `ブラウザに保存されている、確かめ済みの Kindle の本の ID（${key}）が壊れていて読めません: ${error.message}`,
                { cause: error }
            );
        }
        if (!Array.isArray(bookIds) || !bookIds.every(bookId => typeof bookId === 'string')) {
            throw new CorruptStoredDataError(
                `ブラウザに保存されている、確かめ済みの Kindle の本の ID（${key}）が、文字列の配列ではありません`
            );
        }
        return bookIds;
    }

    /**
     * 確かめ済みの本の ID を保存する。前に保存していた ID は置き換える。
     * @param {readonly string[]} bookIds - 確かめ済みの本の ID
     * @throws {StoredDataWriteError} 保存先が書き込みを受け付けなかったとき（容量の上限など）
     */
    save(bookIds) {
        const key = STORAGE_KEYS.knownKindleBookIds;
        try {
            this.storage.setItem(key, JSON.stringify(bookIds));
        } catch (error) {
            // 保存先は、容量の上限などで書き込みを断るときに DOMException を投げる
            if (!(error instanceof DOMException)) {
                throw error;
            }
            throw new StoredDataWriteError(
                `確かめ済みの Kindle の本の ID をブラウザに保存できませんでした（${key}）: ${error.message}`, { cause: error }
            );
        }
    }
}

export { KnownKindleBooksStore };
