// 蔵書とユーザーデータを、サーバーのデータベースに保存し、読み込む
import { createBookRecord } from '../domain/book.js';
import { createLibrary } from '../domain/library.js';
import { InvalidBookRecordError } from '../domain/errors.js';
import { isPlainObject } from '../domain/plain-object.js';
import { ServerRequestError, StoredDataReadError, StoredDataWriteError } from './errors.js';
import { requestServerApi } from './server-api.js';

const LIBRARY_API_PATH = 'api/library';
const IMPORT_API_PATH = 'api/import';

/** 通信が途中で切れて、書き込めたかどうかをサーバーから聞けなかったときに、理由に添える案内 */
const UNKNOWN_RESULT_HINT = '保存できたかどうかを確かめられませんでした。ページを再読み込みして、今の内容を確かめてください';

/**
 * @typedef {Object} StoredData
 * @property {import('../domain/library.js').Library} library - 保存されている蔵書
 * @property {Object} userData - 保存されているユーザーデータ（本棚・メモ・並び順・シリーズ設定・表示設定）。
 *     項目の形は確かめていない
 */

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

/**
 * 蔵書とユーザーデータの保存先のうち、サーバーのデータベースを使うもの。
 * サーバーに届かない、断られた、応答が読めない、という失敗は、StoredDataReadError か StoredDataWriteError に変えて投げる。
 *
 * 読んだとき・書いたときにサーバーが返す版を覚え、次の保存に添える。ほかのタブやブラウザが先に書き換えていたら、
 * サーバーが保存を断るので、古い内容で上書きしない。保存する前に、loadOrNull か importData を呼ぶこと。
 */
/**
 * サーバーの応答から、蔵書とユーザーデータの版を読む。
 * @param {*} payload - 応答の本文
 * @param {typeof StoredDataReadError|typeof StoredDataWriteError} ErrorClass - 版がないときに投げる例外
 * @returns {string}
 * @throws 版が、空でない文字列でないときに、ErrorClass の例外を投げる
 */
function readRevision(payload, ErrorClass) {
    if (!isPlainObject(payload) || typeof payload.revision !== 'string' || payload.revision === '') {
        throw new ErrorClass(`サーバーの応答に、データの版（revision）がありません。${UNKNOWN_RESULT_HINT}`);
    }
    return payload.revision;
}

class ServerLibraryRepository {
    /**
     * @param {(url: string, init: RequestInit) => Promise<Response>} fetchFunction - 要求を送る関数。ブラウザでは fetch を包んで渡す
     */
    constructor(fetchFunction) {
        this.fetchFunction = fetchFunction;
        /** @type {string|null} 最後に読んだ・書いたときの、蔵書とユーザーデータの版。まだ読んでいなければ null */
        this.revision = null;
    }

    /**
     * データベースに保存されている蔵書とユーザーデータを読む。
     * @returns {Promise<StoredData|null>} データベースに、まだ何も取り込んでいなければ null
     * @throws {StoredDataReadError} サーバーに届かないとき、サーバーが失敗を返したとき、応答が読める形でないとき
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
        const library = readLibrary(payload.library);
        this.revision = readRevision(payload, StoredDataReadError);
        return { library, userData: payload.userData };
    }

    /**
     * 蔵書とユーザーデータのうち、直前の状態から変わったほうを保存する。
     * 両方が変わったときは、両方が保存されるか、どちらも保存されないかのどちらかになる。
     *
     * @param {import('../usecases/library-session.js').LibrarySnapshot} snapshot - 保存する状態
     * @param {import('../usecases/library-session.js').LibrarySnapshot} previous - 直前の状態。
     *     これと同じオブジェクトのままの蔵書・ユーザーデータは、変わっていないものとして送らない
     * @returns {Promise<void>}
     * @throws {StoredDataWriteError} サーバーが保存を断ったとき（ほかのタブやブラウザが先に書き換えていたときを含む）と、
     *     サーバーに届かないとき。断られたときは、データベースは呼ぶ前の内容のままである。
     *     通信が途中で切れたときは、保存されている場合がある
     */
    async save(snapshot, previous) {
        if (this.revision === null) {
            throw new Error('保存先を読む前に、保存しようとしました');
        }
        const body = { baseRevision: this.revision };
        if (snapshot.library !== previous.library) {
            body.library = snapshot.library;
        }
        if (snapshot.userData !== previous.userData) {
            body.userData = snapshot.userData;
        }
        if (!Object.hasOwn(body, 'library') && !Object.hasOwn(body, 'userData')) {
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
     * @throws {StoredDataWriteError} サーバーが取り込みを断ったときと、サーバーに届かないとき。
     *     断られたときは、データベースは呼ぶ前の内容のままである。通信が途中で切れたときは、取り込まれている場合がある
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
     * 書き込みの要求を送り、サーバーが返した版を覚える。
     * @param {import('./server-api.js').ServerApiRequest} request
     * @param {string} failureLabel - 失敗したときのメッセージの書き出し
     * @throws {StoredDataWriteError}
     */
    async write(request, failureLabel) {
        let payload;
        try {
            payload = await requestServerApi(this.fetchFunction, request);
        } catch (error) {
            if (!(error instanceof ServerRequestError)) {
                throw error;
            }
            // サーバーが失敗の種類を返していないのは、応答を受け取れなかったときである。書き込めている場合がある
            const hint = error.code === null ? `\n${UNKNOWN_RESULT_HINT}` : '';
            throw new StoredDataWriteError(`${failureLabel}: ${error.message}${hint}`, { cause: error });
        }
        this.revision = readRevision(payload, StoredDataWriteError);
    }
}

export { ServerLibraryRepository };
