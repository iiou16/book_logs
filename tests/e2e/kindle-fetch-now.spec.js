// @ts-check
// 「Kindle を今すぐ取得」のボタンで、サーバーに Kindle の本の一覧を取得させ、ページを開き直さずに新しい本を取り込むことを確かめる E2E テスト。
// サーバーは、取得のスクリプトの代わり（tests/fixtures/fake-kindle-fetch.sh）を起動する。Amazon には問い合わせない
const fs = require('node:fs');
const { test, expect } = require('./app-test');
const {
    FIXTURE_BOOK_COUNT, FIXTURE_LIBRARY_PATH, serveFixtureData, serveLibraryJson, waitForBookshelf, readAppData,
    failLibrarySaves
} = require('./fixture-data');

const KINDLE_FETCH_API_PATTERN = '**/api/kindle-fetch';
const IDLE_LABEL = '🔄 Kindle を今すぐ取得';
const FETCHING_LABEL = '⏳ Kindle を取得中…';
const SIGN_IN_REQUIRED_MESSAGE = 'Amazon にサインインしていないか、サインインの期限が切れています。'
    + '「scripts/fetch-kindle-library.sh login」を実行して、サインインし直してください';
const EXIT_CODE_FAILED = 1;
/** サーバーが、取得のスクリプトを 1 度起動するときに渡す引数 */
const FETCH_CALL = 'fetch --sign-in-if-needed';
/** ページを開くより前に試みた取得の日時 */
const EARLIER_ATTEMPTED_AT = '2026-12-01T04:00:00.000Z';
const WITHOUT_RECORD_MESSAGE = '今回の失敗の理由が記録されていない';

/**
 * 取得が失敗した記録の本文を作る。
 * @param {string} attemptedAt - 取得を試みた日時（ISO 8601）
 */
function createFailedStatus(attemptedAt) {
    return JSON.stringify({ attemptedAt, succeeded: false, bookCount: null, errorMessage: SIGN_IN_REQUIRED_MESSAGE });
}

/** 蔵書にある Kindle の本にする「冒険譚 1」と、その購入日 */
const LIBRARY_KINDLE_BOOK_ID = 'B000000001';
const LIBRARY_KINDLE_ACQUIRED_TIME = 1700000000000;

/* 取得スクリプトが書き出す形（本の ID は asin）の、一覧の本 */
const LIBRARY_KINDLE_BOOK = {
    asin: LIBRARY_KINDLE_BOOK_ID, title: '冒険譚 1', authors: '著者A', acquiredTime: LIBRARY_KINDLE_ACQUIRED_TIME,
    readStatus: 'READ', productImage: ''
};
/** ページを開いた後に買った本。ボタンでの取得で、一覧に増える */
const NEW_BOOK = {
    asin: 'K000000001', title: 'さっき買った本', authors: '著者K', acquiredTime: LIBRARY_KINDLE_ACQUIRED_TIME + 1,
    readStatus: 'UNREAD', productImage: ''
};

const notice = page => page.locator('#kindle-auto-import-notice');
const fetchButton = page => page.locator('#fetch-kindle-now');

/**
 * data/kindle.json として、指定した本の一覧を返すようにする。serveFixtureData より後に呼ぶ。
 * @param {import('@playwright/test').Page} page
 * @param {Object[]} books
 */
async function serveKindleJson(page, books) {
    await page.route('**/data/kindle.json', route => route.fulfill({ json: books }));
}

/**
 * data/kindle-fetch-status.json として、読まれるたびに作った本文を返すようにする。serveFixtureData より後に呼ぶ。
 * @param {import('@playwright/test').Page} page
 * @param {() => string} createBody - 読まれた時点で呼ばれ、返す本文を作る
 */
async function serveFetchStatus(page, createBody) {
    await page.route('**/data/kindle-fetch-status.json', route => route.fulfill({ body: createBody(), contentType: 'application/json' }));
}

/**
 * ページを開き、起動時の自動の取り込みが終わって、ボタンを押せるようになるまで待つ。
 * @param {import('@playwright/test').Page} page
 */
async function openAndWaitForButton(page) {
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
    await expect(fetchButton(page)).toBeEnabled();
}

/**
 * ボタンでの取得と取り込みが終わり、ボタンが元に戻るまで待つ。
 * @param {import('@playwright/test').Page} page
 */
async function waitForFetchFinished(page) {
    await expect(fetchButton(page)).toHaveText(IDLE_LABEL);
    await expect(fetchButton(page)).toBeEnabled();
}

/**
 * サーバーへの取得の求めを、テストが応答を決めるまで止めておく。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{respond: (response: Object) => Promise<void>, requestCount: () => number}>}
 *     respond は、止めてある求めに応答を返す。requestCount は、これまでに届いた求めの数を返す
 */
async function holdKindleFetchRequests(page) {
    /** @type {import('@playwright/test').Route[]} */
    const heldRoutes = [];
    let requestCount = 0;
    await page.route(KINDLE_FETCH_API_PATTERN, route => {
        requestCount += 1;
        heldRoutes.push(route);
    });
    return {
        respond: async response => {
            await expect.poll(() => heldRoutes.length).toBeGreaterThan(0);
            await heldRoutes.shift().fulfill(response);
        },
        requestCount: () => requestCount
    };
}

test.beforeEach(async ({ page }) => {
    await serveFixtureData(page);
    await page.route('https://images-na.ssl-images-amazon.com/**', route => route.abort());

    // 「冒険譚 1」を Kindle から取り込んだ本にした蔵書ファイルと、その本だけの一覧を返す
    const library = JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8'));
    library.books[LIBRARY_KINDLE_BOOK_ID].source = 'kindle_import';
    await serveLibraryJson(page, library);
    await serveKindleJson(page, [LIBRARY_KINDLE_BOOK]);
});

test('ボタンを押すと、サーバーが取得を 1 度動かし、ページを開き直さずに、新しい本を蔵書に足して冊数を知らせる（R-即時-1、R-即時-2）', async ({ page, appServer }) => {
    await openAndWaitForButton(page);
    // 取得のスクリプトが、新しい本を足した一覧を書き出したことにする
    await serveKindleJson(page, [NEW_BOOK, LIBRARY_KINDLE_BOOK]);

    await fetchButton(page).click();

    await waitForBookshelf(page, FIXTURE_BOOK_COUNT + 1);
    await waitForFetchFinished(page);
    await expect(page.locator(`.book-item[data-book-id="${NEW_BOOK.asin}"]`)).toHaveCount(1);
    await expect(notice(page)).toContainText('Kindle から新しい本を 1 冊取り込みました');
    expect(appServer.readKindleFetchCalls()).toEqual([FETCH_CALL]);
    expect((await readAppData(page)).books[NEW_BOOK.asin]).toMatchObject({ title: 'さっき買った本', source: 'kindle_import' });
});

test('新しい本がなければ、取得が終わったことと、新しい本がなかったことを知らせる（R-即時-3）', async ({ page }) => {
    await openAndWaitForButton(page);

    await fetchButton(page).click();

    await expect(notice(page)).toContainText('新しい本はありませんでした');
    await waitForFetchFinished(page);
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
});

test('取得の途中は、途中であることを知らせ、ボタンを押せなくする。終わると、また押せる（R-即時-3、R-即時-4）', async ({ page }) => {
    const kindleFetch = await holdKindleFetchRequests(page);
    await openAndWaitForButton(page);

    await fetchButton(page).click();

    await expect(fetchButton(page)).toHaveText(FETCHING_LABEL);
    await expect(fetchButton(page)).toBeDisabled();
    await expect(notice(page)).toContainText('Kindle の本の一覧を取得しています');
    await expect(notice(page)).toContainText('ブラウザのウィンドウが開くので、そこでサインインしてください');
    await expect.poll(() => kindleFetch.requestCount()).toBe(1);
    // 押せないボタンは、押そうとしても、サーバーへ 2 つ目の求めを送らない
    await fetchButton(page).click({ force: true });

    await kindleFetch.respond({ json: { succeeded: true, startedAt: new Date().toISOString() } });

    await waitForFetchFinished(page);
    await expect(notice(page)).not.toContainText('取得しています');
    expect(kindleFetch.requestCount()).toBe(1);
});

test('続けて押すと、2 回目は間隔が空いていないと知らせ、取得は動かさない（R-即時-4）', async ({ page, appServer }) => {
    await openAndWaitForButton(page);
    await fetchButton(page).click();
    await expect(notice(page)).toContainText('新しい本はありませんでした');
    await waitForFetchFinished(page);

    await fetchButton(page).click();

    await expect(notice(page)).toContainText('Kindle の本の一覧を取得できませんでした: 前の取得から間隔が空いていません');
    await waitForFetchFinished(page);
    expect(appServer.readKindleFetchCalls()).toEqual([FETCH_CALL]);
});

test('取得が失敗したら、記録にある日時と理由（サインインし直す方法）を知らせる（R-即時-3、R-即時-6）', async ({ page, appServer }) => {
    await openAndWaitForButton(page);
    appServer.setKindleFetchExitCode(EXIT_CODE_FAILED);
    // 取得のスクリプトが、今回の失敗を記録したことにする。記録の日時は、ボタンを押した後になるように、読まれた時点で決める
    await serveFetchStatus(page, () => createFailedStatus(new Date().toISOString()));

    await fetchButton(page).click();

    await expect(notice(page)).toContainText('Kindle の本の一覧を取得できませんでした');
    await expect(notice(page)).toContainText(SIGN_IN_REQUIRED_MESSAGE);
    await waitForFetchFinished(page);
    await expect(notice(page)).not.toContainText(WITHOUT_RECORD_MESSAGE);
});

test('取得が失敗したのに、記録が前の失敗のままなら、今回の失敗の理由が記録されていないことも知らせる（R-即時-3）', async ({ page, appServer }) => {
    await serveFetchStatus(page, () => createFailedStatus(EARLIER_ATTEMPTED_AT));
    await openAndWaitForButton(page);
    appServer.setKindleFetchExitCode(EXIT_CODE_FAILED);

    await fetchButton(page).click();

    await expect(notice(page)).toContainText(WITHOUT_RECORD_MESSAGE);
    await waitForFetchFinished(page);
});

test('取得が失敗したのに、記録が前の成功のままで、前の一覧から本を取り込んでも、失敗したことを知らせる（R-即時-3）', async ({ page, appServer }) => {
    await openAndWaitForButton(page);
    appServer.setKindleFetchExitCode(EXIT_CODE_FAILED);
    await serveFetchStatus(page, () => JSON.stringify({
        attemptedAt: EARLIER_ATTEMPTED_AT, succeeded: true, bookCount: 2, errorMessage: null
    }));
    await serveKindleJson(page, [NEW_BOOK, LIBRARY_KINDLE_BOOK]);

    await fetchButton(page).click();

    await expect(notice(page)).toContainText(WITHOUT_RECORD_MESSAGE);
    await expect(notice(page)).toContainText('Kindle から新しい本を 1 冊取り込みました');
    await waitForFetchFinished(page);
});

test('取得が失敗したのに、失敗の記録がなければ、サーバーの表示を確かめるように知らせる（R-即時-3）', async ({ page, appServer }) => {
    await openAndWaitForButton(page);
    appServer.setKindleFetchExitCode(EXIT_CODE_FAILED);

    await fetchButton(page).click();

    await expect(notice(page)).toContainText(WITHOUT_RECORD_MESSAGE);
    await waitForFetchFinished(page);
});

test('取得が失敗し、続く取り込みも失敗したら、取得の失敗と、取り込みの失敗の、両方を知らせる（R-即時-3）', async ({ page, appServer }) => {
    page.on('dialog', dialog => dialog.accept());
    await openAndWaitForButton(page);
    appServer.setKindleFetchExitCode(EXIT_CODE_FAILED);
    // 前の一覧から新しい本を足す保存を失敗させて、取り込みを失敗させる
    await serveKindleJson(page, [NEW_BOOK, LIBRARY_KINDLE_BOOK]);
    await failLibrarySaves(page);

    await fetchButton(page).click();

    await expect(notice(page)).toContainText('自動の取り込みに失敗しました');
    await expect(notice(page)).toContainText(WITHOUT_RECORD_MESSAGE);
    await waitForFetchFinished(page);
});

test('サーバーが取得を断ったら、サーバーの返した理由を知らせ、取り込みはしない（R-即時-3、R-即時-6）', async ({ page }) => {
    const kindleFetch = await holdKindleFetchRequests(page);
    await openAndWaitForButton(page);
    await serveKindleJson(page, [NEW_BOOK, LIBRARY_KINDLE_BOOK]);

    await fetchButton(page).click();
    await kindleFetch.respond({
        status: 409,
        json: { error: { code: 'kindle_fetch_in_progress', message: 'Kindle の本の一覧を取得している途中です。終わるまで待ってください' } }
    });

    await expect(notice(page)).toContainText('Kindle の本の一覧を取得できませんでした: Kindle の本の一覧を取得している途中です');
    await waitForFetchFinished(page);
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
});

test('起動時の自動の取り込みが終わるまでは、ボタンを押せない', async ({ page }) => {
    /** @type {import('@playwright/test').Route[]} */
    const heldStatusRoutes = [];
    await page.route('**/data/kindle-fetch-status.json', route => {
        heldStatusRoutes.push(route);
    });

    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
    await expect.poll(() => heldStatusRoutes.length).toBe(1);

    await expect(fetchButton(page)).toBeDisabled();

    await heldStatusRoutes[0].fulfill({ status: 404 });
    await expect(fetchButton(page)).toBeEnabled();
});

test('起動時の自動の取り込みが失敗しても、終わればボタンを押せる', async ({ page }) => {
    page.on('dialog', dialog => dialog.accept());
    // 新しい本を足す保存を失敗させて、起動時の取り込みを失敗させる
    await serveKindleJson(page, [NEW_BOOK, LIBRARY_KINDLE_BOOK]);
    await failLibrarySaves(page);

    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

    await expect(notice(page)).toContainText('自動の取り込みに失敗しました');
    await expect(fetchButton(page)).toBeEnabled();
});
