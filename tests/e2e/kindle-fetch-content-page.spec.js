// @ts-check
// Kindle の本の一覧を取得するスクリプトのうち、Amazon の画面を操作する部分（scripts/kindle-fetch/content-page.mjs）を確かめる E2E テスト。
// Amazon の代わりをするサーバーをこの PC に立て、スクリプトにはその場所を渡す。実際の Amazon には通信しない
const http = require('node:http');
const { test, expect } = require('@playwright/test');

const CONTENT_LIST_PATH = '/hz/mycd/digital-console/contentlist/booksAll/';
const OWNERSHIP_REQUEST_PATH = '/hz/mycd/digital-console/ajax';
const SIGN_IN_PATH = '/ap/signin';
const CSRF_TOKEN = 'test-csrf-token';
const BATCH_SIZE = 100;
const TOTAL_BOOK_COUNT = BATCH_SIZE + 2;
const HTML_HEADERS = { 'Content-Type': 'text/html; charset=utf-8' };
/** 応答するはずの問い合わせを待つ時間の上限（ミリ秒） */
const REQUEST_TIMEOUT_MS = 10000;

/** サインイン済みのときの、本の一覧の画面。問い合わせに使うトークンを持つ */
const CONTENT_LIST_HTML = `<html><body><script>window.csrfToken = '${CSRF_TOKEN}';</script>本の一覧</body></html>`;
/** サインインの画面。ボタンを押すと、サインインを終えたものとして本の一覧へ移る */
const SIGN_IN_HTML = `<html><body><button id="sign-in" onclick="location.href='${CONTENT_LIST_PATH}'">サインイン</button></body></html>`;

/**
 * Amazon の代わりをするサーバーの、テストごとに変える振る舞い。
 * @typedef {Object} FakeAmazonState
 * @property {boolean} isSignedIn - false の間は、本の一覧の画面を開こうとするとサインインの画面へ移す
 * @property {string} contentListHtml - 本の一覧の画面として返す HTML
 * @property {number} ownershipStatus - 一覧の問い合わせに返す HTTP の状態
 * @property {boolean} ownershipHangs - true の間は、一覧の問い合わせに応答を返さない
 * @property {URLSearchParams[]} ownershipRequests - 一覧の問い合わせで受け取った、フォームの中身の記録
 */

/** @type {FakeAmazonState} */
let amazon;
/** @type {http.Server} */
let server;
/** @type {string} */
let origin;

/**
 * Amazon が返す形の本を作る。
 * @param {number} number - 本を見分ける番号
 */
function createItem(number) {
    return {
        asin: `B${String(number).padStart(9, '0')}`, title: `本 ${number}`, authors: '著者', acquiredTime: 1700000000000 - number,
        readStatus: 'UNREAD', productImage: ''
    };
}

/**
 * 一覧の問い合わせに答える。
 * @param {http.IncomingMessage} request
 * @param {http.ServerResponse} response
 */
async function respondToOwnershipRequest(request, response) {
    let body = '';
    for await (const chunk of request) {
        body += chunk;
    }
    const form = new URLSearchParams(body);
    amazon.ownershipRequests.push(form);
    if (amazon.ownershipHangs) {
        // 応答を返さないままにする。つないだままの接続は、テストの後始末で切る
        return;
    }
    const { startIndex } = JSON.parse(form.get('activityInput') ?? '{}').fetchCriteria;
    const items = Array.from({ length: TOTAL_BOOK_COUNT }, (unused, index) => createItem(index))
        .slice(startIndex, startIndex + BATCH_SIZE);
    response.writeHead(amazon.ownershipStatus, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ GetContentOwnershipData: { numberOfItems: TOTAL_BOOK_COUNT, items } }));
}

/**
 * Amazon の代わりに、本の一覧の画面、サインインの画面、一覧の問い合わせに答える。
 * @param {http.IncomingMessage} request
 * @param {http.ServerResponse} response
 */
function respondAsAmazon(request, response) {
    const { pathname } = new URL(request.url ?? '', origin);
    if (pathname === CONTENT_LIST_PATH && amazon.isSignedIn) {
        response.writeHead(200, HTML_HEADERS).end(amazon.contentListHtml);
    } else if (pathname === CONTENT_LIST_PATH) {
        response.writeHead(302, { Location: SIGN_IN_PATH }).end();
    } else if (pathname === SIGN_IN_PATH) {
        response.writeHead(200, HTML_HEADERS).end(SIGN_IN_HTML);
    } else if (pathname === OWNERSHIP_REQUEST_PATH && request.method === 'POST') {
        respondToOwnershipRequest(request, response);
    } else {
        response.writeHead(404).end();
    }
}

test.beforeEach(async () => {
    amazon = {
        isSignedIn: true, contentListHtml: CONTENT_LIST_HTML, ownershipStatus: 200, ownershipHangs: false, ownershipRequests: []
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
    const contentPage = await import('../../scripts/kindle-fetch/content-page.mjs');
    const ownershipData = await import('../../scripts/kindle-fetch/ownership-data.mjs');
    const errors = await import('../../scripts/kindle-fetch/errors.mjs');
    return { ...contentPage, ...ownershipData, ...errors };
}

test('サインイン済みなら、本の一覧の画面を開いてトークンを読み、すべての本を 1 回分ずつ問い合わせて集める', async ({ page }) => {
    const { openContentList, requestOwnershipBatch, collectOwnedBooks } = await loadScriptModules();

    const session = await openContentList(page, origin);
    const entries = await collectOwnedBooks(
        startIndex => requestOwnershipBatch(page, session, { startIndex, timeoutMs: REQUEST_TIMEOUT_MS }), async () => {}, []
    );

    expect(session).toEqual({ origin, csrfToken: CSRF_TOKEN });
    expect(entries).toHaveLength(TOTAL_BOOK_COUNT);
    expect(entries[0]).toEqual(createItem(0));
    expect(entries.at(-1)).toEqual(createItem(TOTAL_BOOK_COUNT - 1));
    expect(amazon.ownershipRequests.map(form => form.get('activity')))
        .toEqual(['GetContentOwnershipData', 'GetContentOwnershipData']);
    expect(amazon.ownershipRequests.map(form => form.get('csrfToken'))).toEqual([CSRF_TOKEN, CSRF_TOKEN]);
    expect(amazon.ownershipRequests.map(form => JSON.parse(form.get('activityInput') ?? '').fetchCriteria.startIndex))
        .toEqual([0, BATCH_SIZE]);
});

test('前に取得した一覧があり、新しい本が 1 冊なら、問い合わせは 1 回だけで、新しい本を前の一覧の前に足す', async ({ page }) => {
    const { openContentList, requestOwnershipBatch, collectOwnedBooks } = await loadScriptModules();
    const previousEntries = Array.from({ length: TOTAL_BOOK_COUNT - 1 }, (unused, index) => createItem(index + 1));

    const session = await openContentList(page, origin);
    const entries = await collectOwnedBooks(
        startIndex => requestOwnershipBatch(page, session, { startIndex, timeoutMs: REQUEST_TIMEOUT_MS }), async () => {},
        previousEntries
    );

    expect(amazon.ownershipRequests).toHaveLength(1);
    expect(entries).toEqual([createItem(0), ...previousEntries]);
});

test('サインインの画面へ移されたら、サインインし直す方法を含む KindleSignInRequiredError を投げる', async ({ page }) => {
    const { openContentList, KindleSignInRequiredError } = await loadScriptModules();
    amazon.isSignedIn = false;

    const error = await openContentList(page, origin).catch(thrown => thrown);

    expect(error).toBeInstanceOf(KindleSignInRequiredError);
    expect(error.message).toContain('fetch-kindle-library.sh login');
});

test('本の一覧の画面にトークンがなければ、KindleResponseFormatError を投げる', async ({ page }) => {
    const { openContentList, KindleResponseFormatError } = await loadScriptModules();
    amazon.contentListHtml = '<html><body>作りの変わった画面</body></html>';

    const error = await openContentList(page, origin).catch(thrown => thrown);

    expect(error).toBeInstanceOf(KindleResponseFormatError);
    expect(error.message).toContain('csrfToken');
});

test('一覧の問い合わせに Amazon が成功以外の状態を返したら、状態を含む KindleResponseFormatError を投げる', async ({ page }) => {
    const { openContentList, requestOwnershipBatch, KindleResponseFormatError } = await loadScriptModules();
    amazon.ownershipStatus = 503;
    const session = await openContentList(page, origin);

    const error = await requestOwnershipBatch(page, session, { startIndex: 0, timeoutMs: REQUEST_TIMEOUT_MS })
        .catch(thrown => thrown);

    expect(error).toBeInstanceOf(KindleResponseFormatError);
    expect(error.message).toContain('503');
});

test('一覧の問い合わせに Amazon が応答しなければ、待った秒数を含む KindleRequestTimeoutError を投げる', async ({ page }) => {
    const { openContentList, requestOwnershipBatch, KindleRequestTimeoutError } = await loadScriptModules();
    amazon.ownershipHangs = true;
    const session = await openContentList(page, origin);

    const error = await requestOwnershipBatch(page, session, { startIndex: 0, timeoutMs: 500 }).catch(thrown => thrown);

    expect(error).toBeInstanceOf(KindleRequestTimeoutError);
    expect(error.message).toContain('0.5 秒');
});

test('一覧を集めている途中でサインインが切れたら、サインインに触れた KindleResponseFormatError を投げる', async ({ page }) => {
    const { openContentList, requestOwnershipBatch, collectOwnedBooks, KindleResponseFormatError } = await loadScriptModules();
    const session = await openContentList(page, origin);
    // サインインが切れると、問い合わせもサインインの画面へ移され、その HTML が返る
    await page.route(`**${OWNERSHIP_REQUEST_PATH}`, route => route.fulfill({ contentType: 'text/html', body: SIGN_IN_HTML }));

    const error = await collectOwnedBooks(
        startIndex => requestOwnershipBatch(page, session, { startIndex, timeoutMs: REQUEST_TIMEOUT_MS }), async () => {}, []
    ).catch(thrown => thrown);

    expect(error).toBeInstanceOf(KindleResponseFormatError);
    expect(error.message).toContain('サインイン');
});

test('waitForSignIn は、利用者がサインインを終えて本の一覧の画面に着くまで待つ', async ({ page }) => {
    const { waitForSignIn } = await loadScriptModules();
    amazon.isSignedIn = false;

    const signedIn = waitForSignIn(page, origin, 10_000);
    await page.locator('#sign-in').waitFor();
    amazon.isSignedIn = true;
    await page.locator('#sign-in').click();
    await signedIn;

    expect(new URL(page.url()).pathname).toBe(CONTENT_LIST_PATH);
});

test('waitForSignIn は、時間内にサインインが終わらなければ、終わらなかったことを含む KindleSignInRequiredError を投げる', async ({ page }) => {
    const { waitForSignIn, KindleSignInRequiredError } = await loadScriptModules();
    amazon.isSignedIn = false;

    const error = await waitForSignIn(page, origin, 300).catch(caught => caught);

    expect(error).toBeInstanceOf(KindleSignInRequiredError);
    expect(error.message).toContain('終わりませんでした');
});

test('waitForSignIn は、サインインの途中で画面の移動に 1 度失敗しても、待ち続けて、サインインが終われば成功する', async ({ page }) => {
    const { waitForSignIn } = await loadScriptModules();
    amazon.isSignedIn = false;

    const signedIn = waitForSignIn(page, origin, 10_000);
    await page.locator('#sign-in').waitFor();
    // どこも待ち受けていないポートへ移ろうとして、移動に失敗する
    await page.goto('http://127.0.0.1:1/').catch(() => undefined);
    // 失敗した移動の後始末（失敗を知らせる画面への切り替え）が終わってから、次の移動を始める
    await expect(page).toHaveURL(/^chrome-error:/);
    amazon.isSignedIn = true;
    await page.goto(`${origin}${CONTENT_LIST_PATH}`);
    await signedIn;

    expect(new URL(page.url()).pathname).toBe(CONTENT_LIST_PATH);
});

test('waitForSignIn は、最初の画面を開いている途中でウィンドウが閉じられても、閉じられたことを含む KindleSignInRequiredError を投げる', async ({ page }) => {
    const { waitForSignIn, KindleSignInRequiredError } = await loadScriptModules();
    let isRequested = false;
    // 最初の画面の応答を返さずに止めておく
    await page.route(`**${CONTENT_LIST_PATH}`, () => {
        isRequested = true;
    });

    const signedIn = waitForSignIn(page, origin, 10_000).catch(caught => caught);
    await expect.poll(() => isRequested).toBe(true);
    await page.close();
    const error = await signedIn;

    expect(error).toBeInstanceOf(KindleSignInRequiredError);
    expect(error.message).toContain('ウィンドウが閉じられました');
});

test('waitForSignIn は、サインインが終わる前にウィンドウが閉じられたら、閉じられたことを含む KindleSignInRequiredError を投げる', async ({ page }) => {
    const { waitForSignIn, KindleSignInRequiredError } = await loadScriptModules();
    amazon.isSignedIn = false;

    const signedIn = waitForSignIn(page, origin, 10_000).catch(caught => caught);
    await page.locator('#sign-in').waitFor();
    await page.close();
    const error = await signedIn;

    expect(error).toBeInstanceOf(KindleSignInRequiredError);
    expect(error.message).toContain('ウィンドウが閉じられました');
});
