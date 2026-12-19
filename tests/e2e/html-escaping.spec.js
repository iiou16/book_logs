// @ts-check
// HTML を含むデータを読み込んでも、スクリプトが動かず、書かれた文字のまま表示されるかを確かめる E2E テスト
const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const { serveFixtureData, serveLibraryJson, waitForBookshelf } = require('./fixture-data');

/**
 * 読み込まれて HTML として解釈されると、window.__injected に名前を残す値を作る。
 * @param {string} name - どの項目から動いたかを見分ける名前
 */
function injection(name) {
    return `<img src=x onerror="window.__injected=(window.__injected||[]).concat('${name}')">`;
}

const BOOK_ID = 'B0HTML0001';
const HTML_BOOK_ID = `"><img src=x onerror="window.__injected=['bookId']">`;
const TITLE = `${injection('title')}"'<b>題</b>`;
const AUTHORS = injection('authors');
const MEMO = `${injection('memo')} [押す](javascript:window.__injected=['memo-link']) [安全なリンク](https://example.com/page)`;
const SERIES_NAME = injection('series');
const BOOKSHELF_ID = 'bookshelf_html';
const BOOKSHELF_NAME = `棚${injection('shelf-name')}`;

const HTML_LIBRARY = {
    exportDate: '2026-01-01T00:00:00.000Z',
    books: {
        [BOOK_ID]: {
            title: TITLE, authors: AUTHORS, acquiredTime: 1700000000000, readStatus: 'READ',
            productImage: `javascript:window.__injected=['image']`, source: 'manual_add', addedDate: 1700000000000,
            memo: MEMO, rating: 3
        },
        [HTML_BOOK_ID]: {
            title: '商品コードに HTML がある本', authors: '著者', acquiredTime: 1700000000001, readStatus: 'READ',
            productImage: '', source: 'manual_add', addedDate: 1700000000001, memo: '', rating: 0
        },
        B0HTML0003: {
            title: '春の章', authors: AUTHORS, acquiredTime: 1700000000002, readStatus: 'READ',
            productImage: '', source: 'manual_add', addedDate: 1700000000002, memo: '', rating: 0
        },
        B0HTML0004: {
            title: '夏の章', authors: AUTHORS, acquiredTime: 1700000000003, readStatus: 'READ',
            productImage: '', source: 'manual_add', addedDate: 1700000000003, memo: '', rating: 0
        }
    },
    bookshelves: [{
        id: BOOKSHELF_ID, name: BOOKSHELF_NAME, emoji: injection('shelf-emoji'),
        description: injection('shelf-description'), isPublic: true, books: [BOOK_ID, HTML_BOOK_ID]
    }],
    settings: {},
    bookOrder: {},
    seriesOverrides: {
        B0HTML0003: { seriesName: SERIES_NAME, volumeNumber: 1 },
        B0HTML0004: { seriesName: SERIES_NAME, volumeNumber: 2 }
    },
    stats: { totalBooks: 4, notesCount: 1 },
    version: '2.0'
};

/**
 * データの値が HTML として解釈されていないことを確かめる。
 * @param {import('@playwright/test').Page} page
 */
async function expectNothingInjected(page) {
    await expect(page.locator('img[src="x"]')).toHaveCount(0);
    await expect(page.locator('a[href^="javascript"], img[src^="javascript"], img[data-src^="javascript"]')).toHaveCount(0);
    expect(await page.evaluate(() => window['__injected'])).toBeUndefined();
}

test.beforeEach(async ({ page }) => {
    page.on('dialog', dialog => dialog.accept());
    await serveFixtureData(page);
    await serveLibraryJson(page, HTML_LIBRARY);
    await page.route('https://images-na.ssl-images-amazon.com/**', route => route.abort());
    await page.goto('/');
    await waitForBookshelf(page, Object.keys(HTML_LIBRARY.books).length);
});

test('一覧のカードは、タイトル・著者・メモ・シリーズ名の HTML を文字のまま表示する', async ({ page }) => {
    const card = page.locator(`.book-item[data-book-id="${BOOK_ID}"]`);

    await expect(card.locator('.book-title')).toHaveText(TITLE);
    await expect(card.locator('.book-author')).toHaveText(AUTHORS);
    await expect(card.locator('.book-memo')).toContainText(injection('memo'));
    await expect(page.locator('.series-item .book-title')).toHaveText(SERIES_NAME);
    await expectNothingInjected(page);
});

test('メモのリンクは、https: のものだけをリンクにし、javascript: のものは文字のまま表示する', async ({ page }) => {
    await page.locator(`.book-item[data-book-id="${BOOK_ID}"] .detail-link`).click();
    const memo = page.locator('#book-modal .note-display');

    await expect(memo.locator('a')).toHaveCount(1);
    await expect(memo.locator('a')).toHaveAttribute('href', 'https://example.com/page');
    await expect(memo.locator('a')).toHaveText('安全なリンク');
    await expect(memo).toContainText(`[押す](javascript:window.__injected=['memo-link'])`);
    await expectNothingInjected(page);
});

test('本の詳細と編集欄は、タイトル・著者・メモの HTML を文字のまま表示する', async ({ page }) => {
    await page.locator(`.book-item[data-book-id="${BOOK_ID}"] .detail-link`).click();
    const modal = page.locator('#book-modal');

    await expect(modal.locator('.book-info-section h2')).toHaveText(TITLE);
    await expect(modal.locator('.book-info-section')).toContainText(AUTHORS);
    await modal.locator('.edit-mode-btn').click();
    await expect(modal.locator('.edit-title')).toHaveValue(TITLE);
    await expect(modal.locator('.edit-authors')).toHaveValue(AUTHORS);
    await expect(modal.locator('.note-textarea')).toHaveValue(MEMO);
    await expect(modal.locator('.bookshelf-select')).toContainText(BOOKSHELF_NAME);
    await expect(modal.locator('.current-bookshelves')).toContainText(BOOKSHELF_NAME);
    await expectNothingInjected(page);
});

test('商品コードに HTML がある本は、詳細を開いても、商品コードを文字のまま表示する', async ({ page }) => {
    await page.locator('.book-item', { hasText: '商品コードに HTML がある本' }).locator('.detail-link').click();
    const modal = page.locator('#book-modal');

    await expect(modal.locator('.book-info-section')).toContainText(`商品コード: ${HTML_BOOK_ID}`);
    await modal.locator('.edit-mode-btn').click();
    await expect(modal.locator('.edit-original-asin')).toHaveValue(HTML_BOOK_ID);
    await expectNothingInjected(page);
});

test('本棚の一覧・選択欄・管理画面は、本棚の名前と説明の HTML を文字のまま表示する', async ({ page }) => {
    const preview = page.locator(`.bookshelf-preview[data-bookshelf-id="${BOOKSHELF_ID}"]`);

    await expect(preview.locator('h3')).toContainText(BOOKSHELF_NAME);
    await expect(preview).toContainText(injection('shelf-description'));
    await expect(page.locator('#bookshelf-selector')).toContainText(BOOKSHELF_NAME);
    await page.locator('#manage-bookshelves').click();
    await expect(page.locator('#bookshelves-list .bookshelf-info h4')).toContainText(BOOKSHELF_NAME);
    await expect(page.locator('#bookshelves-list .bookshelf-info p')).toHaveText(injection('shelf-description'));
    await expectNothingInjected(page);
});

test('シリーズ詳細は、シリーズ名と著者の HTML を文字のまま表示する', async ({ page }) => {
    await page.locator('.series-item .series-cover-link').click();
    const modal = page.locator('.series-modal-overlay');

    await expect(modal.locator('.series-modal-title')).toHaveText(SERIES_NAME);
    await expect(modal.locator('.series-modal-author')).toHaveText(AUTHORS);
    await expect(modal.locator('#series-bookshelf-select')).toContainText(BOOKSHELF_NAME);
    await expectNothingInjected(page);
});

test('共有ページは、本棚と本の HTML をエスケープして書き出し、結果の画面にも文字のまま表示する', async ({ page }) => {
    await page.locator('#manage-bookshelves').click();
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#bookshelves-list .share-bookshelf').click();
    const sharedPage = fs.readFileSync(await (await downloadPromise).path(), 'utf8');

    expect(sharedPage).not.toContain('<img src=x');
    expect(sharedPage).not.toMatch(/(href|src)="javascript:/);
    expect(sharedPage).toContain('&lt;img src=x onerror=&quot;window.__injected');
    expect(sharedPage).toContain('<a href="https://example.com/page" target="_blank" rel="noopener noreferrer">安全なリンク</a>');
    await expect(page.locator('#share-results .generation-info')).toContainText(BOOKSHELF_NAME);
    await expectNothingInjected(page);
});

test('共有ページを開いても、本棚と本の HTML はスクリプトとして動かない', async ({ page, context }) => {
    await page.locator('#manage-bookshelves').click();
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#bookshelves-list .share-bookshelf').click();
    const sharedPage = fs.readFileSync(await (await downloadPromise).path(), 'utf8');
    const sharedTab = await context.newPage();
    await sharedTab.route('**/static/shared.html', route => route.fulfill({ contentType: 'text/html', body: sharedPage }));
    await sharedTab.route('https://images-na.ssl-images-amazon.com/**', route => route.abort());

    await sharedTab.goto('/static/shared.html');

    await expect(sharedTab.locator('.static-book-title').first()).toHaveText(TITLE);
    await expect(sharedTab.locator('.static-book-memo a')).toHaveCount(1);
    await expectNothingInjected(sharedTab);
});
