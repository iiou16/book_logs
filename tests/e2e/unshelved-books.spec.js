// @ts-check
// どの本棚にも入っていない本だけの一覧を、画面から操作して確かめる E2E テスト
const fs = require('node:fs');
const { test, expect } = require('./app-test');
const {
    FIXTURE_BOOK_COUNT, FIXTURE_LIBRARY_PATH, serveFixtureData, serveLibraryJson, waitForBookshelf,
    readStoredUserData, reloadWithConfig
} = require('./fixture-data');

const UNSHELVED_VALUE = 'unshelved';
const ALL_BOOK_IDS = Object.keys(JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8')).books);
/** 6 冊を入れた本棚。残りの 5 冊（B000000007、08、11、12、13）が、どの本棚にも入っていない */
const SIX_BOOK_SHELF = {
    id: 'shelf1', name: '棚',
    books: ['B000000001', 'B000000002', 'B000000003', 'B000000004', 'B000000005', 'B000000006']
};
const UNSHELVED_BOOK_IDS = ['B000000007', 'B000000008', 'B000000011', 'B000000012', 'B000000013'];

test.beforeEach(async ({ page }) => {
    page.on('dialog', dialog => dialog.accept());
    await serveFixtureData(page);
    await page.route('https://images-na.ssl-images-amazon.com/**', route => route.abort());
});

/**
 * 一覧に出ている本の ID を、表示の順に返す。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<string[]>}
 */
async function readListedBookIds(page) {
    return page.locator('#bookshelf .book-item').evaluateAll(cards => cards.map(card => card.dataset.bookId));
}

/**
 * テスト用の蔵書に本棚などを足して開き、どの本棚にも入っていない本の一覧に切り替える。
 * @param {import('@playwright/test').Page} page
 * @param {Object} libraryChanges - 蔵書ファイルの最上位の項目のうち、差し替えるもの（本棚など）
 * @param {Object} settings - テスト用の設定のうち、変えるもの
 */
async function openUnshelvedList(page, libraryChanges, settings) {
    const library = JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8'));
    await serveLibraryJson(page, { ...library, ...libraryChanges });
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
    await reloadWithConfig(page, settings, FIXTURE_BOOK_COUNT);
    await page.locator('#bookshelf-selector').selectOption(UNSHELVED_VALUE);
}

/**
 * 一覧の本の詳細を開き、その本を本棚に入れて、詳細を閉じる。
 * @param {import('@playwright/test').Page} page
 * @param {string} bookId - 一覧に出ている本
 * @param {string} bookshelfId
 */
async function addListedBookToBookshelf(page, bookId, bookshelfId) {
    await page.locator(`#bookshelf .book-item[data-book-id="${bookId}"] .detail-link`).click();
    await page.locator('#book-modal .edit-mode-btn').click();
    await page.locator(`#bookshelf-select-${bookId}`).selectOption(bookshelfId);
    await page.locator('#book-modal .add-to-bookshelf').click();
    await page.locator('#book-modal .modal-close').click();
}

test('本棚の切り替えの「全ての本」の次に、どの本棚にも入っていない本の項目を、冊数つきで出す', async ({ page }) => {
    const library = JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8'));
    await serveLibraryJson(page, { ...library, bookshelves: [SIX_BOOK_SHELF] });

    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

    await expect(page.locator('#bookshelf-selector option'))
        .toHaveText(['📚 全ての本', '📭 どの本棚にも入っていない本（5冊）', '📚 棚']);
    await expect(page.locator('#bookshelf-selector')).toHaveValue('all');
});

test('項目を選ぶと、どの本棚にも入っていない本だけを出し、検索と並べ替えも効く', async ({ page }) => {
    await openUnshelvedList(page, { bookshelves: [SIX_BOOK_SHELF] }, { enableSeriesGrouping: false });

    expect(await readListedBookIds(page)).toEqual(UNSHELVED_BOOK_IDS);
    await page.locator('#search-input').fill('星座');
    expect(await readListedBookIds(page)).toEqual(['B000000011', 'B000000012', 'B000000013']);
    await page.locator('#search-input').fill('');
    await page.locator('#sort-order').selectOption('title');
    expect(await readListedBookIds(page)).toEqual(['B000000008', 'B000000013', 'B000000012', 'B000000011', 'B000000007']);
});

test('公開する本棚から切り替えると、共有ページを開くボタンを隠す', async ({ page }) => {
    await openUnshelvedList(page, { bookshelves: [{ ...SIX_BOOK_SHELF, isPublic: true }] }, {});
    await page.locator('#bookshelf-selector').selectOption(SIX_BOOK_SHELF.id);
    await expect(page.locator('#view-static-page')).toBeVisible();

    await page.locator('#bookshelf-selector').selectOption(UNSHELVED_VALUE);

    await expect(page.locator('#view-static-page')).toBeHidden();
});

test('表示している間に本を足すと、足した本が一覧に出て、項目の冊数が増える', async ({ page }) => {
    await page.route('https://www.googleapis.com/**', route => route.abort());
    await openUnshelvedList(page, { bookshelves: [SIX_BOOK_SHELF] }, { enableSeriesGrouping: false });

    await page.locator('#add-book-manually').click();
    await page.locator('#manual-asin').fill('B0NEWBOOK1');
    await page.locator('#manual-title').fill('足した本');
    await page.locator('#manual-authors').fill('著者Z');
    await page.locator('#add-manually').click();

    await expect(page.locator('#bookshelf-selector option:checked')).toHaveText('📭 どの本棚にも入っていない本（6冊）');
    await expect(page.locator('#bookshelf .book-item[data-book-id="B0NEWBOOK1"]')).toHaveCount(1);
    await expect(page.locator('#bookshelf-selector')).toHaveValue(UNSHELVED_VALUE);
});

test('蔵書ファイルに、ID が「全ての本」の値と同じ本棚があっても、全ての本の一覧は、すべての本を出す', async ({ page }) => {
    const library = JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8'));
    await serveLibraryJson(page, { ...library, bookshelves: [{ id: 'all', name: '棚', books: ['B000000006'] }] });
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

    await reloadWithConfig(page, { enableSeriesGrouping: false }, FIXTURE_BOOK_COUNT);

    await expect(page.locator('#bookshelf .book-item')).toHaveCount(FIXTURE_BOOK_COUNT);
});

test('一覧の本を本棚に入れると、一覧から消え、項目の冊数が減り、ページは変わらない', async ({ page }) => {
    await openUnshelvedList(page, { bookshelves: [SIX_BOOK_SHELF] }, { enableSeriesGrouping: false, booksPerPage: 2 });
    await page.locator('#pagination .next-page').click();
    expect(await readListedBookIds(page)).toEqual(['B000000011', 'B000000012']);

    await addListedBookToBookshelf(page, 'B000000011', SIX_BOOK_SHELF.id);

    await expect(page.locator('#bookshelf .book-item[data-book-id="B000000011"]')).toHaveCount(0);
    expect(await readListedBookIds(page)).toEqual(['B000000012', 'B000000013']);
    await expect(page.locator('#pagination .current-page')).toHaveText('2');
    await expect(page.locator('#bookshelf-selector option:checked')).toHaveText('📭 どの本棚にも入っていない本（4冊）');
    await expect(page.locator('#bookshelf-selector')).toHaveValue(UNSHELVED_VALUE);
});

test('シリーズ詳細から全巻を本棚に入れると、そのシリーズが一覧から消え、項目の冊数が減る', async ({ page }) => {
    await openUnshelvedList(page, { bookshelves: [SIX_BOOK_SHELF] }, { enableSeriesGrouping: true });
    const seriesCard = page.locator('#bookshelf .series-item', { hasText: '星座の本' });

    await seriesCard.locator('.series-cover-link').click();
    const overlay = page.locator('.series-modal-overlay');
    await overlay.locator('#series-bookshelf-select').selectOption(SIX_BOOK_SHELF.id);
    await overlay.locator('#add-series-to-bookshelf').click();

    await expect(seriesCard).toHaveCount(0);
    expect(await readListedBookIds(page)).toEqual(['B000000007', 'B000000008']);
    await expect(page.locator('#bookshelf-selector option:checked')).toHaveText('📭 どの本棚にも入っていない本（2冊）');
});

test('まとめての振り分けで本棚に入った本も、一覧から消え、ページは変わらない', async ({ page }) => {
    const rule = { id: 'rule1', bookshelfId: SIX_BOOK_SHELF.id, clue: 'title', keyword: '物語' };
    await openUnshelvedList(
        page,
        { bookshelves: [SIX_BOOK_SHELF], bookshelfAutoAssign: { rules: [rule], assignments: {}, exclusions: {} } },
        { enableSeriesGrouping: false, booksPerPage: 2 }
    );
    await page.locator('#pagination .next-page').click();
    expect(await readListedBookIds(page)).toEqual(['B000000011', 'B000000012']);

    await page.locator('#manage-bookshelves').click();
    await page.locator('#open-bookshelf-rules').click();
    await page.locator('#preview-bookshelf-assignment').click();
    await page.locator('#apply-bookshelf-assignment').click();

    await expect(page.locator('#bookshelf-selector option:checked')).toHaveText('📭 どの本棚にも入っていない本（3冊）');
    await expect(page.locator('#pagination .current-page')).toHaveText('2');
    expect(await readListedBookIds(page)).toEqual(['B000000013']);
});

test('最後のページの本をすべて本棚に入れると、1 つ前のページを出す', async ({ page }) => {
    await openUnshelvedList(page, { bookshelves: [SIX_BOOK_SHELF] }, { enableSeriesGrouping: false, booksPerPage: 4 });
    await page.locator('#pagination .next-page').click();
    expect(await readListedBookIds(page)).toEqual(['B000000013']);

    await addListedBookToBookshelf(page, 'B000000013', SIX_BOOK_SHELF.id);

    await expect(page.locator('#bookshelf .book-item')).toHaveCount(4);
    expect(await readListedBookIds(page)).toEqual(UNSHELVED_BOOK_IDS.slice(0, 4));
});

test('最後の 1 冊を本棚に入れると、どの本棚にも入っていない本がないことを知らせる', async ({ page }) => {
    const allButOne = { id: 'shelf1', name: '棚', books: ALL_BOOK_IDS.filter(bookId => bookId !== 'B000000006') };
    await openUnshelvedList(page, { bookshelves: [allButOne] }, {});
    expect(await readListedBookIds(page)).toEqual(['B000000006']);
    await expect(page.locator('#bookshelf .book-list-empty')).toHaveCount(0);

    await addListedBookToBookshelf(page, 'B000000006', allButOne.id);

    await expect(page.locator('#bookshelf .book-list-empty')).toHaveText('📭 どの本棚にも入っていない本はありません');
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(0);
    await expect(page.locator('#bookshelf-selector option:checked')).toHaveText('📭 どの本棚にも入っていない本（0冊）');
});

test('入っていない本はあるが、検索に合う本がないだけのときは、ないことの知らせを出さない', async ({ page }) => {
    await openUnshelvedList(page, { bookshelves: [SIX_BOOK_SHELF] }, {});

    await page.locator('#search-input').fill('冒険譚');

    await expect(page.locator('#bookshelf .book-item')).toHaveCount(0);
    await expect(page.locator('#bookshelf .book-list-empty')).toHaveCount(0);
});

test('ほかの一覧に切り替えると、ないことの知らせを消す', async ({ page }) => {
    await openUnshelvedList(page, { bookshelves: [{ id: 'shelf1', name: '棚', books: ALL_BOOK_IDS }] }, { enableSeriesGrouping: false });
    await expect(page.locator('#bookshelf .book-list-empty')).toBeVisible();

    await page.locator('#bookshelf-selector').selectOption('all');

    await expect(page.locator('#bookshelf .book-list-empty')).toHaveCount(0);
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(FIXTURE_BOOK_COUNT);
});

test('シリーズをまとめる表示では、本棚に入っていない巻だけをまとめ、1 巻だけ残ったシリーズは本として出す', async ({ page }) => {
    const partlyShelved = { id: 'shelf1', name: '棚', books: ['B000000001', 'B000000011'] };
    await openUnshelvedList(page, { bookshelves: [partlyShelved] }, { enableSeriesGrouping: true });

    const seriesCard = page.locator('#bookshelf .series-item', { hasText: '星座の本' });
    await expect(seriesCard.locator('.series-badge')).toHaveText('全2巻');
    await expect(page.locator('#bookshelf .book-item[data-book-id="B000000002"]')).toHaveCount(1);
    await expect(page.locator('#bookshelf .series-item', { hasText: '冒険譚' })).toHaveCount(0);
});

test('表示している間に本棚を消すと、その本棚にだけ入っていた本が一覧に出る', async ({ page }) => {
    await openUnshelvedList(page, { bookshelves: [SIX_BOOK_SHELF] }, { enableSeriesGrouping: false });
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(UNSHELVED_BOOK_IDS.length);

    await page.locator('#manage-bookshelves').click();
    await page.locator(`.delete-bookshelf[data-id="${SIX_BOOK_SHELF.id}"]`).click();

    await expect(page.locator('#bookshelf-selector')).toHaveValue(UNSHELVED_VALUE);
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(FIXTURE_BOOK_COUNT);
    await expect(page.locator('#bookshelf-selector option:checked'))
        .toHaveText(`📭 どの本棚にも入っていない本（${FIXTURE_BOOK_COUNT}冊）`);
});

test('表示している間に、シリーズ詳細から全巻を本棚から外すと、外れた巻が一覧に出る', async ({ page }) => {
    const oneVolumeShelf = { id: 'shelf1', name: '棚', books: ['B000000011'] };
    await openUnshelvedList(page, { bookshelves: [oneVolumeShelf] }, { enableSeriesGrouping: true });
    const seriesCard = page.locator('#bookshelf .series-item', { hasText: '星座の本' });
    await expect(seriesCard.locator('.series-badge')).toHaveText('全2巻');

    await seriesCard.locator('.series-cover-link').click();
    const overlay = page.locator('.series-modal-overlay');
    await overlay.locator('#series-bookshelf-select').selectOption(oneVolumeShelf.id);
    await overlay.locator('#remove-series-from-bookshelf').click();

    await expect(seriesCard.locator('.series-badge')).toHaveText('全3巻');
    await expect(page.locator('#bookshelf-selector option:checked'))
        .toHaveText(`📭 どの本棚にも入っていない本（${FIXTURE_BOOK_COUNT}冊）`);
});

test('本をドラッグすると、この一覧だけの並び順として保存する', async ({ page }) => {
    await openUnshelvedList(page, { bookshelves: [SIX_BOOK_SHELF] }, { enableSeriesGrouping: false });

    await page.locator('.book-item[data-book-id="B000000011"]').dragTo(page.locator('.book-item[data-book-id="B000000007"]'));

    await expect(page.locator('#sort-order')).toHaveValue('custom');
    expect(await readListedBookIds(page))
        .toEqual(['B000000011', 'B000000007', 'B000000008', 'B000000012', 'B000000013']);
    const { bookOrder } = await readStoredUserData(page);
    expect(bookOrder[UNSHELVED_VALUE]).toEqual(['B000000011', 'B000000007', 'B000000008', 'B000000012', 'B000000013']);
    expect(bookOrder.all).toBeUndefined();
});

test('読み込み直すと、全ての本の一覧に戻る', async ({ page }) => {
    await openUnshelvedList(page, { bookshelves: [SIX_BOOK_SHELF] }, { enableSeriesGrouping: false });
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(UNSHELVED_BOOK_IDS.length);

    await page.reload();
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

    await expect(page.locator('#bookshelf-selector')).toHaveValue('all');
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(FIXTURE_BOOK_COUNT);
});
