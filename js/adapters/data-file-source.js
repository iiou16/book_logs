// アプリと同じ場所に置かれたファイル（data/ 以下の蔵書ファイル・設定ファイル・ハイライトのファイル・Kindle の本の一覧とその取得の記録・読んだ位置の取得の記録、
// 共有ページのテンプレート）を読み込む
import { InvalidKindleFetchStatusError, InvalidReadingFetchStatusError } from '../domain/errors.js';
import { parseKindleFetchStatus } from '../domain/kindle-fetch-status.js';
import { parseLibraryFile } from '../domain/library-file.js';
import { parseReadingFetchStatus } from '../domain/reading-fetch-status.js';
import { DataFileReadError } from './errors.js';
import { parseKindleFile } from './kindle-file-parser.js';

const LIBRARY_FILE_URL = 'data/library.json';
const CONFIG_FILE_URL = 'data/config.json';
const HIGHLIGHT_INDEX_FILE_URL = 'data/highlights-index.json';
const HIGHLIGHT_FILES_URL = 'data/HighlightsASCII/';
const KINDLE_FILE_URL = 'data/kindle.json';
const KINDLE_FETCH_STATUS_FILE_URL = 'data/kindle-fetch-status.json';
const READING_FETCH_STATUS_FILE_URL = 'data/reading-fetch-status.json';
const SHARED_PAGE_TEMPLATE_URL = 'templates/bookshelf-template.html';
const HTTP_STATUS_NOT_FOUND = 404;

/**
 * ファイルを取得する。
 * @param {string} url
 * @param {RequestInit} requestOptions
 * @returns {Promise<Response>}
 * @throws {DataFileReadError} サーバーに届かなかったとき
 */
async function fetchFile(url, requestOptions) {
    try {
        return await fetch(url, requestOptions);
    } catch (error) {
        // fetch は、サーバーに届かないときに TypeError を投げる
        if (!(error instanceof TypeError)) {
            throw error;
        }
        throw new DataFileReadError(`${url} を取得できませんでした: ${error.message}`, { cause: error });
    }
}

/**
 * 置かれていないこともあるファイルの中身を取得する。
 * @param {string} url
 * @param {RequestInit} requestOptions
 * @returns {Promise<string|null>} ファイルの中身。置かれていなければ（404）null
 * @throws {DataFileReadError} サーバーに届かなかったとき、サーバーが 404 以外の失敗を返したとき、中身を受け取る途中で切れたとき
 */
async function fetchFileTextOrNull(url, requestOptions) {
    const response = await fetchFile(url, requestOptions);
    if (response.status === HTTP_STATUS_NOT_FOUND) {
        return null;
    }
    if (!response.ok) {
        throw new DataFileReadError(`${url} を取得できませんでした（HTTP ${response.status}）`);
    }
    try {
        return await response.text();
    } catch (error) {
        // 中身を受け取る途中で通信が切れると、TypeError で拒否される
        if (!(error instanceof TypeError)) {
            throw error;
        }
        throw new DataFileReadError(`${url} を受け取る途中で、通信が切れました`, { cause: error });
    }
}

/**
 * 文字列を JSON として読む。
 * @param {string} url - メッセージに出す、ファイルの場所
 * @param {string} text
 * @returns {*}
 * @throws {DataFileReadError} JSON として読めないとき
 */
function parseJsonFile(url, text) {
    try {
        return JSON.parse(text);
    } catch (error) {
        if (!(error instanceof SyntaxError)) {
            throw error;
        }
        throw new DataFileReadError(`${url} が JSON として読めません: ${error.message}`, { cause: error });
    }
}

/**
 * 蔵書ファイル（data/library.json）を読み込む。
 *
 * ファイルが置かれていないときと、中身が空のときは、蔵書ファイルがないものとして null を返す。
 * 初めて使うときは、どちらの状態もありうるためである。
 *
 * @param {{useCache: boolean}} options - useCache が false なら、ブラウザのキャッシュを使わずに取得する
 * @returns {Promise<import('../domain/library-file.js').ParsedLibraryFile|null>}
 * @throws {DataFileReadError} サーバーが 404 以外の失敗を返したとき、JSON として読めないとき
 * @throws {import('../domain/errors.js').InvalidLibraryFileError} 中身が蔵書ファイルの形でないとき
 */
async function fetchLibraryFileOrNull({ useCache }) {
    const text = await fetchFileTextOrNull(LIBRARY_FILE_URL, useCache ? {} : { cache: 'no-store' });
    if (text === null || text.trim() === '') {
        return null;
    }
    return parseLibraryFile(parseJsonFile(LIBRARY_FILE_URL, text));
}

/**
 * 設定ファイル（data/config.json）を読み込む。
 * @returns {Promise<Object>} 設定の項目と値
 * @throws {DataFileReadError} 取得できないとき、JSON として読めないとき
 */
async function fetchConfig() {
    const response = await fetchFile(CONFIG_FILE_URL, {});
    if (!response.ok) {
        throw new DataFileReadError(`${CONFIG_FILE_URL} を取得できませんでした（HTTP ${response.status}）`);
    }
    return parseJsonFile(CONFIG_FILE_URL, await response.text());
}

/**
 * 本の ID からハイライトのファイル名を引く一覧表（data/highlights-index.json）を読み込む。
 *
 * ハイライトを使わない人は一覧表を置かないので、置かれていないときは null を返す。
 * 一覧表はハイライトを取り込むたびに書き換わるので、ブラウザのキャッシュを使わずに取得する。
 *
 * @returns {Promise<Object<string, string>|null>} 本の ID をキー、ファイル名を値とする一覧表
 * @throws {DataFileReadError} サーバーが 404 以外の失敗を返したとき、JSON として読めないとき、中身が一覧表の形でないとき
 */
async function fetchHighlightIndexOrNull() {
    const text = await fetchFileTextOrNull(HIGHLIGHT_INDEX_FILE_URL, { cache: 'no-store' });
    if (text === null) {
        return null;
    }
    const index = parseJsonFile(HIGHLIGHT_INDEX_FILE_URL, text);
    const isIndex = typeof index === 'object' && index !== null && !Array.isArray(index)
        && Object.values(index).every(fileName => typeof fileName === 'string' && fileName !== '');
    if (!isIndex) {
        throw new DataFileReadError(`${HIGHLIGHT_INDEX_FILE_URL} が、本の ID とファイル名の一覧表になっていません`);
    }
    return index;
}

/**
 * ハイライトのファイル（data/HighlightsASCII/ 以下）の中身を読み込む。
 * @param {string} fileName - 一覧表に書かれているファイル名
 * @returns {Promise<string>} Markdown の文字列
 * @throws {DataFileReadError} 取得できないとき。一覧表にあるファイルは置かれているはずなので、ないときも含む
 */
async function fetchHighlightFile(fileName) {
    const url = `${HIGHLIGHT_FILES_URL}${fileName}`;
    const response = await fetchFile(url, {});
    if (!response.ok) {
        throw new DataFileReadError(`${url} を取得できませんでした（HTTP ${response.status}）`);
    }
    return response.text();
}

/**
 * Amazon から取得した Kindle の本の一覧（data/kindle.json）を読み込む。
 *
 * 自動の取得を使わない人は一覧を置かないので、置かれていないときは null を返す。
 * 一覧は取得のたびに書き換わるので、ブラウザのキャッシュを使わずに取得する。
 *
 * @returns {Promise<import('../domain/book.js').BookRecord[]|null>} 一覧にある順の本。同じ ID の本が重なっていても、そのまま返す
 * @throws {DataFileReadError} サーバーに届かなかったとき、サーバーが 404 以外の失敗を返したとき
 * @throws {import('./errors.js').KindleFileFormatError} 中身を本の配列として読めないとき
 */
async function fetchKindleBooksOrNull() {
    const text = await fetchFileTextOrNull(KINDLE_FILE_URL, { cache: 'no-store' });
    return text === null ? null : parseKindleFile(text);
}

/**
 * Kindle の本の一覧を取得した結果の記録（data/kindle-fetch-status.json）を読み込む。
 *
 * 記録は取得を試みるたびに書き換わるので、ブラウザのキャッシュを使わずに取得する。
 *
 * @returns {Promise<import('../domain/kindle-fetch-status.js').KindleFetchStatus|null>} 最後に取得を試みた結果。
 *     一度も試みていなければ（記録が置かれていなければ）null
 * @throws {DataFileReadError} サーバーに届かなかったとき、サーバーが 404 以外の失敗を返したとき、
 *     JSON として読めないとき、中身が記録の形でないとき
 */
async function fetchKindleFetchStatusOrNull() {
    const text = await fetchFileTextOrNull(KINDLE_FETCH_STATUS_FILE_URL, { cache: 'no-store' });
    if (text === null) {
        return null;
    }
    try {
        return parseKindleFetchStatus(parseJsonFile(KINDLE_FETCH_STATUS_FILE_URL, text));
    } catch (error) {
        if (!(error instanceof InvalidKindleFetchStatusError)) {
            throw error;
        }
        throw new DataFileReadError(`${KINDLE_FETCH_STATUS_FILE_URL} を読めません: ${error.message}`, { cause: error });
    }
}

/**
 * 読んだ位置を取得した結果の記録（data/reading-fetch-status.json）を読み込む。
 *
 * 記録は取得を試みるたびに書き換わるので、ブラウザのキャッシュを使わずに取得する。
 *
 * @returns {Promise<import('../domain/reading-fetch-status.js').ReadingFetchStatus|null>} 最後に取得を試みた結果。
 *     一度も試みていなければ（記録が置かれていなければ）null
 * @throws {DataFileReadError} サーバーに届かなかったとき、サーバーが 404 以外の失敗を返したとき、
 *     JSON として読めないとき、中身が記録の形でないとき
 */
async function fetchReadingFetchStatusOrNull() {
    const text = await fetchFileTextOrNull(READING_FETCH_STATUS_FILE_URL, { cache: 'no-store' });
    if (text === null) {
        return null;
    }
    try {
        return parseReadingFetchStatus(parseJsonFile(READING_FETCH_STATUS_FILE_URL, text));
    } catch (error) {
        if (!(error instanceof InvalidReadingFetchStatusError)) {
            throw error;
        }
        throw new DataFileReadError(`${READING_FETCH_STATUS_FILE_URL} を読めません: ${error.message}`, { cause: error });
    }
}

/**
 * 共有ページのテンプレート（templates/bookshelf-template.html）を読み込む。
 * @returns {Promise<string>} テンプレートの HTML。{{名前}} の形の置き換え箇所を持つ
 * @throws {DataFileReadError} サーバーに届かなかったとき、サーバーが失敗を返したとき（ファイルがないときを含む）
 */
async function fetchSharedPageTemplate() {
    const response = await fetchFile(SHARED_PAGE_TEMPLATE_URL, {});
    if (!response.ok) {
        throw new DataFileReadError(`${SHARED_PAGE_TEMPLATE_URL} を取得できませんでした（HTTP ${response.status}）`);
    }
    return response.text();
}

export {
    fetchLibraryFileOrNull, fetchConfig, fetchHighlightIndexOrNull, fetchHighlightFile, fetchKindleBooksOrNull,
    fetchKindleFetchStatusOrNull, fetchSharedPageTemplate, fetchReadingFetchStatusOrNull
};
