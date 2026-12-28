// @ts-check
// HTML を含むデータを読み込んでも、スクリプトが動かず、書かれた文字のまま表示されるかを確かめる E2E テスト
const fs = require('node:fs');
const { test, expect } = require('./app-test');
const { serveFixtureData, serveLibraryJson, waitForBookshelf, reloadFromLibraryJson } = require('./fixture-data');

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
// テンプレートの置き換え箇所と、置き換えの指定に見える文字を含める。共有ページで、どちらも文字のまま出ることを確かめる
const BOOKSHELF_DESCRIPTION = `${injection('shelf-description')} {{BOOKS_HTML}} $&`;

const HTML_LIBRARY = {
    exportDate: '2026-01-01T00:00:00.000Z',
    books: {
        [BOOK_ID]: {
            title: TITLE, authors: AUTHORS, acquiredTime: 1700000000000, readStatus: 'READ',
            productImage: `javascript:window.__injected=['image']`, source: 'manual_add', addedDate: 1700000000000,
            memo: MEMO
        },
        [HTML_BOOK_ID]: {
            title: '商品コードに HTML がある本', authors: '著者', acquiredTime: 1700000000001, readStatus: 'READ',
            productImage: '', source: 'manual_add', addedDate: 1700000000001, memo: ''
        },
        B0HTML0003: {
            title: '春の章', authors: AUTHORS, acquiredTime: 1700000000002, readStatus: 'READ',
            productImage: '', source: 'manual_add', addedDate: 1700000000002, memo: ''
        },
        B0HTML0004: {
            title: '夏の章', authors: AUTHORS, acquiredTime: 1700000000003, readStatus: 'READ',
            productImage: '', source: 'manual_add', addedDate: 1700000000003, memo: ''
        }
    },
    bookshelves: [{
        id: BOOKSHELF_ID, name: BOOKSHELF_NAME, emoji: injection('shelf-emoji'),
        description: BOOKSHELF_DESCRIPTION, isPublic: true, books: [BOOK_ID, HTML_BOOK_ID]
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
    await expect(preview).toContainText(BOOKSHELF_DESCRIPTION);
    await expect(page.locator('#bookshelf-selector')).toContainText(BOOKSHELF_NAME);
    await page.locator('#manage-bookshelves').click();
    await expect(page.locator('#bookshelves-list .bookshelf-info h4')).toContainText(BOOKSHELF_NAME);
    await expect(page.locator('#bookshelves-list .bookshelf-info p')).toHaveText(BOOKSHELF_DESCRIPTION);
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
    await expect(sharedTab.locator('.bookshelf-description')).toHaveText(BOOKSHELF_DESCRIPTION);
    await expect(sharedTab.locator('meta[name="description"]')).toHaveAttribute('content', BOOKSHELF_DESCRIPTION);
    await expectNothingInjected(sharedTab);
});

test('表紙画像の URL が https: と http: でない本は、商品コードから作る画像を表示する', async ({ page }) => {
    const cover = page.locator(`.book-item[data-book-id="${BOOK_ID}"] img.book-cover`);

    await expect(cover).toHaveAttribute('data-src', `https://images-na.ssl-images-amazon.com/images/P/${BOOK_ID}.01.L.jpg`);
    await expectNothingInjected(page);
});

test('ハイライトは、本文の HTML を文字のまま表示する', async ({ page }) => {
    const highlightText = `${injection('highlight')} を含むハイライトの本文`;
    await page.route('**/data/highlights-index.json*', route => route.fulfill({ json: { [BOOK_ID]: 'html-book.md' } }));
    await page.route('**/data/HighlightsASCII/html-book.md', route => route.fulfill({
        contentType: 'text/markdown',
        body: `# 本\n\n## Highlights\n\n${highlightText} — location: [120]\n\n---\n\n2 つめのハイライトの本文です。 — location: [240]\n`
    }));

    await page.locator(`.book-item[data-book-id="${BOOK_ID}"] .detail-link`).click();

    const highlights = page.locator('#book-modal .book-highlights-section');
    await expect(highlights.locator('.highlights-count')).toHaveText('2個のハイライト');
    await expect(highlights.locator('.highlight-text').first()).toHaveText(`"${highlightText}"`);
    await expect(highlights.locator('.highlight-location').first()).toHaveText('Kindle の位置: 120');
    await expectNothingInjected(page);
});

test('ハイライトのない本は、ハイライトがないことを表示する', async ({ page }) => {
    await page.locator(`.book-item[data-book-id="${BOOK_ID}"] .detail-link`).click();

    await expect(page.locator('#book-modal .book-highlights-section .no-highlights')).toBeVisible();
});

test('「シリーズにまとめる」画面は、シリーズ名とタイトルの HTML を文字のまま表示する', async ({ page }) => {
    await page.locator('.series-item .series-cover-link').click();
    await page.locator('.series-edit-button').click();
    const editor = page.locator('.series-editor-overlay');

    await expect(editor.locator('.series-editor-name')).toHaveValue(SERIES_NAME);
    await expect(editor.locator('.series-editor-row')).toHaveCount(2);
    await expect(editor.locator('.series-editor-row-meta').first()).toContainText(AUTHORS);
    await expectNothingInjected(page);
});

test('取り込む本の一覧と取り込みの結果は、タイトルと著者の HTML を文字のまま表示する', async ({ page }) => {
    const kindleBooks = [{
        bookId: 'K0HTML0001', title: TITLE, authors: AUTHORS, acquiredTime: 1700000000000, readStatus: 'UNKNOWN', productImage: ''
    }];
    await page.locator('#import-kindle').click();
    await page.locator('#kindle-file-input').setInputFiles({
        name: 'kindle.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(kindleBooks))
    });
    await page.locator('#import-from-file').click();

    await expect(page.locator('.book-selection-title')).toHaveText(TITLE);
    await expect(page.locator('.book-selection-author')).toHaveText(AUTHORS);
    await page.locator('.book-selection-item input[type="checkbox"]').check();
    await page.locator('#import-selected-books').click();
    await expect(page.locator('#import-results .stat-value.success')).toHaveText('1');
    await expect(page.locator('#import-results .import-note')).toContainText('新規追加: 1冊');
    await expectNothingInjected(page);
});

test('タイトルが文字列でない本があると、起動を止めて、どの本かを表示する', async ({ page, appServer }) => {
    const brokenLibrary = structuredClone(HTML_LIBRARY);
    brokenLibrary.books[BOOK_ID].title = { text: '題' };
    await serveLibraryJson(page, brokenLibrary);
    // 蔵書ファイルは、データベースにまだ何も取り込んでいないときにだけ読まれる
    await appServer.restartWithEmptyDatabase();

    await page.reload();

    await expect(page.locator('#bookshelf .error-message')).toContainText(`bookId=${BOOK_ID}`);
    await expect(page.locator('#bookshelf .error-message')).toContainText('title が文字列ではありません');
});

test('HTML に埋め込めない値で画面を表示できなかったら、そのことを知らせる', async ({ page, appServer }) => {
    const messages = [];
    page.removeAllListeners('dialog');
    page.on('dialog', dialog => {
        messages.push(dialog.message());
        return dialog.accept();
    });

    // 詳細画面だけが表示する項目に、文字でない値を入れた本を開かせる
    const [bookId] = Object.keys(HTML_LIBRARY.books);
    await serveLibraryJson(page, {
        ...HTML_LIBRARY, books: { ...HTML_LIBRARY.books, [bookId]: { ...HTML_LIBRARY.books[bookId], updatedBookId: true } }
    });
    await reloadFromLibraryJson(page, appServer, Object.keys(HTML_LIBRARY.books).length);
    await page.locator(`.book-item[data-book-id="${bookId}"] .detail-link`).first().click();

    await expect.poll(() => messages).toHaveLength(1);
    expect(messages[0]).toContain('画面を表示できませんでした');
});
