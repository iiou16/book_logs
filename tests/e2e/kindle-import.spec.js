// @ts-check
// Kindle のファイルから本を選んで取り込む画面を、ブラウザで実際に操作して確かめる E2E テスト
const { test, expect } = require('@playwright/test');
const { FIXTURE_BOOK_COUNT, serveFixtureData, waitForBookshelf } = require('./fixture-data');

/** 取り込むファイルの中身。テスト用の蔵書に無い本だけにして、どれも選べるようにする */
const KINDLE_BOOKS = [
    { bookId: 'K000000001', title: '取り込み物語 1', authors: '著者K', acquiredTime: 1700000000000, readStatus: 'UNKNOWN', productImage: '' },
    { bookId: 'K000000002', title: '取り込み物語 2', authors: '著者K', acquiredTime: 1700000000000, readStatus: 'UNKNOWN', productImage: '' }
];

/**
 * 「Kindleインポート」からファイルを選んで読み込み、本を選ぶ画面を出す。
 * @param {import('@playwright/test').Page} page
 */
async function openBookSelection(page) {
    await page.locator('#import-kindle').click();
    await page.locator('#kindle-file-input').setInputFiles({
        name: 'kindle.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(KINDLE_BOOKS))
    });
    await page.locator('#import-from-file').click();
    await expect(page.locator('#book-selection')).toBeVisible();
}

/**
 * 本を選ぶ画面を一度開き、キャンセルして取り込み画面を閉じる。2 回目に開く前の状態を作る。
 * @param {import('@playwright/test').Page} page
 */
async function openAndCloseBookSelection(page) {
    await openBookSelection(page);
    await page.locator('#cancel-import').click();
    await page.locator('#import-modal-close').click();
    await expect(page.locator('#import-modal')).toBeHidden();
}

/**
 * 本棚の指定したメソッドが呼ばれた回数を数え始める。呼び出しそのものは元のメソッドに任せる。
 * 数えた回数は readCallCount で読む。
 * @param {import('@playwright/test').Page} page
 * @param {'bookManager.importSelectedBooks' | 'cancelImport'} methodPath - window.bookshelf から辿るメソッド
 */
async function countCalls(page, methodPath) {
    await page.evaluate(path => {
        const names = path.split('.');
        const methodName = names.pop();
        const owner = names.reduce((object, name) => object[name], window.bookshelf);
        const originalMethod = owner[methodName].bind(owner);
        window.callCounts = { ...window.callCounts, [path]: 0 };
        owner[methodName] = (...args) => {
            window.callCounts[path]++;
            return originalMethod(...args);
        };
    }, methodPath);
}

/**
 * countCalls で数え始めてから、メソッドが呼ばれた回数を返す。
 * @param {import('@playwright/test').Page} page
 * @param {string} methodPath - countCalls に渡したもの
 */
async function readCallCount(page, methodPath) {
    return page.evaluate(path => window.callCounts[path], methodPath);
}

test.beforeEach(async ({ page }) => {
    await serveFixtureData(page);
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
});

test('再読み込みせずに選択画面を開き直しても、「選択した本をインポート」1 回で取り込みは 1 回だけ走る', async ({ page }) => {
    await openAndCloseBookSelection(page);
    await openBookSelection(page);
    await countCalls(page, 'bookManager.importSelectedBooks');

    await page.locator('#select-all-books').click();
    await page.locator('#import-selected-books').click();

    await expect(page.locator('#book-selection')).toBeHidden();
    expect(await readCallCount(page, 'bookManager.importSelectedBooks')).toBe(1);
});

test('再読み込みせずに選択画面を開き直しても、「キャンセル」1 回でキャンセルは 1 回だけ走る', async ({ page }) => {
    await openAndCloseBookSelection(page);
    await openBookSelection(page);
    await countCalls(page, 'cancelImport');

    await page.locator('#cancel-import').click();

    await expect(page.locator('#book-selection')).toBeHidden();
    expect(await readCallCount(page, 'cancelImport')).toBe(1);
});
