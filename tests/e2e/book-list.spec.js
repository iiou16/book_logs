// @ts-check
// 一覧の検索、絞り込み、並び替え、表示モード、カード、ページ送り、ドラッグでの並べ替えを、画面から操作して確かめる E2E テスト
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

test('表示モードを切り替えると、一覧の見た目と、押されているボタンが変わる', async ({ page }) => {
    await openUngroupedList(page);

    await page.locator('#view-list').click();

    await expect(page.locator('#bookshelf')).toHaveClass(/view-list/);
    await expect(page.locator('#view-list')).toHaveClass(/active/);
    await expect(page.locator('#view-covers')).not.toHaveClass(/active/);
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(FIXTURE_BOOK_COUNT);
    await expect(page.locator('#bookshelf .book-item .book-cover-placeholder').first()).toHaveText('📖');
    await page.locator('#view-covers').click();
    await expect(page.locator('#bookshelf')).toHaveClass(/view-covers/);
    await expect(page.locator('#bookshelf .book-item .book-cover-placeholder').first()).toHaveText('冒険譚 1');
});

test('昇順と降順のボタンは、並び順に合わせた文字を出し、カスタム順のときは押せない', async ({ page }) => {
    await openUngroupedList(page);
    const button = page.locator('#sort-direction');

    await expect(button).toHaveText('📝 カスタム順');
    await expect(button).toBeDisabled();
    await page.locator('#sort-order').selectOption('acquiredTime');
    await expect(button).toHaveText('↓ 新しい順');
    await expect(button).toBeEnabled();
    await button.click();
    await expect(button).toHaveText('↑ 古い順');
    await page.locator('#sort-order').selectOption('title');
    await expect(button).toHaveText('↑ 昇順（A→Z）');
});

test('カードのメモは、長すぎる分を「...」にして出し、リンクと星評価も出す', async ({ page }) => {
    const library = JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8'));
    library.books.B000000006.memo = `[公式](https://example.com/) ${'あ'.repeat(400)}`;
    library.books.B000000006.rating = 2;
    await serveLibraryJson(page, library);
    await openUngroupedList(page);
    const card = page.locator('.book-item[data-book-id="B000000006"]');

    const memoText = await card.locator('.book-memo').innerText();

    expect(memoText.endsWith('...')).toBe(true);
    expect(memoText.length).toBeLessThan(320);
    await expect(card.locator('.book-memo a')).toHaveAttribute('href', 'https://example.com/');
    await expect(card.locator('.book-rating .stars')).toHaveText('⭐⭐');
});

test('シリーズのカードは、絞り込みに残った巻の数を出し、押すとシリーズ詳細を開く', async ({ page }) => {
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
    const seriesCard = page.locator('.series-item', { hasText: '星座の本' });

    await expect(seriesCard.locator('.series-badge')).toHaveText('全3巻');
    await seriesCard.locator('.series-cover-link').click();

    await expect(page.locator('.series-modal-overlay .series-volumes-list .book-item')).toHaveCount(3);
});

test('本を別の本の上へドラッグすると、その直前へ動かし、並び順をカスタム順にして保存する', async ({ page }) => {
    await openUngroupedList(page);
    await page.locator('#sort-order').selectOption('title');
    await page.locator('#sort-direction').click();
    const [firstBookId, secondBookId, thirdBookId] = await readListedBookIds(page);

    await page.locator(`.book-item[data-book-id="${thirdBookId}"]`)
        .dragTo(page.locator(`.book-item[data-book-id="${firstBookId}"]`));

    await expect(page.locator('#sort-order')).toHaveValue('custom');
    await expect(page.locator('#bookshelf .book-item').first()).toHaveAttribute('data-book-id', thirdBookId);
    expect((await readListedBookIds(page)).slice(0, 3)).toEqual([thirdBookId, firstBookId, secondBookId]);
    const savedOrder = await page.evaluate(() => window.bookshelf.userData.bookOrder.all);
    expect(savedOrder.slice(0, 3)).toEqual([thirdBookId, firstBookId, secondBookId]);
    await expect(page.locator('#bookshelf .book-item .drag-handle')).toHaveCount(FIXTURE_BOOK_COUNT);
});

test('ページ送りのボタンを押すと、そのページの本を出し、端のページでは「前へ」「次へ」を押せなくする', async ({ page }) => {
    await openUngroupedList(page);
    await page.evaluate(() => window.bookshelf.bookListView.setBooksPerPage('5'));
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(5);
    const firstPageBookIds = await readListedBookIds(page);

    await expect(page.locator('#pagination .previous-page')).toBeDisabled();
    await page.locator('#pagination .next-page').click();

    await expect(page.locator('#pagination .current-page')).toHaveText('2');
    expect(await readListedBookIds(page)).not.toEqual(firstPageBookIds);
    await page.locator('#pagination button', { hasText: '3' }).click();
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(FIXTURE_BOOK_COUNT - 10);
    await expect(page.locator('#pagination .next-page')).toBeDisabled();
});
