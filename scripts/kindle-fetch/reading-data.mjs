// Kindle for Web の応答と画面から、本の一覧、読んだ位置、読んだ日を読み取る。ブラウザは使わない
import { KindleResponseFormatError } from './errors.mjs';

/**
 * 項目の名前の前後の引用符。本の画面の HTML では、スクリプトの中の文字列として `\x22` と書かれ、
 * 素の JSON では `"`、属性の中では `&quot;` と書かれる
 */
const QUOTE_PATTERN = String.raw`(?:\\x22|"|&quot;)`;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 「最近の順」の 1 冊。
 * @typedef {Object} RecencyItem
 * @property {string} asin
 * @property {boolean} isManga - 漫画か。漫画は、本の画面の場所と、位置の項目が違う
 */

/**
 * 「最近の順」の問い合わせの、1 回分の応答。
 * @typedef {Object} RecencyPage
 * @property {{asin: string, mangaOrComic: boolean}[]} items - 応答の順の本。mangaOrComic は、Amazon が漫画としているか
 * @property {string|null} nextPaginationToken - 続きを問い合わせるときに渡す印。続きがなければ null
 */

/**
 * 「最近の順」の問い合わせの応答を、JSON として読み、本の並びを確かめる。
 * @param {string} responseText - 応答の本文
 * @returns {{itemsList: {asin: string, mangaOrComicAsin?: *}[], paginationToken?: *}} 応答のオブジェクト
 * @throws {KindleResponseFormatError} JSON として読めないとき、itemsList が配列でないとき、asin のない本があるとき。
 *     応答の本文は、メッセージに入れない
 */
function parseRecencyResponse(responseText) {
    let response;
    try {
        response = JSON.parse(responseText);
    } catch (error) {
        if (!(error instanceof SyntaxError)) {
            throw error;
        }
        throw new KindleResponseFormatError(
            '「最近の順」の応答を JSON として読めません。サインインの期限が切れたか、Kindle for Web の作りが変わった可能性があります',
            { cause: error }
        );
    }
    const items = response?.itemsList;
    if (!Array.isArray(items) || !items.every(item => typeof item?.asin === 'string' && item.asin !== '')) {
        throw new KindleResponseFormatError('「最近の順」の応答に、本の一覧（itemsList）がありません。Kindle for Web の作りが変わった可能性があります');
    }
    return response;
}

/**
 * 「最近の順」の問い合わせの応答を読む。
 * @param {string} responseText - 応答の本文
 * @returns {RecencyItem[]} 応答の順（最近、開いたか買った順）の本
 * @throws {KindleResponseFormatError} JSON として読めないとき、itemsList が配列でないとき、asin のない本があるとき。
 *     応答の本文は、メッセージに入れない
 */
function parseRecencyList(responseText) {
    return parseRecencyResponse(responseText).itemsList.map(item => ({ asin: item.asin, isManga: item.mangaOrComicAsin === true }));
}

/**
 * 「最近の順」の問い合わせの 1 回分の応答を、続きの印と合わせて読む。蔵書のすべての本をたどるのに使う。
 * @param {string} responseText - 応答の本文
 * @returns {RecencyPage}
 * @throws {KindleResponseFormatError} JSON として読めないとき、itemsList が配列でないとき、asin のない本があるとき、
 *     漫画かどうかの値（mangaOrComicAsin）が真偽値でない本があるとき、
 *     続きの印（paginationToken）が、空でない文字列でも、ないことを表す値（undefined、null）でもないとき
 */
function parseRecencyPage(responseText) {
    const response = parseRecencyResponse(responseText);
    const token = response.paginationToken;
    const hasNoToken = token === undefined || token === null;
    if (!hasNoToken && (typeof token !== 'string' || token === '')) {
        throw new KindleResponseFormatError('「最近の順」の応答の、続きの印（paginationToken）を読めません。Kindle for Web の作りが変わった可能性があります');
    }
    // 値を読めない本を、値なしとして受け取ると、一覧になかった本と区別できないまま、探し終えたことになる
    if (!response.itemsList.every(item => typeof item.mangaOrComicAsin === 'boolean')) {
        throw new KindleResponseFormatError(
            '「最近の順」の応答に、漫画かどうかの値（mangaOrComicAsin）が真偽値でない本があります。Kindle for Web の作りが変わった可能性があります'
        );
    }
    return {
        items: response.itemsList.map(item => ({ asin: item.asin, mangaOrComic: item.mangaOrComicAsin })),
        nextPaginationToken: hasNoToken ? null : token
    };
}

/**
 * HTML から、項目の名前の後ろの整数を拾う。まわりの JSON の全体は読まない
 * （本の中身を受け取るためのトークンなど、要らない値が入っていて、形も変わりやすい）。
 *
 * 値が、0 以上の整数だけでできていないとき（小数、指数の書き方、大きすぎる数など）は、見つからなかったものとして扱う。
 * 数字の先頭だけを値として受け取ると、誤った位置が、書き換えない控えに残るためである。
 *
 * @param {string} html
 * @param {string} fieldName - 項目の名前
 * @returns {number|null} 見つからないか、0 以上の整数として読めなければ null
 */
function findIntegerFieldOrNull(html, fieldName) {
    const matched = new RegExp(`${QUOTE_PATTERN}${fieldName}${QUOTE_PATTERN}\\s*:\\s*(\\d+)\\s*(?:[,}]|$)`).exec(html);
    if (matched === null || !Number.isSafeInteger(Number(matched[1]))) {
        return null;
    }
    return Number(matched[1]);
}

/**
 * 本の画面の HTML から、読んだ位置と、終わりの位置を読む。
 * @param {string} html - 本の画面の HTML
 * @param {boolean} isManga - 漫画か。漫画は、終わりの位置を持たない
 * @returns {{position: number|null, endPosition: number|null}} position は、読んだ位置の項目が見つからなければ null。
 *     endPosition は、漫画のときと、項目が見つからないときは null
 */
function readPositionFromBookHtml(html, isManga) {
    if (isManga) {
        return { position: findIntegerFieldOrNull(html, 'mrpr'), endPosition: null };
    }
    return {
        position: findIntegerFieldOrNull(html, 'mostRecentPositionRead'),
        endPosition: findIntegerFieldOrNull(html, 'endReadingPosition')
    };
}

/**
 * 読書インサイトの画面が持つ、読んだ日を読む。
 * @param {*} value - 画面の `window.ReadingInsights.preloadedData.days_read` の値
 * @returns {string[]} 読んだ日（YYYY-MM-DD）
 * @throws {KindleResponseFormatError} 日付の文字列の配列でないとき
 */
function parseDaysRead(value) {
    if (!Array.isArray(value) || !value.every(day => typeof day === 'string' && DAY_PATTERN.test(day))) {
        throw new KindleResponseFormatError('読書インサイトの画面に、読んだ日（days_read）がありません。画面の作りが変わった可能性があります');
    }
    return [...value];
}

export { parseRecencyList, parseRecencyPage, readPositionFromBookHtml, parseDaysRead };
