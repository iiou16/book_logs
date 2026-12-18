// @ts-check
// 詳細画面で入れる「変更後商品コード」が、表示・エクスポート・復元を通して残るかを確かめる E2E テスト
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { FIXTURE_BOOK_COUNT, serveFixtureData, waitForBookshelf } = require('./fixture-data');

/** 変更後商品コードを入れる本。テスト用の library.json にある、シリーズに入らない 1 冊 */
const TARGET_BOOK_ID = 'B000000006';
const TARGET_BOOK_TITLE = '単発の本';
const UPDATED_BOOK_ID = 'B0UPDATED1';
const FIXTURE_LIBRARY_PATH = path.join(__dirname, 'fixtures', 'library.json');

/**
 * 変更後商品コードを保存すると表紙画像の URL が Amazon を向くため、テストから外へ取りに行かせない。
 * @param {import('@playwright/test').Page} page
 */
async function blockAmazonImages(page) {
    await page.route('https://images-na.ssl-images-amazon.com/**', route => route.abort());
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
 * 本棚のカードから、指定した本の詳細画面を開く。
 * @param {import('@playwright/test').Page} page
 * @param {string} bookId
 */
async function openBookDetail(page, bookId) {
    await page.locator(`.book-item[data-book-id="${bookId}"] .detail-link`).first().click();
    await expect(page.locator('#book-modal .book-detail')).toBeVisible();
}

/**
 * 詳細画面の編集で変更後商品コードを入れて保存し、表示の画面に戻るまで待つ。
 * 保存完了の alert は beforeEach で登録したハンドラが閉じる。
 * @param {import('@playwright/test').Page} page
 * @param {string} updatedBookId - 変更後商品コード欄に入れる値。空文字なら変更後商品コードを消す
 */
async function saveUpdatedBookId(page, updatedBookId) {
    await page.locator('#book-modal .edit-mode-btn').click();
    await page.locator('#book-modal .edit-updated-asin').fill(updatedBookId);
    await page.locator('#book-modal .save-book-changes').click();
    await expect(page.locator('#book-modal .book-info-section')).toBeVisible();
}

/**
 * 詳細画面を閉じる。開いたままだと本棚の画面のボタンを押せない。
 * @param {import('@playwright/test').Page} page
 */
async function closeBookDetail(page) {
    await page.locator('#modal-close').click();
    await expect(page.locator('#book-modal')).toBeHidden();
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

/**
 * 詳細画面に出ている「変更後商品コード」の行。
 * @param {import('@playwright/test').Page} page
 */
function updatedBookIdLine(page) {
    return page.locator('#book-modal .book-info-section p').filter({ hasText: '変更後商品コード:' });
}

test.beforeEach(async ({ page }) => {
    // 保存とエクスポートの完了は alert で知らせるので、閉じて進める
    page.on('dialog', dialog => dialog.accept());
    await serveFixtureData(page);
    await blockAmazonImages(page);
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
});

test('変更後商品コードを入れて保存すると、詳細画面に表示される', async ({ page }) => {
    await openBookDetail(page, TARGET_BOOK_ID);

    await saveUpdatedBookId(page, UPDATED_BOOK_ID);

    await expect(updatedBookIdLine(page)).toHaveText(`変更後商品コード: ${UPDATED_BOOK_ID}`);
});

test('変更後商品コードを保存した本の編集欄には、保存した値が入っている', async ({ page }) => {
    await openBookDetail(page, TARGET_BOOK_ID);
    await saveUpdatedBookId(page, UPDATED_BOOK_ID);

    await page.locator('#book-modal .edit-mode-btn').click();

    await expect(page.locator('#book-modal .edit-updated-asin')).toHaveValue(UPDATED_BOOK_ID);
});

test('変更後商品コードのない本の編集欄は空になっている', async ({ page }) => {
    await openBookDetail(page, TARGET_BOOK_ID);

    await page.locator('#book-modal .edit-mode-btn').click();

    await expect(page.locator('#book-modal .edit-updated-asin')).toHaveValue('');
});

test('変更後商品コードはエクスポートした library.json に updatedBookId として入る', async ({ page }) => {
    await openBookDetail(page, TARGET_BOOK_ID);
    await saveUpdatedBookId(page, UPDATED_BOOK_ID);
    await closeBookDetail(page);

    const exported = await exportLibrary(page);

    expect(exported.books[TARGET_BOOK_ID].updatedBookId).toBe(UPDATED_BOOK_ID);
});

test('変更後商品コードを空にして保存すると、詳細画面からもエクスポートからも消える', async ({ page }) => {
    await openBookDetail(page, TARGET_BOOK_ID);
    await saveUpdatedBookId(page, UPDATED_BOOK_ID);

    await saveUpdatedBookId(page, '');

    await expect(updatedBookIdLine(page)).toHaveCount(0);
    await closeBookDetail(page);
    const exported = await exportLibrary(page);
    expect(exported.books[TARGET_BOOK_ID]).not.toHaveProperty('updatedBookId');
});

test('変更後商品コードのない本は、エクスポートに updatedBookId を含まない', async ({ page }) => {
    const exported = await exportLibrary(page);

    expect(exported.books[TARGET_BOOK_ID]).not.toHaveProperty('updatedBookId');
});

test('エクスポートした library.json から復元しても、変更後商品コードが残る', async ({ page }) => {
    await openBookDetail(page, TARGET_BOOK_ID);
    await saveUpdatedBookId(page, UPDATED_BOOK_ID);
    await closeBookDetail(page);
    const exported = await exportLibrary(page);
    await serveLibraryJson(page, exported);

    await reloadFromLibraryJson(page, FIXTURE_BOOK_COUNT);
    await openBookDetail(page, TARGET_BOOK_ID);

    await expect(page.locator('#book-modal h2')).toHaveText(TARGET_BOOK_TITLE);
    await expect(updatedBookIdLine(page)).toHaveText(`変更後商品コード: ${UPDATED_BOOK_ID}`);
});

test('以前の形式の updatedAsin で書かれた library.json も読み込み、変更後商品コードとして表示する', async ({ page }) => {
    const legacyLibrary = JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8'));
    legacyLibrary.books[TARGET_BOOK_ID].updatedAsin = UPDATED_BOOK_ID;
    await serveLibraryJson(page, legacyLibrary);

    await reloadFromLibraryJson(page, FIXTURE_BOOK_COUNT);
    await openBookDetail(page, TARGET_BOOK_ID);

    await expect(updatedBookIdLine(page)).toHaveText(`変更後商品コード: ${UPDATED_BOOK_ID}`);
});

test('HTML を含む変更後商品コードを読み込んでも、文字のまま表示し、埋め込まれたスクリプトは動かない', async ({ page }) => {
    const injectedBookId = '"><img src=x onerror="window.injectedScriptRan=true">';
    const library = JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8'));
    library.books[TARGET_BOOK_ID].updatedBookId = injectedBookId;
    await serveLibraryJson(page, library);
    await reloadFromLibraryJson(page, FIXTURE_BOOK_COUNT);

    await openBookDetail(page, TARGET_BOOK_ID);
    await expect(updatedBookIdLine(page)).toHaveText(`変更後商品コード: ${injectedBookId}`);
    await page.locator('#book-modal .edit-mode-btn').click();

    await expect(page.locator('#book-modal .edit-updated-asin')).toHaveValue(injectedBookId);
    expect(await page.evaluate(() => window.injectedScriptRan)).toBeUndefined();
});
