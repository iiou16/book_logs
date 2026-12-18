// @ts-check
// E2E テストで共通に使う、テスト用データの配信とアプリの起動待ち
const fs = require('node:fs');
const path = require('node:path');

const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const FIXTURE_LIBRARY_PATH = path.join(FIXTURES_DIR, 'library.json');

/**
 * テストで使う data/ 以下のファイル。実際の data/ は利用者の蔵書なので、テストでは読まずにこれを返す。
 * 蔵書は 11 冊で、「冒険譚 1」「冒険譚 2」と「星座の本 1〜3」はタイトルからの自動判定で、
 * 「春の章」「夏の章」は手動の設定で「四季物語」にまとまる。「冒険譚 完結編」は巻数を読み取れずシリーズに入らない。
 */
const FIXTURE_FILES = {
    'library.json': FIXTURE_LIBRARY_PATH,
    'config.json': path.join(FIXTURES_DIR, 'config.json')
};
const FIXTURE_BOOK_COUNT = 11;

/**
 * data/ 以下の読み込みをテスト用のファイルに差し替える。用意していないファイルは 404 にする。
 * @param {import('@playwright/test').Page} page
 */
async function serveFixtureData(page) {
    await page.route('**/data/**', route => {
        const fileName = new URL(route.request().url()).pathname.split('/data/')[1];
        if (fileName === 'highlights-index.json') {
            return route.fulfill({ json: {} });
        }
        if (Object.hasOwn(FIXTURE_FILES, fileName)) {
            return route.fulfill({ path: FIXTURE_FILES[fileName] });
        }
        return route.fulfill({ status: 404 });
    });
}

/**
 * アプリの初期化が終わり、指定した冊数の蔵書を読み込むまで待つ。
 * @param {import('@playwright/test').Page} page
 * @param {number} expectedBookCount - 読み込まれるはずの冊数。テスト用データなら FIXTURE_BOOK_COUNT
 */
async function waitForBookshelf(page, expectedBookCount) {
    await page.waitForFunction(
        count => window.bookshelf?.seriesEditor !== undefined && window.bookshelf.books.length === count,
        expectedBookCount
    );
}

/**
 * data/library.json の読み込みを、指定した中身に差し替える。serveFixtureData より後に呼ぶ。
 * @param {import('@playwright/test').Page} page
 * @param {object} libraryData - library.json として返す中身
 */
async function serveLibraryJson(page, libraryData) {
    await page.route('**/data/library.json', route => route.fulfill({ json: libraryData }));
}

/**
 * 「💾 データエクスポート」で書き出された library.json の中身を返す。詳細画面は閉じてから呼ぶ。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<any>}
 */
async function exportLibrary(page) {
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#export-unified').click();
    const download = await downloadPromise;
    return JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
}

/**
 * localStorage を空にして開き直し、data/library.json から蔵書を読み込ませる。
 * @param {import('@playwright/test').Page} page
 * @param {number} expectedBookCount - 読み込まれるはずの冊数
 */
async function reloadFromLibraryJson(page, expectedBookCount) {
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await waitForBookshelf(page, expectedBookCount);
}

module.exports = {
    FIXTURE_BOOK_COUNT, FIXTURE_LIBRARY_PATH, serveFixtureData, waitForBookshelf,
    serveLibraryJson, exportLibrary, reloadFromLibraryJson
};
