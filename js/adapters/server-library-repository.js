// 蔵書とユーザーデータを、サーバーのデータベースに保存し、読み込む
import { createBookRecord } from '../domain/book.js';
import { createLibrary } from '../domain/library.js';
import { InvalidBookRecordError } from '../domain/errors.js';
import { ServerRequestError, StoredDataReadError, StoredDataWriteError } from './errors.js';
import { requestServerApi } from './server-api.js';

const LIBRARY_API_PATH = 'api/library';
const IMPORT_API_PATH = 'api/import';

/**
 * @typedef {Object} StoredData
 * @property {import('../domain/library.js').Library} library - 保存されている蔵書
 * @property {Object} userData - 保存されているユーザーデータ（本棚・メモ・並び順・シリーズ設定・表示設定）。
 *     項目の形は確かめていない
 */

/**
 * 値が、キーと値を持つふつうのオブジェクトかどうかを返す。
 * @param {*} value
 * @returns {boolean} null と配列は false
 */
function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * サーバーが返した蔵書を、アプリの中で使う形にする。
 * @param {*} library - 応答の library
 * @returns {import('../domain/library.js').Library} 冊数の集計は、本から数え直す
 * @throws {StoredDataReadError} 形が違うとき、本として扱えないデータを含むとき
 */
function readLibrary(library) {
    if (!isPlainObject(library) || !Array.isArray(library.books) || !isPlainObject(library.metadata)) {
        throw new StoredDataReadError('サーバーが返した蔵書が、読める形ではありません');
    }
    try {
        return createLibrary(library.books.map(book => createBookRecord(book, null)), library.metadata.lastImportDate);
    } catch (error) {
        if (!(error instanceof InvalidBookRecordError)) {
            throw error;
        }
        throw new StoredDataReadError(
            `サーバーが返した蔵書に、本として扱えないデータがあります: ${error.message}`, { cause: error }
        );
    }
}

class ServerLibraryRepository {
    /**
     * @param {(url: string, init: RequestInit) => Promise<Response>} fetchFunction - 要求を送る関数。ブラウザでは fetch を包んで渡す
     */
    constructor(fetchFunction) {
        this.fetchFunction = fetchFunction;
    }

    /**
     * データベースに保存されている蔵書とユーザーデータを読む。
     * @returns {Promise<StoredData|null>} データベースに、まだ何も取り込んでいなければ null
     * @throws {StoredDataReadError} サーバーに届かないとき、応答が読める形でないとき
     */
    async loadOrNull() {
        let payload;
        try {
            payload = await requestServerApi(this.fetchFunction, { method: 'GET', path: LIBRARY_API_PATH });
        } catch (error) {
            if (!(error instanceof ServerRequestError)) {
                throw error;
            }
            throw new StoredDataReadError(`データベースから読み込めませんでした: ${error.message}`, { cause: error });
        }
        if (!isPlainObject(payload) || typeof payload.initialized !== 'boolean') {
            throw new StoredDataReadError('サーバーの応答が、読める形ではありません（initialized がありません）');
        }
        if (!payload.initialized) {
            return null;
        }
        if (!isPlainObject(payload.userData)) {
            throw new StoredDataReadError('サーバーが返したユーザーデータが、オブジェクトではありません');
        }
        return { library: readLibrary(payload.library), userData: payload.userData };
    }

    /**
     * 蔵書とユーザーデータのうち、直前の状態から変わったほうを保存する。
     * 両方が変わったときは、両方が保存されるか、どちらも保存されないかのどちらかになる。
     *
     * @param {import('../usecases/library-session.js').LibrarySnapshot} snapshot - 保存する状態
     * @param {import('../usecases/library-session.js').LibrarySnapshot} previous - 直前の状態。
     *     これと同じオブジェクトのままの蔵書・ユーザーデータは、変わっていないものとして送らない
     * @returns {Promise<void>}
     * @throws {StoredDataWriteError} サーバーに届かないとき、サーバーが保存を断ったとき。データベースは呼ぶ前の内容のままである
     */
    async save(snapshot, previous) {
        const body = {};
        if (snapshot.library !== previous.library) {
            body.library = snapshot.library;
        }
        if (snapshot.userData !== previous.userData) {
            body.userData = snapshot.userData;
        }
        if (Object.keys(body).length === 0) {
            return;
        }
        await this.write({ method: 'PUT', path: LIBRARY_API_PATH, body }, 'データベースに保存できませんでした');
    }

    /**
     * 蔵書・ユーザーデータ・確かめ済みの Kindle の本の ID を、まとめてデータベースへ取り込む。
     * すべてが入るか、何も入らないかのどちらかになる。
     *
     * @param {import('../usecases/legacy-data.js').LegacyData} data - 取り込むデータ
     * @param {{replaceExisting: boolean}} options - replaceExisting が true なら、取り込み済みのデータベースの中身を置き換える。
     *     false なら、取り込み済みのときに断る
     * @returns {Promise<void>}
     * @throws {StoredDataWriteError} サーバーに届かないとき、サーバーが取り込みを断ったとき。データベースは呼ぶ前の内容のままである
     */
    async importData(data, { replaceExisting }) {
        const body = {
            library: data.library,
            userData: data.userData,
            knownKindleBookIds: data.knownKindleBookIds,
            replaceExisting
        };
        await this.write({ method: 'POST', path: IMPORT_API_PATH, body }, 'データベースに取り込めませんでした');
    }

    /**
     * 書き込みの要求を送る。
     * @param {import('./server-api.js').ServerApiRequest} request
     * @param {string} failureLabel - 失敗したときのメッセージの書き出し
     * @throws {StoredDataWriteError}
     */
    async write(request, failureLabel) {
        try {
            await requestServerApi(this.fetchFunction, request);
        } catch (error) {
            if (!(error instanceof ServerRequestError)) {
                throw error;
            }
            throw new StoredDataWriteError(`${failureLabel}: ${error.message}`, { cause: error });
        }
    }
}

export { ServerLibraryRepository };
