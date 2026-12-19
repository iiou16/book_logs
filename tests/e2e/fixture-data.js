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

/** アプリがブラウザ（localStorage）にデータを保存するときのキー名 */
const STORAGE_KEYS = Object.freeze({ library: 'bookLog_library', userData: 'bookLog_userData' });

/**
 * アプリの起動が終わり、指定した冊数の蔵書を読み込むまで待つ。
 * 起動の最後に消える読み込み中の表示と、画面に出る蔵書の冊数で見分ける。
 * @param {import('@playwright/test').Page} page
 * @param {number} expectedBookCount - 読み込まれるはずの冊数。テスト用データなら FIXTURE_BOOK_COUNT
 */
async function waitForBookshelf(page, expectedBookCount) {
    await page.waitForFunction(count => {
        const isStarted = document.getElementById('loading').style.display === 'none';
        const shownCount = Number(document.getElementById('total-books').textContent.replaceAll(',', ''));
        return isStarted && shownCount === count;
    }, expectedBookCount);
}

/**
 * ブラウザに保存されている蔵書の本を読む。起動しただけでは保存されず、蔵書を変える操作をすると保存される。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object[]>}
 */
async function readStoredBooks(page) {
    return page.evaluate(key => JSON.parse(localStorage.getItem(key)).books, STORAGE_KEYS.library);
}

/**
 * ブラウザに保存されているユーザーデータ（本棚、メモ、並び順、シリーズ設定、設定）を読む。
 * 起動しただけでは保存されず、ユーザーデータを変える操作をすると保存される。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<any>}
 */
async function readStoredUserData(page) {
    return page.evaluate(key => JSON.parse(localStorage.getItem(key)), STORAGE_KEYS.userData);
}

/**
 * 画面に出ている、蔵書の冊数を読む。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<number>}
 */
async function readShownBookCount(page) {
    return Number((await page.locator('#total-books').textContent()).replaceAll(',', ''));
}

/**
 * data/config.json の読み込みを、テスト用の設定の一部を変えたものに差し替えて、開き直す。
 * 選択欄にない値（1 ページに 4 冊など）で表示させたいときに使う。serveFixtureData より後に呼ぶ。
 * @param {import('@playwright/test').Page} page
 * @param {Object} settings - 変える設定の名前と値
 * @param {number} expectedBookCount - 開き直した後に読み込まれるはずの冊数
 */
async function reloadWithConfig(page, settings, expectedBookCount) {
    const config = { ...JSON.parse(fs.readFileSync(FIXTURE_FILES['config.json'], 'utf8')), ...settings };
    await page.route('**/data/config.json', route => route.fulfill({ json: config }));
    await page.reload();
    await waitForBookshelf(page, expectedBookCount);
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
 * アプリが今持っているデータを、「💾 データエクスポート」で書き出して読む。
 * ブラウザに保存する前のデータや、保存に失敗した後のデータを確かめるときに使う。
 * 書き出したことの通知は出さず、詳細画面などを開いたままでも呼べる。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{books: Object<string, any>, bookshelves: any[], bookOrder: Object, seriesOverrides: Object, settings: Object,
 *     notes: Object<string, {memo: string, rating: number}>}>} 蔵書ファイルの中身と、そこから取り出した、蔵書にある本のメモと星評価。
 *     notes には、メモか星評価のある本だけが入る
 */
async function readAppData(page) {
    await page.evaluate(() => {
        const alertBeforeExport = window.alert;
        window.alert = () => {};
        window.restoreAlert = () => {
            window.alert = alertBeforeExport;
        };
    });
    let download;
    try {
        const downloadPromise = page.waitForEvent('download');
        await page.locator('#export-unified').dispatchEvent('click');
        download = await downloadPromise;
    } finally {
        // 書き出しに失敗しても、後に続く確かめが通知を受け取れるように、必ず戻す
        await page.evaluate(() => window.restoreAlert());
    }
    const data = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
    const notes = {};
    Object.entries(data.books).forEach(([bookId, { memo, rating }]) => {
        if (memo !== '' || rating !== 0) {
            notes[bookId] = { memo, rating };
        }
    });
    return { ...data, notes };
}

/**
 * 要素に登録されている、指定した種類のイベントの処理の数を、ブラウザに尋ねて数える。
 * 同じ処理を重ねて登録すると、1 回の操作で処理が何度も走る。結果が同じになる処理では画面から見分けられないため、登録の数で確かめる。
 * @param {import('@playwright/test').Page} page
 * @param {string} selector - 要素を 1 つ選ぶ CSS セレクター
 * @param {string} eventType - イベントの種類（'click' など）
 * @returns {Promise<number>}
 */
async function countEventListeners(page, selector, eventType) {
    const devtools = await page.context().newCDPSession(page);
    const { result } = await devtools.send('Runtime.evaluate', {
        expression: `document.querySelector(${JSON.stringify(selector)})`
    });
    const { listeners } = await devtools.send('DOMDebugger.getEventListeners', { objectId: result.objectId });
    await devtools.detach();
    return listeners.filter(listener => listener.type === eventType).length;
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
    FIXTURE_BOOK_COUNT, FIXTURE_LIBRARY_PATH, STORAGE_KEYS, serveFixtureData, waitForBookshelf,
    serveLibraryJson, exportLibrary, reloadFromLibraryJson, readStoredBooks, readStoredUserData, readShownBookCount,
    reloadWithConfig, readAppData, countEventListeners
};
