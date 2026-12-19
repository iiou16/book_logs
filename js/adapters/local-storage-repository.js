// 蔵書とユーザーデータを、ブラウザ（localStorage）に保存し、読み込む
import { createBookRecord } from '../domain/book.js';
import { createLibrary } from '../domain/library.js';
import { InvalidBookRecordError } from '../domain/errors.js';
import { CorruptStoredDataError, StoredDataWriteError } from './errors.js';
import { STORAGE_KEYS } from './storage-keys.js';

/**
 * @typedef {Object} StoredData
 * @property {import('../domain/library.js').Library|null} library - 保存されている蔵書。まだ保存していなければ null
 * @property {Object|null} userData - 保存されているユーザーデータ（本棚・メモ・星評価・並び順・シリーズ設定・表示設定）。
 *     まだ保存していなければ null。項目の形は確かめていない
 */

/**
 * 値が、キーと値を持つふつうのオブジェクトかどうかを返す。
 * @param {*} value
 * @returns {boolean} null と配列は false
 */
function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

class LocalStorageLibraryRepository {
    /**
     * @param {Storage} storage - 読み書きする保存先。ブラウザでは localStorage を渡す
     */
    constructor(storage) {
        this.storage = storage;
    }

    /**
     * 保存されている蔵書とユーザーデータを読む。
     * @returns {Promise<StoredData>}
     * @throws {CorruptStoredDataError} 保存されているデータが JSON として読めないとき、形が違うとき、本として扱えないデータを含むとき
     */
    async load() {
        return {
            library: this.loadLibraryOrNull(),
            userData: this.readItemOrNull(STORAGE_KEYS.userData, 'ユーザーデータ')
        };
    }

    /**
     * 蔵書とユーザーデータのうち、直前の状態から変わったほうを保存する。
     *
     * 2 つをまとめて書く手段がないため、両方が変わったときは、蔵書、ユーザーデータの順に書く。
     * ユーザーデータを書けなかったときは、蔵書を保存する前の内容に戻し、新しい蔵書と古いユーザーデータの組が残らないようにする。
     *
     * @param {import('../usecases/library-session.js').LibrarySnapshot} snapshot - 保存する状態
     * @param {import('../usecases/library-session.js').LibrarySnapshot} previous - 直前の状態。
     *     これと同じオブジェクトのままの蔵書・ユーザーデータは、変わっていないものとして書かない
     * @returns {Promise<void>}
     * @throws {StoredDataWriteError} 保存先が書き込みを受け付けなかったとき（容量の上限など）。保存先は呼ぶ前の内容のままである。
     *     蔵書を元に戻すこともできなかったときは、新しい蔵書と古いユーザーデータが残っていることをメッセージに含める
     */
    async save(snapshot, previous) {
        const libraryChanged = snapshot.library !== previous.library;
        const userDataChanged = snapshot.userData !== previous.userData;
        const previousLibraryText = this.storage.getItem(STORAGE_KEYS.library);
        if (libraryChanged) {
            this.writeItem(STORAGE_KEYS.library, '蔵書', snapshot.library);
        }
        if (!userDataChanged) {
            return;
        }
        try {
            this.writeItem(STORAGE_KEYS.userData, 'ユーザーデータ', snapshot.userData);
        } catch (error) {
            if (!(error instanceof StoredDataWriteError)) {
                throw error;
            }
            if (libraryChanged) {
                this.restoreLibraryText(previousLibraryText, error);
            }
            throw error;
        }
    }

    /**
     * 蔵書を、保存する前の内容に戻す。
     * @param {string|null} previousLibraryText - 保存する前に入っていた文字列。何も保存していなかったなら null
     * @param {StoredDataWriteError} saveError - 元に戻すきっかけになった、保存の失敗
     * @throws {StoredDataWriteError} 元に戻せなかったとき
     */
    restoreLibraryText(previousLibraryText, saveError) {
        try {
            if (previousLibraryText === null) {
                this.storage.removeItem(STORAGE_KEYS.library);
            } else {
                this.storage.setItem(STORAGE_KEYS.library, previousLibraryText);
            }
        } catch (error) {
            if (!(error instanceof DOMException)) {
                throw error;
            }
            throw new StoredDataWriteError(
                `${saveError.message}。蔵書を元に戻すこともできなかったため、ブラウザには新しい蔵書と古いユーザーデータが保存されています`,
                { cause: saveError }
            );
        }
    }

    /**
     * @returns {import('../domain/library.js').Library|null}
     * @throws {CorruptStoredDataError}
     */
    loadLibraryOrNull() {
        const stored = this.readItemOrNull(STORAGE_KEYS.library, '蔵書');
        if (stored === null) {
            return null;
        }
        if (!Array.isArray(stored.books)) {
            throw new CorruptStoredDataError(
                `ブラウザに保存されている蔵書（${STORAGE_KEYS.library}）の books が配列ではありません`
            );
        }
        // 取り込んだことのない蔵書は、最後に取り込んだ日時を持たない
        const lastImportDate = stored.metadata?.lastImportDate ?? null;
        try {
            return createLibrary(stored.books.map(book => createBookRecord(book, null)), lastImportDate);
        } catch (error) {
            if (!(error instanceof InvalidBookRecordError)) {
                throw error;
            }
            throw new CorruptStoredDataError(
                `ブラウザに保存されている蔵書（${STORAGE_KEYS.library}）に、本として扱えないデータがあります: ${error.message}`,
                { cause: error }
            );
        }
    }

    /**
     * 保存されている値を JSON として読む。
     * @param {string} key - 保存先のキー
     * @param {string} label - メッセージに出す、データの呼び名
     * @returns {Object|null} まだ保存していなければ null
     * @throws {CorruptStoredDataError} JSON として読めないとき、オブジェクトでないとき
     */
    readItemOrNull(key, label) {
        const text = this.storage.getItem(key);
        if (text === null) {
            return null;
        }
        let value;
        try {
            value = JSON.parse(text);
        } catch (error) {
            if (!(error instanceof SyntaxError)) {
                throw error;
            }
            throw new CorruptStoredDataError(
                `ブラウザに保存されている${label}（${key}）が壊れていて読めません: ${error.message}`, { cause: error }
            );
        }
        if (!isPlainObject(value)) {
            throw new CorruptStoredDataError(`ブラウザに保存されている${label}（${key}）がオブジェクトではありません`);
        }
        return value;
    }

    /**
     * 値を JSON にして保存する。
     * @param {string} key - 保存先のキー
     * @param {string} label - メッセージに出す、データの呼び名
     * @param {Object} value
     * @throws {StoredDataWriteError}
     */
    writeItem(key, label, value) {
        const text = JSON.stringify(value);
        try {
            this.storage.setItem(key, text);
        } catch (error) {
            // 保存先は、容量の上限などで書き込みを断るときに DOMException を投げる
            if (!(error instanceof DOMException)) {
                throw error;
            }
            throw new StoredDataWriteError(
                `${label}をブラウザに保存できませんでした（${key}）: ${error.message}`, { cause: error }
            );
        }
    }
}

export { LocalStorageLibraryRepository };
