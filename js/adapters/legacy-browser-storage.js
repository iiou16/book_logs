// データをブラウザ（localStorage）に保存していたころのデータを読む。サーバーのデータベースへ移すときにだけ使う
import { createBookRecord } from '../domain/book.js';
import { createLibrary } from '../domain/library.js';
import { InvalidBookRecordError } from '../domain/errors.js';
import { CorruptStoredDataError, StoredDataWriteError } from './errors.js';
import { LEGACY_STORAGE_KEYS, STORAGE_KEYS, migrateLegacyStorageKeys } from './storage-keys.js';

/** データを保存していたキー。さらに旧い名前のキーも含む */
const DATA_KEYS = Object.freeze([
    STORAGE_KEYS.library, STORAGE_KEYS.userData, STORAGE_KEYS.knownKindleBookIds, ...Object.values(LEGACY_STORAGE_KEYS)
]);

/**
 * @typedef {Object} LegacyStoredData
 * @property {import('../domain/library.js').Library|null} library - 保存されている蔵書。保存していなければ null
 * @property {Object|null} userData - 保存されているユーザーデータ（本棚・メモ・並び順・シリーズ設定・表示設定）。
 *     保存していなければ null。項目の形は確かめていない
 * @property {string[]|null} knownKindleBookIds - 自動の取り込みで確かめ済みの、Kindle の本の ID。保存していなければ null
 */

/**
 * 値が、キーと値を持つふつうのオブジェクトかどうかを返す。
 * @param {*} value
 * @returns {boolean} null と配列は false
 */
function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

class LegacyBrowserStorage {
    /**
     * @param {Storage} storage - データを保存していた場所。ブラウザでは localStorage を渡す
     */
    constructor(storage) {
        this.storage = storage;
    }

    /**
     * データベースへ取り込んでいないデータが、ブラウザに残っているかを返す。
     * @returns {boolean} データのキーが 1 つでもあり、取り込み済みの印がなければ true
     */
    hasUnimportedData() {
        return this.storage.getItem(STORAGE_KEYS.importedToDatabaseAt) === null
            && DATA_KEYS.some(key => this.storage.getItem(key) !== null);
    }

    /**
     * ブラウザに残っているデータを、取り込み済み（または、取り込まないと決めたもの）として印を付ける。データは消さない。
     * @param {Date} markedAt - 印として書く日時
     * @throws {StoredDataWriteError} ブラウザが書き込みを受け付けなかったとき（容量の上限など）
     */
    markImported(markedAt) {
        const key = STORAGE_KEYS.importedToDatabaseAt;
        try {
            this.storage.setItem(key, markedAt.toISOString());
        } catch (error) {
            // 保存先は、容量の上限などで書き込みを断るときに DOMException を投げる
            if (!(error instanceof DOMException)) {
                throw error;
            }
            throw new StoredDataWriteError(
                `データベースへ取り込んだことを、ブラウザに記録できませんでした（${key}）: ${error.message}`, { cause: error }
            );
        }
    }

    /**
     * ブラウザに残っている蔵書・ユーザーデータ・確かめ済みの Kindle の本の ID を読む。
     * さらに旧い名前のキーで保存されたデータは、先に今の名前のキーへ移す。
     *
     * @returns {LegacyStoredData}
     * @throws {import('./storage-keys.js').StorageKeyConflictError} 旧い名前のキーと今の名前のキーの両方にデータがあるとき
     * @throws {CorruptStoredDataError} データが JSON として読めないとき、形が違うとき、本として扱えないデータを含むとき
     */
    load() {
        migrateLegacyStorageKeys(this.storage);
        return {
            library: this.loadLibraryOrNull(),
            userData: this.readObjectOrNull(STORAGE_KEYS.userData, 'ユーザーデータ'),
            knownKindleBookIds: this.loadKnownKindleBookIdsOrNull()
        };
    }

    /**
     * @returns {import('../domain/library.js').Library|null}
     * @throws {CorruptStoredDataError}
     */
    loadLibraryOrNull() {
        const stored = this.readObjectOrNull(STORAGE_KEYS.library, '蔵書');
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
     * @returns {string[]|null}
     * @throws {CorruptStoredDataError} JSON として読めないとき、文字列の配列でないとき
     */
    loadKnownKindleBookIdsOrNull() {
        const key = STORAGE_KEYS.knownKindleBookIds;
        const text = this.storage.getItem(key);
        if (text === null) {
            return null;
        }
        const bookIds = this.parseStoredJson(key, '確かめ済みの Kindle の本の ID', text);
        if (!Array.isArray(bookIds) || !bookIds.every(bookId => typeof bookId === 'string')) {
            throw new CorruptStoredDataError(
                `ブラウザに保存されている、確かめ済みの Kindle の本の ID（${key}）が、文字列の配列ではありません`
            );
        }
        return bookIds;
    }

    /**
     * 保存されている値を、オブジェクトとして読む。
     * @param {string} key - 保存先のキー
     * @param {string} label - メッセージに出す、データの呼び名
     * @returns {Object|null} 保存していなければ null
     * @throws {CorruptStoredDataError} JSON として読めないとき、オブジェクトでないとき
     */
    readObjectOrNull(key, label) {
        const text = this.storage.getItem(key);
        if (text === null) {
            return null;
        }
        const value = this.parseStoredJson(key, label, text);
        if (!isPlainObject(value)) {
            throw new CorruptStoredDataError(`ブラウザに保存されている${label}（${key}）がオブジェクトではありません`);
        }
        return value;
    }

    /**
     * 保存されていた文字列を JSON として読む。
     * @param {string} key - 保存先のキー
     * @param {string} label - メッセージに出す、データの呼び名
     * @param {string} text - 保存されていた文字列
     * @returns {*}
     * @throws {CorruptStoredDataError} JSON として読めないとき
     */
    parseStoredJson(key, label, text) {
        try {
            return JSON.parse(text);
        } catch (error) {
            if (!(error instanceof SyntaxError)) {
                throw error;
            }
            throw new CorruptStoredDataError(
                `ブラウザに保存されている${label}（${key}）が壊れていて読めません: ${error.message}`, { cause: error }
            );
        }
    }
}

export { LegacyBrowserStorage };
