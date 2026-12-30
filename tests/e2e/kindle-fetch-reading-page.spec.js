// @ts-check
// 読んだ位置を取得するスクリプトのうち、Kindle for Web と読書インサイトの画面を操作する部分（scripts/kindle-fetch/reading-page.mjs）を確かめる E2E テスト。
// Amazon の代わりをするサーバーをこの PC に立て、スクリプトにはその場所を渡す。実際の Amazon には通信しない
const http = require('node:http');
const { test, expect } = require('@playwright/test');

const LIBRARY_PATH = '/kindle-library';
const RECENCY_LIST_PATH = '/kindle-library/search';
/** 「最近の順」の先頭の応答に付ける、続きの印。記号を含めて、問い合わせに正しく入るかを確かめる */
const NEXT_PAGINATION_TOKEN = '32&x=1';
const INSIGHTS_PATH = '/kindle/reading/insights';
const SIGN_IN_PATH = '/ap/signin';
const HTML_HEADERS = { 'Content-Type': 'text/html; charset=utf-8' };
/** 応答するはずの求めを待つ時間の上限（ミリ秒） */
const REQUEST_TIMEOUT_MS = 10000;
/** 応答しない求めを、打ち切るまでの時間（ミリ秒） */
const SHORT_TIMEOUT_MS = 300;
const NOVEL = { asin: 'B0NOVEL001', isManga: false };
const MANGA = { asin: 'B0MANGA001', isManga: true };
/** 小説の、本の画面の HTML。位置は、スクリプトの中の文字列に、引用符を \x22 と書いて埋め込まれている */
const NOVEL_HTML = String.raw`<html><body><script>
var start = JSON.parse('{\x22mostRecentPositionRead\x22:117730,\x22token\x22:\x22secret\x22}');
var metadata = JSON.parse('{\x22endReadingPosition\x22:118391}');
</script>小説の画面</body></html>`;
const MANGA_HTML = '<html><body><script>window.customerData = {"mrpr":461};</script>漫画の画面</body></html>';

/**
 * Amazon の代わりをするサーバーの、テストごとに変える振る舞い。
 * @typedef {Object} FakeAmazonState
 * @property {boolean} isSignedIn - false の間は、本の一覧と、読書インサイトの画面を開こうとすると、サインインの画面へ移す
 * @property {number} recencyStatus - 「最近の順」の問い合わせに返す HTTP の状態
 * @property {boolean} recencyHangs - true の間は、「最近の順」の問い合わせに応答を返さない
 * @property {number} bookStatus - 本の画面の求めに返す HTTP の状態
 * @property {boolean} bookHangs - true の間は、本の画面の求めに応答を返さない
 * @property {string} insightsHtml - 読書インサイトの画面として返す HTML
 * @property {string[]} requestedUrls - 受け取った求めのパスと問い合わせ
 */

/** @type {FakeAmazonState} */
let amazon;
/** @type {http.Server} */
let server;
/** @type {string} */
let origin;

/**
 * 読書インサイトの画面の HTML を作る。
 * @param {string[]} daysRead - 画面が持つ、読んだ日
 */
function insightsHtml(daysRead) {
    return `<html><body><script>window.ReadingInsights = { preloadedData: { days_read: ${JSON.stringify(daysRead)} } };</script>読書インサイト</body></html>`;
}

/**
 * Amazon の代わりに、本の一覧、「最近の順」、本の画面、読書インサイト、サインインの画面に答える。
 * @param {http.IncomingMessage} request
 * @param {http.ServerResponse} response
 */
function respondAsAmazon(request, response) {
    const url = new URL(request.url ?? '', origin);
    amazon.requestedUrls.push(`${url.pathname}${url.search}`);
    const needsSignIn = [LIBRARY_PATH, INSIGHTS_PATH].includes(url.pathname) && !amazon.isSignedIn;
    if (needsSignIn) {
        response.writeHead(302, { Location: SIGN_IN_PATH }).end();
    } else if (url.pathname === LIBRARY_PATH) {
        response.writeHead(200, HTML_HEADERS).end('<html><body>本の一覧</body></html>');
    } else if (url.pathname === SIGN_IN_PATH) {
        response.writeHead(200, HTML_HEADERS).end('<html><body>サインイン</body></html>');
    } else if (url.pathname === RECENCY_LIST_PATH && !amazon.recencyHangs) {
        // 先頭の 1 回分にだけ、続きの印を付ける。続きの 1 回分で、一覧が終わる
        const pagination = url.searchParams.has('paginationToken') ? {} : { paginationToken: NEXT_PAGINATION_TOKEN };
        response.writeHead(amazon.recencyStatus, { 'Content-Type': 'application/json' }).end(JSON.stringify({
            itemsList: [{ asin: MANGA.asin, mangaOrComicAsin: true }, { asin: NOVEL.asin, mangaOrComicAsin: false }],
            ...pagination
        }));
    } else if ((url.pathname === '/' || url.pathname.startsWith('/manga/')) && !amazon.bookHangs) {
        response.writeHead(amazon.bookStatus, HTML_HEADERS).end(url.pathname === '/' ? NOVEL_HTML : MANGA_HTML);
    } else if (url.pathname === INSIGHTS_PATH) {
        response.writeHead(200, HTML_HEADERS).end(amazon.insightsHtml);
    } else if (!amazon.recencyHangs && !amazon.bookHangs) {
        response.writeHead(404).end();
    }
    // 応答を返さないままにした接続は、テストの後始末で切る
}

test.beforeEach(async () => {
    amazon = {
        isSignedIn: true, recencyStatus: 200, recencyHangs: false, bookStatus: 200, bookHangs: false,
        insightsHtml: insightsHtml(['2026-12-28', '2026-12-29']), requestedUrls: []
    };
    server = http.createServer(respondAsAmazon);
    await new Promise(resolve => {
        server.listen(0, '127.0.0.1', () => resolve(undefined));
    });
    const address = server.address();
    if (address === null || typeof address === 'string') {
        throw new Error('Amazon の代わりのサーバーの、待ち受けポートが分かりません');
    }
    origin = `http://127.0.0.1:${address.port}`;
});

test.afterEach(async () => {
    server.closeAllConnections();
    await new Promise(resolve => {
        server.close(() => resolve(undefined));
    });
});

/**
 * スクリプトのモジュールを読み込む。スクリプトは ES モジュールなので、このファイルからは import() で読む。
 */
async function loadScriptModules() {
    const readingPage = await import('../../scripts/kindle-fetch/reading-page.mjs');
    const readingData = await import('../../scripts/kindle-fetch/reading-data.mjs');
    const mangaFlags = await import('../../scripts/kindle-fetch/manga-flags.mjs');
    const errors = await import('../../scripts/kindle-fetch/errors.mjs');
    return { ...readingPage, ...readingData, ...mangaFlags, ...errors };
}

test('サインイン済みなら、「最近の順」を問い合わせ、本の画面を表示せずに HTML を受け取って、位置を読む（R-位置-1、R-位置-3）', async ({ page }) => {
    const { openKindleLibrary, requestRecencyList, requestBookHtml, parseRecencyList, readPositionFromBookHtml } = await loadScriptModules();

    await openKindleLibrary(page, origin);
    const items = parseRecencyList(await requestRecencyList(page, origin, REQUEST_TIMEOUT_MS));
    const mangaResult = await requestBookHtml(page, origin, { ...MANGA, timeoutMs: REQUEST_TIMEOUT_MS });
    const novelResult = await requestBookHtml(page, origin, { ...NOVEL, timeoutMs: REQUEST_TIMEOUT_MS });

    expect(items).toEqual([MANGA, NOVEL]);
    expect(readPositionFromBookHtml(mangaResult.html, true)).toEqual({ position: 461, endPosition: null });
    expect(readPositionFromBookHtml(novelResult.html, false)).toEqual({ position: 117730, endPosition: 118391 });
    expect(amazon.requestedUrls).toEqual([
        LIBRARY_PATH,
        '/kindle-library/search?query=&libraryType=BOOKS&cursor=0&sortType=recency&querySize=50',
        `/manga/${MANGA.asin}`,
        `/?asin=${NOVEL.asin}`
    ]);
    // 本の画面へは移動していない
    expect(new URL(page.url()).pathname).toBe(LIBRARY_PATH);
});

test('サインインしていなければ、本の一覧を開いたところで、KindleSignInRequiredError を投げる（R-失敗-1）', async ({ page }) => {
    const { openKindleLibrary, KindleSignInRequiredError } = await loadScriptModules();
    amazon.isSignedIn = false;

    await expect(openKindleLibrary(page, origin)).rejects.toBeInstanceOf(KindleSignInRequiredError);
});

test('「最近の順」の問い合わせに、成功以外の状態が返ったら、KindleResponseFormatError を投げる', async ({ page }) => {
    const { openKindleLibrary, requestRecencyList, KindleResponseFormatError } = await loadScriptModules();
    amazon.recencyStatus = 503;
    await openKindleLibrary(page, origin);

    const request = requestRecencyList(page, origin, REQUEST_TIMEOUT_MS);

    await expect(request).rejects.toBeInstanceOf(KindleResponseFormatError);
    await expect(request).rejects.toThrow('HTTP 503');
});

test('「最近の順」の問い合わせに応答がなければ、上限の時間で打ち切って、KindleRequestTimeoutError を投げる', async ({ page }) => {
    const { openKindleLibrary, requestRecencyList, KindleRequestTimeoutError } = await loadScriptModules();
    await openKindleLibrary(page, origin);
    amazon.recencyHangs = true;

    await expect(requestRecencyList(page, origin, SHORT_TIMEOUT_MS)).rejects.toBeInstanceOf(KindleRequestTimeoutError);
});

test('本の画面の求めが失敗しても、例外にせずに、理由の種類を返す（R-失敗-2）', async ({ page }) => {
    const { openKindleLibrary, requestBookHtml } = await loadScriptModules();
    await openKindleLibrary(page, origin);

    amazon.bookStatus = 404;
    const notFound = await requestBookHtml(page, origin, { ...NOVEL, timeoutMs: REQUEST_TIMEOUT_MS });
    amazon.bookHangs = true;
    const timedOut = await requestBookHtml(page, origin, { ...MANGA, timeoutMs: SHORT_TIMEOUT_MS });
    server.closeAllConnections();
    await new Promise(resolve => {
        server.close(() => resolve(undefined));
    });
    const unreachable = await requestBookHtml(page, origin, { ...NOVEL, timeoutMs: REQUEST_TIMEOUT_MS });

    expect(notFound).toEqual({ outcome: 'http-status', status: 404 });
    expect(timedOut).toEqual({ outcome: 'timeout' });
    expect(unreachable).toEqual({ outcome: 'network' });
    // 後始末が、止めたサーバーをもう 1 度止めようとして失敗しないように、立て直す
    server = http.createServer(respondAsAmazon);
    await new Promise(resolve => {
        server.listen(0, '127.0.0.1', () => resolve(undefined));
    });
});

test('読書インサイトの画面が持つ、読んだ日を読む（R-位置-5）', async ({ page }) => {
    const { readDaysReadValue, parseDaysRead } = await loadScriptModules();

    const days = parseDaysRead(await readDaysReadValue(page, origin));

    expect(days).toEqual(['2026-12-28', '2026-12-29']);
    expect(amazon.requestedUrls).toEqual([INSIGHTS_PATH]);
});

test('読書インサイトの画面がサインインを求めたら、KindleSignInRequiredError を投げる', async ({ page }) => {
    const { readDaysReadValue, KindleSignInRequiredError } = await loadScriptModules();
    amazon.isSignedIn = false;

    await expect(readDaysReadValue(page, origin)).rejects.toBeInstanceOf(KindleSignInRequiredError);
});

test('読書インサイトの画面に、読んだ日の値がなければ、形の誤りとして読み取りで断る', async ({ page }) => {
    const { readDaysReadValue, parseDaysRead, KindleResponseFormatError } = await loadScriptModules();
    amazon.insightsHtml = '<html><body>作りが変わった画面</body></html>';

    const value = await readDaysReadValue(page, origin);

    expect(value).toBeUndefined();
    expect(() => parseDaysRead(value)).toThrow(KindleResponseFormatError);
});

test('値のない本があれば、「最近の順」を、続きの印を渡して終わりまでたどり、漫画かどうかの値を付ける（R-決まり-8）', async ({ page }) => {
    const { openKindleLibrary, requestRecencyPage, addMangaFields } = await loadScriptModules();
    const entries = [{ asin: NOVEL.asin }, { asin: 'B0NOTLISTED' }, { asin: MANGA.asin }];

    const result = await addMangaFields(entries, [], {
        openLibrary: () => openKindleLibrary(page, origin),
        requestPage: paginationToken => requestRecencyPage(page, origin, { paginationToken, timeoutMs: REQUEST_TIMEOUT_MS }),
        waitBeforeNextPage: async () => {}
    });

    expect(result).toEqual({
        entries: [
            { asin: NOVEL.asin, mangaOrComic: false }, { asin: 'B0NOTLISTED', mangaOrComic: null }, { asin: MANGA.asin, mangaOrComic: true }
        ],
        notices: []
    });
    expect(amazon.requestedUrls).toEqual([
        LIBRARY_PATH,
        '/kindle-library/search?query=&libraryType=BOOKS&cursor=0&sortType=recency&querySize=50',
        `/kindle-library/search?query=&libraryType=BOOKS&paginationToken=${encodeURIComponent(NEXT_PAGINATION_TOKEN)}&sortType=recency&querySize=50`
    ]);
});

test('Kindle for Web がサインインを求めても、例外にせず、値を受け取れなかった知らせを返す（R-決まり-8）', async ({ page }) => {
    const { openKindleLibrary, requestRecencyPage, addMangaFields } = await loadScriptModules();
    amazon.isSignedIn = false;

    const result = await addMangaFields([{ asin: MANGA.asin }], [], {
        openLibrary: () => openKindleLibrary(page, origin),
        requestPage: paginationToken => requestRecencyPage(page, origin, { paginationToken, timeoutMs: REQUEST_TIMEOUT_MS }),
        waitBeforeNextPage: async () => {}
    });

    expect(result.entries).toEqual([{ asin: MANGA.asin }]);
    expect(result.notices).toHaveLength(1);
    expect(result.notices[0]).toContain('1 冊について受け取れませんでした');
});

test('Kindle for Web の画面そのものを開けなくても、例外にせず、値を受け取れなかった知らせを返す（R-決まり-8）', async ({ page }) => {
    const { openKindleLibrary, requestRecencyPage, addMangaFields } = await loadScriptModules();
    // だれも待ち受けていないポート。つながらない
    const unreachableOrigin = 'http://127.0.0.1:1';

    const result = await addMangaFields([{ asin: MANGA.asin }], [], {
        openLibrary: () => openKindleLibrary(page, unreachableOrigin),
        requestPage: paginationToken => requestRecencyPage(page, unreachableOrigin, { paginationToken, timeoutMs: REQUEST_TIMEOUT_MS }),
        waitBeforeNextPage: async () => {}
    });

    expect(result.entries).toEqual([{ asin: MANGA.asin }]);
    expect(result.notices[0]).toContain('画面を開けませんでした');
});
