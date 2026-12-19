// @ts-check
// 一覧の検索、星評価での絞り込み、並び替え、本棚ごとの並び順を、画面から操作して確かめる E2E テスト
const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const {
    FIXTURE_BOOK_COUNT, FIXTURE_LIBRARY_PATH, serveFixtureData, serveLibraryJson, waitForBookshelf
} = require('./fixture-data');

/**
 * 一覧に出ている本の ID を、表示の順に返す。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<string[]>}
 */
async function readListedBookIds(page) {
    return page.locator('#bookshelf .book-item').evaluateAll(cards => cards.map(card => card.dataset.bookId));
}

test.beforeEach(async ({ page }) => {
    page.on('dialog', dialog => dialog.accept());
    await serveFixtureData(page);
    await page.route('https://images-na.ssl-images-amazon.com/**', route => route.abort());
});

/**
 * テスト用の蔵書を開き、1 冊ずつ並ぶように、シリーズのまとめを外す。
 * @param {import('@playwright/test').Page} page
 */
async function openUngroupedList(page) {
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
    await page.locator('#series-grouping').uncheck();
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(FIXTURE_BOOK_COUNT);
}

test('検索欄に入れた文字をタイトルか著者に含む本だけを表示し、消すと元に戻る', async ({ page }) => {
    await openUngroupedList(page);

    await page.locator('#search-input').fill('著者b');

    expect(await readListedBookIds(page)).toEqual(['B000000007', 'B000000008']);
    await page.locator('#search-input').fill('星座');
    expect(await readListedBookIds(page)).toEqual(['B000000011', 'B000000012', 'B000000013']);
    await page.locator('#search-input').fill('');
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(FIXTURE_BOOK_COUNT);
});

test('星評価のチェックを外すと、その星評価の本を表示しない', async ({ page }) => {
    await openUngroupedList(page);
    await page.evaluate(() => window.bookshelf.saveRating('B000000006', 4));

    await page.locator('#star-4').uncheck();

    expect(await readListedBookIds(page)).not.toContain('B000000006');
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(FIXTURE_BOOK_COUNT - 1);
    await page.locator('#star-4').check();
    await page.locator('#star-0').uncheck();
    expect(await readListedBookIds(page)).toEqual(['B000000006']);
});

test('並び順を選ぶとその順に並べ、昇順と降順のボタンで逆にする', async ({ page }) => {
    await openUngroupedList(page);

    await page.locator('#sort-order').selectOption('title');

    const descending = await readListedBookIds(page);
    expect(descending[0]).toBe('B000000008');
    expect(descending.at(-1)).toBe('B000000001');
    await page.locator('#sort-direction').click();
    const ascending = await readListedBookIds(page);
    expect(ascending[0]).toBe('B000000001');
    expect(ascending.at(-1)).toBe('B000000008');
    await page.locator('#sort-order').selectOption('authors');
    expect((await readListedBookIds(page)).slice(-3)).toEqual(['B000000011', 'B000000012', 'B000000013']);
});

test('本棚を選ぶと、その本棚の本を、その本棚で並べた順に表示する', async ({ page }) => {
    const library = JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8'));
    library.bookshelves = [{ id: 'shelf1', name: '棚', books: ['B000000006', 'B000000007', 'B000000008'] }];
    library.bookOrder = { all: ['B000000013'], shelf1: ['B000000008', 'B000000006'] };
    await serveLibraryJson(page, library);
    await openUngroupedList(page);

    await page.locator('#bookshelf-selector').selectOption('shelf1');

    expect(await readListedBookIds(page)).toEqual(['B000000008', 'B000000006', 'B000000007']);
    await page.locator('#bookshelf-selector').selectOption('all');
    expect((await readListedBookIds(page))[0]).toBe('B000000013');
});

test('「全て表示」を選んだ後に本棚から全ての本へ切り替えても、すべてを 1 ページに出す', async ({ page }) => {
    const library = JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8'));
    library.bookshelves = [{ id: 'shelf1', name: '棚', books: ['B000000006', 'B000000007'] }];
    await serveLibraryJson(page, library);
    await openUngroupedList(page);
    await page.locator('#bookshelf-selector').selectOption('shelf1');
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(2);

    await page.locator('#books-per-page').selectOption('all');
    await page.locator('#bookshelf-selector').selectOption('all');

    await expect(page.locator('#bookshelf .book-item')).toHaveCount(FIXTURE_BOOK_COUNT);
    await expect(page.locator('#pagination button')).toHaveCount(0);
});
