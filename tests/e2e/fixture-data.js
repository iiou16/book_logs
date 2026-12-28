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

/** データをブラウザ（localStorage）に保存していたころのキー名と、データベースへ取り込んだ印のキー名 */
const STORAGE_KEYS = Object.freeze({
    library: 'bookLog_library',
    userData: 'bookLog_userData',
    knownKindleBookIds: 'bookLog_knownKindleBookIds',
    importedToDatabaseAt: 'bookLog_importedToDatabaseAt'
});

/** アプリを動かさずに、サーバーと同じ出どころのページを開くためのファイル */
const BLANK_PAGE_PATH = 'css/bookshelf.css';

/** 蔵書とユーザーデータを読み書きする API の場所 */
const LIBRARY_API_PATH = 'api/library';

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
 * データベースに保存されている蔵書とユーザーデータを、API で読む。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{revision: string, library: {books: Object[], metadata: Object}, userData: any}>}
 *     revision は、蔵書とユーザーデータの版。どちらかが書き換わるたびに変わる
 */
async function readStoredData(page) {
    const response = await page.request.get(LIBRARY_API_PATH);
    const stored = await response.json();
    if (!stored.initialized) {
        throw new Error('データベースには、まだ何も取り込まれていません');
    }
    return stored;
}

/**
 * データベースに保存されている蔵書の本を読む。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object[]>}
 */
async function readStoredBooks(page) {
    return (await readStoredData(page)).library.books;
}

/**
 * データベースに保存されているユーザーデータ（本棚、メモ、並び順、シリーズ設定、設定）を読む。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<any>}
 */
async function readStoredUserData(page) {
    return (await readStoredData(page)).userData;
}

/**
 * データベースに保存されているユーザーデータの一部を、画面を通さずに書き換える。
 * 画面からは作れない状態（古い版が保存したデータなど）を用意するときに使う。書き換えた後は、ページを開き直すこと。
 * @param {import('@playwright/test').Page} page
 * @param {Object} userDataChanges - 書き換える項目と値
 */
async function writeStoredUserData(page, userDataChanges) {
    const stored = await readStoredData(page);
    const userData = { ...stored.userData, ...userDataChanges };
    // サーバーは、読んだ後にほかから書き換えられていないことを、読んだときの版で確かめる
    const response = await page.request.put(LIBRARY_API_PATH, { data: { baseRevision: stored.revision, userData } });
    if (!response.ok()) {
        throw new Error(`ユーザーデータを書き換えられませんでした: ${await response.text()}`);
    }
}

/** 保存を失敗させるときに、サーバーの代わりに返す失敗の理由 */
const SAVE_FAILURE_MESSAGE = 'データベースを読み書きできません（テスト用の失敗）';

/**
 * これ以降の、蔵書とユーザーデータの保存（PUT api/library）を、サーバーの失敗にする。読み込みは通す。
 * @param {import('@playwright/test').Page} page
 */
async function failLibrarySaves(page) {
    await page.route(`**/${LIBRARY_API_PATH}`, route => {
        if (route.request().method() !== 'PUT') {
            return route.fallback();
        }
        return route.fulfill({
            status: 500, json: { error: { code: 'database_error', message: SAVE_FAILURE_MESSAGE } }
        });
    });
}

/**
 * アプリを開く前に、ブラウザ（localStorage）を、指定した中身だけにする。
 * データをブラウザに保存していたころのデータを用意するときに使う。この後に page.goto('/') でアプリを開くこと。
 * @param {import('@playwright/test').Page} page
 * @param {Object<string, string>} items - キーと、保存する文字列
 */
async function seedBrowserStorage(page, items) {
    // localStorage は、同じサーバーのページを開いていないと触れない。アプリが動かず、ブラウザがページとして開けるファイルを開いて書く
    await page.goto(BLANK_PAGE_PATH);
    await page.evaluate(storedItems => {
        localStorage.clear();
        Object.entries(storedItems).forEach(([key, value]) => localStorage.setItem(key, value));
    }, items);
}

/**
 * ブラウザ（localStorage）に今ある中身を、キーと値のまま返す。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object<string, string>>}
 */
async function readBrowserStorage(page) {
    return page.evaluate(() => ({ ...localStorage }));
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
 * 保存に失敗した後に、画面の側が持っているデータを確かめるときなどに使う。
 * 書き出したことの通知は出さず、詳細画面などを開いたままでも呼べる。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{books: Object<string, any>, bookshelves: any[], bookOrder: Object, seriesOverrides: Object, settings: Object,
 *     notes: Object<string, {memo: string}>}>} 蔵書ファイルの中身と、そこから取り出した、蔵書にある本のメモ。
 *     notes には、メモのある本だけが入る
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
    Object.entries(data.books).forEach(([bookId, { memo }]) => {
        if (memo !== '') {
            notes[bookId] = { memo };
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
 * データベースを、まだ何も取り込んでいない状態に戻して開き直し、data/library.json から蔵書を取り込ませる。
 * @param {import('@playwright/test').Page} page
 * @param {import('./app-test').AppServer} appServer
 * @param {number} expectedBookCount - 読み込まれるはずの冊数
 */
async function reloadFromLibraryJson(page, appServer, expectedBookCount) {
    await appServer.restartWithEmptyDatabase();
    await page.reload();
    await waitForBookshelf(page, expectedBookCount);
}

module.exports = {
    FIXTURE_BOOK_COUNT, FIXTURE_LIBRARY_PATH, STORAGE_KEYS, serveFixtureData, waitForBookshelf,
    serveLibraryJson, exportLibrary, reloadFromLibraryJson, readStoredBooks, readStoredUserData, writeStoredUserData,
    readStoredData, failLibrarySaves, SAVE_FAILURE_MESSAGE, seedBrowserStorage, readBrowserStorage, readShownBookCount,
    reloadWithConfig, readAppData, countEventListeners
};
