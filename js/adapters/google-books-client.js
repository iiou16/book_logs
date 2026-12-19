/**
 * Google Books への問い合わせ。本のタイトル・著者・表紙の URL を調べる。
 */
import { GoogleBooksRequestError } from './errors.js';

const VOLUMES_URL = 'https://www.googleapis.com/books/v1/volumes';
/** 表紙の画像の大きさの名前。大きいものから順に探す */
const COVER_IMAGE_SIZES = ['extraLarge', 'large', 'medium', 'small', 'thumbnail'];

/**
 * Google Books で見つかった本。
 * @typedef {Object} GoogleBooksVolume
 * @property {string|null} title - タイトル。Google Books が持っていなければ null
 * @property {string|null} authors - 著者を「, 」でつないだもの。Google Books が持っていなければ null
 * @property {string|null} coverImageUrl - 表紙の画像の URL のうち、いちばん大きいもの。画像がなければ null
 */

/**
 * Google Books に問い合わせて、JSON の答えを返す。
 * @param {typeof fetch} fetchFunction
 * @param {string} url
 * @returns {Promise<Object>}
 * @throws {GoogleBooksRequestError} 通信できないとき、サーバーが失敗を返したとき、答えを JSON のオブジェクトとして読めないとき
 */
async function requestJson(fetchFunction, url) {
    let response;
    try {
        response = await fetchFunction(url);
    } catch (error) {
        // fetch は、通信できないときに TypeError で拒否する
        if (!(error instanceof TypeError)) {
            throw error;
        }
        throw new GoogleBooksRequestError(`Google Books に接続できません: ${url}`, { cause: error });
    }
    if (!response.ok) {
        throw new GoogleBooksRequestError(`Google Books が失敗を返しました（HTTP ${response.status}）: ${url}`);
    }

    let data;
    try {
        data = await response.json();
    } catch (error) {
        // 本文が JSON でなければ SyntaxError、本文を受け取る途中で通信が切れれば TypeError で拒否する
        if (!(error instanceof SyntaxError || error instanceof TypeError)) {
            throw error;
        }
        throw new GoogleBooksRequestError(`Google Books の答えを JSON として読めません: ${url}`, { cause: error });
    }
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
        throw new GoogleBooksRequestError(`Google Books の答えの形が違います: ${url}`);
    }
    return data;
}

/**
 * Google Books の答えの 1 冊分を、アプリで使う形に変える。
 * @param {unknown} volume - 答えの中の 1 冊分。volumeInfo を持つオブジェクト
 * @param {string} url - 失敗を伝えるときに添える、問い合わせ先
 * @returns {GoogleBooksVolume}
 * @throws {GoogleBooksRequestError} volumeInfo がないとき
 */
function toVolume(volume, url) {
    const volumeInfo = volume?.volumeInfo;
    if (volumeInfo === null || typeof volumeInfo !== 'object') {
        throw new GoogleBooksRequestError(`Google Books の答えに本の情報（volumeInfo）がありません: ${url}`);
    }
    // title、authors、imageLinks は、Google Books の API で省略されうる項目
    const imageLinks = volumeInfo.imageLinks ?? {};
    const coverImageSize = COVER_IMAGE_SIZES.find(size => typeof imageLinks[size] === 'string');
    return {
        title: typeof volumeInfo.title === 'string' ? volumeInfo.title : null,
        authors: Array.isArray(volumeInfo.authors) ? volumeInfo.authors.join(', ') : null,
        coverImageUrl: coverImageSize === undefined ? null : imageLinks[coverImageSize]
    };
}

class GoogleBooksClient {
    /**
     * @param {typeof fetch} fetchFunction - 問い合わせに使う fetch
     */
    constructor(fetchFunction) {
        this.fetchFunction = fetchFunction;
    }

    /**
     * 商品コードから本を探す。ISBN として探し、見つからなければ、語として探す。
     * @param {string} productCode - ASIN か ISBN-10
     * @returns {Promise<GoogleBooksVolume|null>} 最初に見つかった本。どちらの探し方でも見つからなければ null
     * @throws {GoogleBooksRequestError} 問い合わせに失敗したとき
     */
    async findVolumeByProductCodeOrNull(productCode) {
        for (const query of [`isbn:${productCode}`, productCode]) {
            const url = `${VOLUMES_URL}?q=${encodeURIComponent(query)}`;
            // items は、見つかった本がないと省略される
            const { items } = await requestJson(this.fetchFunction, url);
            if (Array.isArray(items) && items.length > 0) {
                return toVolume(items[0], url);
            }
        }
        return null;
    }

    /**
     * ボリューム ID の本を取得する。
     * @param {string} volumeId
     * @returns {Promise<GoogleBooksVolume>}
     * @throws {GoogleBooksRequestError} 問い合わせに失敗したとき。その ID の本がないときも含む
     */
    async getVolume(volumeId) {
        const url = `${VOLUMES_URL}/${encodeURIComponent(volumeId)}`;
        return toVolume(await requestJson(this.fetchFunction, url), url);
    }
}

export { GoogleBooksClient };
