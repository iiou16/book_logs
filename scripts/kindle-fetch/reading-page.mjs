// Kindle for Web と、読書インサイトの画面の操作。サインイン済みのブラウザのページを受け取って使う
import { KindleRequestTimeoutError, KindleResponseFormatError, KindleSignInRequiredError } from './errors.mjs';

/** Kindle for Web。読んだ位置を取得する先 */
const KINDLE_READER_ORIGIN = 'https://read.amazon.co.jp';
const LIBRARY_PATH = '/kindle-library';
const RECENCY_LIST_PATH = '/kindle-library/search';
/** 「最近の順」の先頭から受け取るときに付ける指定。続きは、応答の続きの印を paginationToken で渡す */
const FIRST_PAGE_QUERY = 'cursor=0';
/** 「最近の順」の 1 回の問い合わせで受け取る冊数。Kindle for Web の画面が使っている値 */
const RECENCY_PAGE_SIZE = 50;
const INSIGHTS_PATH = '/kindle/reading/insights';
const HTTP_STATUS_OK = 200;
const MILLISECONDS_PER_SECOND = 1000;

/**
 * 画面の中から送った求めの結果。
 * @typedef {{outcome: 'ok', status: number, text: string}|{outcome: 'timeout'}|{outcome: 'network'}} InPageResponse
 */

/**
 * 本の画面の HTML を求めた結果。失敗は、理由の種類で表す。
 * @typedef {{outcome: 'ok', html: string}|{outcome: 'http-status', status: number}|{outcome: 'timeout'}|{outcome: 'network'}|{outcome: 'page-failed'}} BookHtmlResult
 *     page-failed は、画面そのものを使えなくなったとき（ウィンドウが閉じられた、ページが落ちた、など）
 */

/**
 * 今いる画面が、求めた画面かを返す。サインインしていないと、別のサイトか、別のパス（サインインの画面）へ移される。
 * @param {string} currentUrl - 今いる画面の URL
 * @param {string} origin - 開こうとしたサイト
 * @param {string} pathPrefix - 開こうとした画面のパスの先頭
 * @returns {boolean}
 */
function isOnPage(currentUrl, origin, pathPrefix) {
    const url = new URL(currentUrl);
    return url.origin === new URL(origin).origin && url.pathname.startsWith(pathPrefix);
}

/**
 * 画面の中から、求めを送って、本文を受け取る。
 * サインインの情報（Cookie）をブラウザに持たせたまま使い、スクリプトの側に取り出さないためである。
 * @param {import('@playwright/test').Page} page - 同じサイトの画面を開いているページ
 * @param {string} url - 求める先
 * @param {number} timeoutMs - 応答を待つ時間の上限（ミリ秒）
 * @returns {Promise<InPageResponse>}
 */
function fetchTextInPage(page, url, timeoutMs) {
    return page.evaluate(async ({ target, timeout }) => {
        try {
            const fetched = await fetch(target, { credentials: 'include', signal: AbortSignal.timeout(timeout) });
            return { outcome: 'ok', status: fetched.status, text: await fetched.text() };
        } catch (error) {
            if (error instanceof DOMException && error.name === 'TimeoutError') {
                return { outcome: 'timeout' };
            }
            // 画面の中の fetch は、通信できないときに TypeError を投げる
            if (error instanceof TypeError) {
                return { outcome: 'network' };
            }
            throw error;
        }
    }, { target: url, timeout: timeoutMs });
}

/**
 * Kindle for Web の本の一覧を開く。
 * @param {import('@playwright/test').Page} page
 * @param {string} readerOrigin - 画面を開くサイト。ふだんは KINDLE_READER_ORIGIN を渡す
 * @returns {Promise<void>}
 * @throws {KindleSignInRequiredError} サインインの画面へ移されたとき
 * @throws {KindleResponseFormatError} 画面を開けなかったとき（つながらない、開き終わらない、ウィンドウが閉じられた、など）
 */
async function openKindleLibrary(page, readerOrigin) {
    try {
        await page.goto(`${readerOrigin}${LIBRARY_PATH}`);
    } catch (error) {
        // 画面を開けない失敗は、どの種類でも、ブラウザを動かす部品の例外をここで自分たちの例外に変える。
        // 呼び出した側が、Kindle for Web の側の失敗として見分けられるようにするためである
        if (!(error instanceof Error)) {
            throw error;
        }
        throw new KindleResponseFormatError(
            `Kindle for Web の本の一覧の画面を開けませんでした（${error.message.split('\n')[0]}）。通信の状態を確かめてください`,
            { cause: error }
        );
    }
    if (!isOnPage(page.url(), readerOrigin, LIBRARY_PATH)) {
        throw new KindleSignInRequiredError(
            'Amazon にサインインしていないか、サインインの期限が切れています。'
            + '「scripts/fetch-kindle-library.sh login」を実行して、サインインし直してください'
        );
    }
}

/**
 * 「最近の順」（最近、開いたか買った順）の本の一覧を、1 回分だけ問い合わせる。1 回分は、50 冊まで。
 * @param {import('@playwright/test').Page} page - Kindle for Web の本の一覧を開いているページ
 * @param {string} readerOrigin - openKindleLibrary に渡したサイト
 * @param {{paginationToken: string|null, timeoutMs: number}} request - paginationToken は、前の回の応答にあった続きの印。
 *     先頭から受け取るなら null。timeoutMs は、応答を待つ時間の上限（ミリ秒）
 * @returns {Promise<string>} 応答の本文
 * @throws {KindleRequestTimeoutError} 上限の時間までに、応答を受け取り終えなかったとき
 * @throws {KindleResponseFormatError} Amazon が成功以外の状態を返したとき、通信できなかったとき
 */
async function requestRecencyPage(page, readerOrigin, { paginationToken, timeoutMs }) {
    const position = paginationToken === null ? FIRST_PAGE_QUERY : `paginationToken=${encodeURIComponent(paginationToken)}`;
    const query = `query=&libraryType=BOOKS&${position}&sortType=recency&querySize=${RECENCY_PAGE_SIZE}`;
    const response = await fetchTextInPage(page, `${readerOrigin}${RECENCY_LIST_PATH}?${query}`, timeoutMs);
    if (response.outcome === 'timeout') {
        throw new KindleRequestTimeoutError(
            `「最近の順」の問い合わせに、Amazon が ${timeoutMs / MILLISECONDS_PER_SECOND} 秒たっても応答しませんでした`
        );
    }
    if (response.outcome === 'network') {
        throw new KindleResponseFormatError('「最近の順」の問い合わせを、Amazon に送れませんでした。通信の状態を確かめてください');
    }
    if (response.status !== HTTP_STATUS_OK) {
        throw new KindleResponseFormatError(`「最近の順」の問い合わせに、Amazon が HTTP ${response.status} を返しました`);
    }
    return response.text;
}

/**
 * 「最近の順」の本の一覧の、先頭の 1 回分だけを問い合わせる。
 * @param {import('@playwright/test').Page} page - Kindle for Web の本の一覧を開いているページ
 * @param {string} readerOrigin - openKindleLibrary に渡したサイト
 * @param {number} timeoutMs - 応答を待つ時間の上限（ミリ秒）
 * @returns {Promise<string>} 応答の本文
 * @throws {KindleRequestTimeoutError} 上限の時間までに、応答を受け取り終えなかったとき
 * @throws {KindleResponseFormatError} Amazon が成功以外の状態を返したとき、通信できなかったとき
 */
function requestRecencyList(page, readerOrigin, timeoutMs) {
    return requestRecencyPage(page, readerOrigin, { paginationToken: null, timeoutMs });
}

/**
 * 本の画面の HTML を受け取る。ページは移動しないので、本の画面は表示されない。
 * @param {import('@playwright/test').Page} page - Kindle for Web の本の一覧を開いているページ
 * @param {string} readerOrigin - openKindleLibrary に渡したサイト
 * @param {{asin: string, isManga: boolean, timeoutMs: number}} request - 本と、応答を待つ時間の上限（ミリ秒）
 * @returns {Promise<BookHtmlResult>} 受け取れなかったときは、例外ではなく、理由の種類を返す
 *     （1 冊の失敗で、ほかの本の取得をやめないためである）
 */
async function requestBookHtml(page, readerOrigin, { asin, isManga, timeoutMs }) {
    const path = isManga ? `/manga/${encodeURIComponent(asin)}` : `/?asin=${encodeURIComponent(asin)}`;
    let response;
    try {
        response = await fetchTextInPage(page, `${readerOrigin}${path}`, timeoutMs);
    } catch (error) {
        // 画面そのものを使えなくなった失敗（ウィンドウが閉じられた、など）は、Playwright の例外として出る。
        // ここで例外のまま伝えると、それまでに読めた位置も控えられなくなるので、理由の種類に変える
        if (!(error instanceof Error)) {
            throw error;
        }
        console.error(`⚠️ 本の画面を求めている途中で、ブラウザの画面を使えなくなりました: ${error.message}`);
        return { outcome: 'page-failed' };
    }
    if (response.outcome !== 'ok') {
        return { outcome: response.outcome };
    }
    return response.status === HTTP_STATUS_OK ? { outcome: 'ok', html: response.text } : { outcome: 'http-status', status: response.status };
}

/**
 * 読書インサイトの画面を開いて、画面が持つ、読んだ日の値を読む。
 * @param {import('@playwright/test').Page} page
 * @param {string} amazonOrigin - 画面を開くサイト。ふだんは content-page.mjs の AMAZON_ORIGIN を渡す
 * @returns {Promise<*>} 画面の `window.ReadingInsights.preloadedData.days_read` の値。なければ undefined。形は確かめない
 * @throws {KindleSignInRequiredError} サインインの画面へ移されたとき
 */
async function readDaysReadValue(page, amazonOrigin) {
    await page.goto(`${amazonOrigin}${INSIGHTS_PATH}`);
    if (!isOnPage(page.url(), amazonOrigin, INSIGHTS_PATH)) {
        throw new KindleSignInRequiredError('読書インサイトの画面が、サインインを求めました');
    }
    return page.evaluate(() => window.ReadingInsights?.preloadedData?.days_read);
}

export { KINDLE_READER_ORIGIN, openKindleLibrary, requestRecencyList, requestRecencyPage, requestBookHtml, readDaysReadValue };
