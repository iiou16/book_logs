// @ts-check
// 「読書の記録を今すぐ取得」のボタンと、読書の記録の取得についての知らせを確かめる E2E テスト。
// サーバーは、取得のスクリプトの代わり（tests/fixtures/fake-kindle-fetch.sh）を起動する。Amazon には問い合わせない。
// 控えは、テストが、サーバーの読むフォルダ（テストごとの一時フォルダ）に書く
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('./app-test');
const { FIXTURE_BOOK_COUNT, serveFixtureData, waitForBookshelf } = require('./fixture-data');

const IDLE_LABEL = '📖 読書の記録を今すぐ取得';
const FETCH_READING_CALL = 'fetch-reading --sign-in-if-needed';
const EXIT_CODE_FAILED = 1;
const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

const notice = page => page.locator('#reading-fetch-notice');
const fetchButton = page => page.locator('#fetch-reading-now');

/**
 * 今から、決めた日数だけ前の日時を返す。
 * @param {number} days
 */
const daysAgo = days => new Date(Math.floor((Date.now() - days * MILLISECONDS_PER_DAY) / 1000) * 1000);

/**
 * 控えを、サーバーの読むフォルダに書く。
 * @param {string} directory - サーバーが、控えのフォルダとして読む場所
 * @param {{captureId: string, fetchedAt: Date, positions: Object<string, number>}} capture - positions は、asin から、位置
 */
function writeSnapshot(directory, { captureId, fetchedAt, positions }) {
    fs.mkdirSync(directory, { recursive: true });
    const stamp = fetchedAt.toISOString().replace(/[-:]|\.\d+/g, '');
    fs.writeFileSync(path.join(directory, `${stamp}-${captureId}.snapshot.json`), JSON.stringify({
        formatVersion: 1, captureId, fetchedAt: fetchedAt.toISOString(), positionsReadAt: fetchedAt.toISOString(), listOrder: Object.keys(positions),
        books: Object.entries(positions).map(([asin, position]) => ({ asin, isManga: true, position, endPosition: null }))
    }));
}

/**
 * data/reading-fetch-status.json として、読まれるたびに作った記録を返すようにする。serveFixtureData より後に呼ぶ。
 * @param {import('@playwright/test').Page} page
 * @param {() => Object} createStatus
 */
async function serveReadingFetchStatus(page, createStatus) {
    await page.route('**/data/reading-fetch-status.json', route => route.fulfill({ json: createStatus() }));
}

/**
 * @param {Date} attemptedAt
 * @param {string} captureId
 * @param {number} bookCount
 */
const succeededStatus = (attemptedAt, captureId, bookCount) => ({
    attemptedAt: attemptedAt.toISOString(), captureId, succeeded: true, bookCount, errorMessage: null, notices: []
});

/**
 * ページを開き、起動時の知らせを出し終えて、ボタンを押せるようになるまで待つ。
 * @param {import('@playwright/test').Page} page
 */
async function openAndWaitForButton(page) {
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
    await expect(fetchButton(page)).toBeEnabled();
}

test.beforeEach(async ({ page }) => {
    await serveFixtureData(page);
    await page.route('https://images-na.ssl-images-amazon.com/**', route => route.abort());
});

test('1 度も取得していなければ、起動時に、読書の記録の知らせを出さず、ボタンを押せる', async ({ page }) => {
    await openAndWaitForButton(page);

    await expect(notice(page)).toBeHidden();
    await expect(fetchButton(page)).toHaveText(IDLE_LABEL);
});

test('最後の取得が失敗していれば、起動時に、日時と理由を知らせる。知らせは、閉じられる（R-失敗-4）', async ({ page }) => {
    await serveReadingFetchStatus(page, () => ({
        attemptedAt: daysAgo(0).toISOString(), captureId: null, succeeded: false, bookCount: null,
        errorMessage: 'Amazon にサインインしていません。login でサインインし直してください', notices: ['保存先のフォルダが見えないので、写していません']
    }));

    await openAndWaitForButton(page);

    await expect(notice(page)).toContainText('読書の記録を取得できませんでした');
    await expect(notice(page)).toContainText('login でサインインし直してください');
    await expect(notice(page)).toContainText('保存先のフォルダが見えないので、写していません');
    await page.locator('#reading-fetch-notice-close').click();
    await expect(notice(page)).toBeHidden();
});

test('結果の記録を読めなければ、起動時に、読めないことを知らせる（R-失敗-5）', async ({ page }) => {
    await serveReadingFetchStatus(page, () => ({ succeeded: true }));

    await openAndWaitForButton(page);

    await expect(notice(page)).toContainText('読書の記録を取得した結果の記録を読めません');
});

test('いちばん新しい控えが 3 日より前なら、記録がなくても、起動時に、取得が抜けていることを知らせる（R-失敗-8）', async ({ page, appServer }) => {
    writeSnapshot(appServer.readingLogDirectory, { captureId: 'aaaaaaaa', fetchedAt: daysAgo(4), positions: { B0A: 10 } });

    await openAndWaitForButton(page);

    await expect(notice(page)).toContainText('読んだ位置を、最後に控えたのは');
});

test('成功の記録があるのに、その控えがなければ、起動時に知らせる（R-失敗-7）', async ({ page }) => {
    await serveReadingFetchStatus(page, () => succeededStatus(daysAgo(0), 'aaaaaaaa', 3));

    await openAndWaitForButton(page);

    await expect(notice(page)).toContainText('その控えを、アプリから読めません');
});

test('控えのフォルダに、読めないファイルがあれば、どのファイルかを知らせて、履歴を組み立てない（R-失敗-5）', async ({ page, appServer }) => {
    writeSnapshot(appServer.readingLogDirectory, { captureId: 'aaaaaaaa', fetchedAt: daysAgo(0), positions: { B0A: 10 } });
    fs.writeFileSync(path.join(appServer.readingLogDirectory, '20261229T153000Z-bbbbbbbb.snapshot.json'), '{');
    fs.writeFileSync(path.join(appServer.readingLogDirectory, 'memo.txt'), 'メモ');

    await openAndWaitForButton(page);

    await expect(notice(page)).toContainText('読んだ位置の控えを読めないので、読書の履歴を組み立てていません');
    await expect(notice(page)).toContainText('20261229T153000Z-bbbbbbbb.snapshot.json');
});

test('取得した本の一覧を読めなくても、そのことを知らせたうえで、読めた控えから、取得の抜けを知らせる（R-失敗-8）', async ({ page, appServer }) => {
    writeSnapshot(appServer.readingLogDirectory, { captureId: 'aaaaaaaa', fetchedAt: daysAgo(4), positions: { B0A: 10 } });
    await page.route('**/data/kindle.json', route => route.fulfill({ body: '{', contentType: 'application/json' }));

    await openAndWaitForButton(page);

    await expect(notice(page)).toContainText('取得した本の一覧（data/kindle.json）を読めないので、読書の履歴を組み立てていません');
    await expect(notice(page)).toContainText('読んだ位置を、最後に控えたのは');
    await expect(notice(page)).not.toContainText('読んだ位置の控えを読めない');
});

test('ボタンを押すと、サーバーが取得を 1 度動かし、控えた冊数と、読み進めていた本の冊数を知らせる（R-即時-1、R-即時-2）', async ({ page, appServer }) => {
    writeSnapshot(appServer.readingLogDirectory, { captureId: 'aaaaaaaa', fetchedAt: daysAgo(1), positions: { B0A: 10, B0B: 20, B0C: 30 } });
    await openAndWaitForButton(page);
    await expect(notice(page)).toBeHidden();
    // 取得のスクリプトが、新しい控えと、成功の記録を書いたことにする
    const fetchedAt = daysAgo(0);
    writeSnapshot(appServer.readingLogDirectory, { captureId: 'bbbbbbbb', fetchedAt, positions: { B0A: 50, B0B: 20, B0C: 30 } });
    await serveReadingFetchStatus(page, () => succeededStatus(fetchedAt, 'bbbbbbbb', 3));

    await fetchButton(page).click();

    await expect(notice(page)).toContainText('3 冊の位置を控え、前の控えから読み進めていた本は 1 冊でした');
    await expect(fetchButton(page)).toHaveText(IDLE_LABEL);
    await expect(fetchButton(page)).toBeEnabled();
    expect(appServer.readKindleFetchCalls()).toEqual([FETCH_READING_CALL]);
});

test('取得が失敗して、今回の失敗の記録がなければ、サーバーの表示を確かめるように知らせる', async ({ page, appServer }) => {
    await openAndWaitForButton(page);
    appServer.setKindleFetchExitCode(EXIT_CODE_FAILED);

    await fetchButton(page).click();

    await expect(notice(page)).toContainText('今回の失敗の理由が記録されていない');
    await expect(fetchButton(page)).toBeEnabled();
});

test('本の一覧の取得の直後は、間隔が空いていないと知らせ、取得は動かさない。2 つの取得の知らせは、互いを消さない（R-即時-3）', async ({ page, appServer }) => {
    await openAndWaitForButton(page);
    await expect(page.locator('#fetch-kindle-now')).toBeEnabled();
    await page.locator('#fetch-kindle-now').click();
    await expect(page.locator('#kindle-auto-import-notice')).toContainText('Kindle の本の一覧を取得しました');

    await fetchButton(page).click();

    await expect(notice(page)).toContainText('読書の記録を取得できませんでした: 前の取得から間隔が空いていません');
    await expect(page.locator('#kindle-auto-import-notice')).toContainText('Kindle の本の一覧を取得しました');
    expect(appServer.readKindleFetchCalls()).toEqual(['fetch --sign-in-if-needed']);
});
