// Amazon の「コンテンツと端末の管理」の画面の操作。サインイン済みのブラウザのページを受け取って使う
import { KindleRequestTimeoutError, KindleResponseFormatError, KindleSignInRequiredError } from './errors.mjs';
import { buildOwnershipRequest } from './ownership-data.mjs';

/** 日本の Amazon。本の一覧を取得する先 */
const AMAZON_ORIGIN = 'https://www.amazon.co.jp';
const CONTENT_LIST_PATH = '/hz/mycd/digital-console/contentlist/booksAll/';
const OWNERSHIP_REQUEST_PATH = '/hz/mycd/digital-console/ajax';
/** 「コンテンツと端末の管理」の画面のパスの先頭。サインインしていないと、ここ以外（サインインの画面）へ移される */
const CONTENT_PATH_PREFIX = '/hz/mycd/';
const HTTP_STATUS_OK = 200;
const MILLISECONDS_PER_SECOND = 1000;
const MILLISECONDS_PER_MINUTE = 60 * MILLISECONDS_PER_SECOND;
/** 処理が失敗した後に、ウィンドウが閉じられた知らせが届くのを待つ時間の上限（ミリ秒） */
const CLOSE_NOTICE_WAIT_MS = 1000;

/**
 * 本の一覧を問い合わせるのに要る、開いた画面の情報。
 * @typedef {Object} ContentSession
 * @property {string} origin - 画面を開いたサイト（https://www.amazon.co.jp）
 * @property {string} csrfToken - 問い合わせに付けるトークン
 */

/**
 * 今いる画面が「コンテンツと端末の管理」かを返す。
 * @param {URL} url
 * @returns {boolean}
 */
function isContentPage(url) {
    return url.pathname.startsWith(CONTENT_PATH_PREFIX);
}

/**
 * 画面から、問い合わせに付けるトークンを読む。
 * @param {import('@playwright/test').Page} page - 「コンテンツと端末の管理」を開いているページ
 * @returns {Promise<string>}
 * @throws {KindleResponseFormatError} 画面にトークンがないとき
 */
async function readCsrfToken(page) {
    const csrfToken = await page.evaluate(() => window.csrfToken);
    if (typeof csrfToken !== 'string' || csrfToken === '') {
        throw new KindleResponseFormatError(
            '「コンテンツと端末の管理」の画面に、問い合わせに使うトークン（csrfToken）がありません。画面の作りが変わった可能性があります'
        );
    }
    return csrfToken;
}

/**
 * 「コンテンツと端末の管理」の本の一覧を開く。
 * @param {import('@playwright/test').Page} page
 * @param {string} origin - 画面を開くサイト。ふだんは AMAZON_ORIGIN を渡す
 * @returns {Promise<ContentSession>} 以後の問い合わせに渡す情報
 * @throws {KindleSignInRequiredError} サインインの画面へ移されたとき
 * @throws {KindleResponseFormatError} 画面にトークンがないとき
 */
async function openContentList(page, origin) {
    await page.goto(`${origin}${CONTENT_LIST_PATH}`);
    if (!isContentPage(new URL(page.url()))) {
        throw new KindleSignInRequiredError(
            'Amazon にサインインしていないか、サインインの期限が切れています。'
            + '「scripts/fetch-kindle-library.sh login」を実行して、サインインし直してください'
        );
    }
    return { origin, csrfToken: await readCsrfToken(page) };
}

/**
 * ブラウザのウィンドウが閉じられたかを返す。処理が失敗した直後に、失敗の理由を見分けるのに使う。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<boolean>}
 */
async function isWindowClosed(page) {
    if (page.isClosed()) {
        return true;
    }
    try {
        // 閉じられた知らせは、処理の失敗より少し後に届くことがあるので、短い時間だけ待つ
        await page.waitForEvent('close', { timeout: CLOSE_NOTICE_WAIT_MS });
    } catch (error) {
        if (!(error instanceof Error) || error.name !== 'TimeoutError') {
            throw error;
        }
        return false;
    }
    return true;
}

/**
 * サインインを待つ処理を行う。途中でブラウザのウィンドウが閉じられて失敗したら、そのことが分かる例外に変える。
 * @template T
 * @param {import('@playwright/test').Page} page
 * @param {function(): Promise<T>} action - ページを使う処理
 * @returns {Promise<T>} action の結果
 * @throws {KindleSignInRequiredError} action が失敗し、ウィンドウが閉じられていたとき
 * @throws {Error} action が、ほかの理由で失敗したとき。その例外をそのまま投げる
 */
async function failIfWindowClosed(page, action) {
    try {
        return await action();
    } catch (error) {
        // ウィンドウを閉じると、ブラウザを動かす部品は、処理ごとに違う文の例外を投げるので、閉じられたかどうかで見分ける
        if (await isWindowClosed(page)) {
            throw new KindleSignInRequiredError(
                'Amazon のサインインが終わる前に、ブラウザのウィンドウが閉じられました。もう一度、やり直してください'
            );
        }
        throw error;
    }
}

/**
 * 本の一覧の画面に移るまで待つ。
 * @param {import('@playwright/test').Page} page
 * @param {number} timeoutMs - 待つ時間の上限（ミリ秒）
 * @returns {Promise<void>}
 * @throws {KindleSignInRequiredError} 上限の時間までに、本の一覧の画面に移らなかったとき
 */
async function waitForContentPage(page, timeoutMs) {
    try {
        // 画面の移動が終わったことだけを待つ。移動の失敗（読み込みの中止、一時の通信の切れ）では、待つのをやめない。
        // サインインの途中で 1 度読み込みに失敗しただけで、ウィンドウを閉じてしまわないためである
        await page.waitForEvent('framenavigated', {
            predicate: frame => frame === page.mainFrame() && isContentPage(new URL(frame.url())),
            timeout: timeoutMs
        });
    } catch (error) {
        if (!(error instanceof Error) || error.name !== 'TimeoutError') {
            throw error;
        }
        throw new KindleSignInRequiredError(
            `Amazon のサインインが、${timeoutMs / MILLISECONDS_PER_MINUTE} 分たっても終わりませんでした。もう一度、やり直してください`
        );
    }
    await page.waitForLoadState('load');
}

/**
 * 開いたブラウザで利用者がサインインを終え、本の一覧の画面に着くまで待つ。
 * @param {import('@playwright/test').Page} page
 * @param {string} origin - 画面を開くサイト。ふだんは AMAZON_ORIGIN を渡す
 * @param {number} timeoutMs - サインインを待つ時間の上限（ミリ秒）
 * @returns {Promise<void>}
 * @throws {KindleSignInRequiredError} 上限の時間までにサインインが終わらなかったとき、途中でブラウザのウィンドウが閉じられたとき
 * @throws {KindleResponseFormatError} 着いた画面にトークンがないとき
 */
async function waitForSignIn(page, origin, timeoutMs) {
    await failIfWindowClosed(page, async () => {
        await page.goto(`${origin}${CONTENT_LIST_PATH}`);
        if (!isContentPage(new URL(page.url()))) {
            await waitForContentPage(page, timeoutMs);
        }
    });
    await readCsrfToken(page);
}

/**
 * 購入済みの本の一覧を、1 回分だけ問い合わせる。
 * 問い合わせは画面の中から送る。サインインの情報（Cookie）をブラウザに持たせたまま使い、スクリプトの側に取り出さないためである。
 * @param {import('@playwright/test').Page} page - 「コンテンツと端末の管理」を開いているページ
 * @param {ContentSession} session - openContentList が返した情報
 * @param {{startIndex: number, timeoutMs: number}} request - startIndex は、何冊目から受け取るか。
 *     timeoutMs は、応答を待つ時間の上限（ミリ秒）
 * @returns {Promise<string>} 応答の本文
 * @throws {KindleResponseFormatError} Amazon が成功以外の状態を返したとき
 * @throws {KindleRequestTimeoutError} 上限の時間までに、応答を受け取り終えなかったとき
 */
async function requestOwnershipBatch(page, { origin, csrfToken }, { startIndex, timeoutMs }) {
    const form = {
        activity: 'GetContentOwnershipData',
        activityInput: JSON.stringify(buildOwnershipRequest(startIndex)),
        csrfToken
    };
    // 上限がないと、応答が止まったときに取得がいつまでも終わらず、失敗が記録されない
    const response = await page.evaluate(async ({ url, formFields, timeout }) => {
        try {
            const fetched = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: new URLSearchParams(formFields),
                credentials: 'include',
                signal: AbortSignal.timeout(timeout)
            });
            return { timedOut: false, status: fetched.status, text: await fetched.text() };
        } catch (error) {
            if (!(error instanceof DOMException) || error.name !== 'TimeoutError') {
                throw error;
            }
            return { timedOut: true };
        }
    }, { url: `${origin}${OWNERSHIP_REQUEST_PATH}`, formFields: form, timeout: timeoutMs });

    if (response.timedOut) {
        throw new KindleRequestTimeoutError(
            `一覧の問い合わせに、Amazon が ${timeoutMs / MILLISECONDS_PER_SECOND} 秒たっても応答しませんでした`
        );
    }
    if (response.status !== HTTP_STATUS_OK) {
        throw new KindleResponseFormatError(`一覧の問い合わせに、Amazon が HTTP ${response.status} を返しました`);
    }
    return response.text;
}

export { AMAZON_ORIGIN, openContentList, waitForSignIn, requestOwnershipBatch };
