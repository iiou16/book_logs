// @ts-check
// 一覧の検索、絞り込み、並び替え、表示モード、カード、ページ送り、ドラッグでの並べ替えを、画面から操作して確かめる E2E テスト
const fs = require('node:fs');
const { test, expect } = require('./app-test');
const {
    FIXTURE_BOOK_COUNT, FIXTURE_LIBRARY_PATH, serveFixtureData, serveLibraryJson, waitForBookshelf,
    readStoredUserData, reloadWithConfig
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

test('カードのメモは、長すぎる分を「...」にして出し、リンクも出す', async ({ page }) => {
    const library = JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8'));
    library.books.B000000006.memo = `[公式](https://example.com/) ${'あ'.repeat(400)}`;
    await serveLibraryJson(page, library);
    await openUngroupedList(page);
    const card = page.locator('.book-item[data-book-id="B000000006"]');

    const memoText = await card.locator('.book-memo').innerText();

    expect(memoText.endsWith('...')).toBe(true);
    expect(memoText.length).toBeLessThan(320);
    await expect(card.locator('.book-memo a')).toHaveAttribute('href', 'https://example.com/');
});

test('シリーズのカードは、絞り込みに残った巻の数を出し、押すとシリーズ詳細を開く', async ({ page }) => {
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
    const seriesCard = page.locator('.series-item', { hasText: '星座の本' });

    await expect(seriesCard.locator('.series-badge')).toHaveText('全3巻');
    await seriesCard.locator('.series-cover-link').click();

    await expect(page.locator('.series-modal-overlay .series-volumes-list .book-item')).toHaveCount(3);
});

/**
 * 時刻を、アプリが画面に出すのと同じ日付の文字にする。日付はブラウザの時間帯で決まるので、ブラウザの中で作る。
 * @param {import('@playwright/test').Page} page
 * @param {number} time - 1970 年からのミリ秒
 * @returns {Promise<string>}
 */
async function formatDisplayedDate(page, time) {
    return page.evaluate(value => new Date(value).toLocaleDateString('ja-JP'), time);
}

test('本のカードに、その本の購入日を出す', async ({ page }) => {
    const acquiredTime = Date.UTC(2024, 4, 10, 3);
    await serveModifiedLibrary(page, library => {
        library.books.B000000006.acquiredTime = acquiredTime;
    });
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

    const card = page.locator('.book-item[data-book-id="B000000006"]');

    await expect(card.locator('.book-acquired-date')).toHaveText(`購入日: ${await formatDisplayedDate(page, acquiredTime)}`);
});

for (const [caseName, removeAcquiredTime] of [
    ['項目がない', book => { delete book.acquiredTime; }],
    ['値が null の', book => { book.acquiredTime = null; }]
]) {
    test(`購入日の${caseName}本のカードには、購入日を「不明」と出す`, async ({ page }) => {
        await serveModifiedLibrary(page, library => removeAcquiredTime(library.books.B000000006));
        await page.goto('/');
        await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

        const card = page.locator('.book-item[data-book-id="B000000006"]');

        await expect(card.locator('.book-acquired-date')).toHaveText('購入日: 不明');
    });
}

test('最新刊が購入日を持たないシリーズのカードには、ほかの巻の購入日で補わずに「不明」と出す', async ({ page }) => {
    await serveModifiedLibrary(page, library => {
        delete library.books.B000000013.acquiredTime;
    });
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

    const seriesCard = page.locator('.series-item', { hasText: '星座の本' });

    await expect(seriesCard.locator('.book-acquired-date')).toHaveText('購入日: 不明');
});

test('最新刊が絞り込みで外れていても、シリーズのカードには最新刊の購入日を出す', async ({ page }) => {
    const latestVolumeAcquiredTime = Date.UTC(2023, 1, 20, 3);
    await serveModifiedLibrary(page, library => {
        library.books.B000000013.acquiredTime = latestVolumeAcquiredTime;
        library.bookshelves = [{ id: 'shelf1', name: '棚', books: ['B000000011', 'B000000012'] }];
    });
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

    await page.locator('#bookshelf-selector').selectOption('shelf1');

    const seriesCard = page.locator('.series-item', { hasText: '星座の本' });
    await expect(seriesCard.locator('.series-badge')).toHaveText('全2巻');
    await expect(seriesCard.locator('.book-acquired-date'))
        .toHaveText(`購入日: ${await formatDisplayedDate(page, latestVolumeAcquiredTime)}`);
});

test('シリーズのカードには、あとから買った巻があっても、最新刊の購入日を出す', async ({ page }) => {
    const latestVolumeAcquiredTime = Date.UTC(2023, 1, 20, 3);
    await serveModifiedLibrary(page, library => {
        library.books.B000000011.acquiredTime = Date.UTC(2025, 7, 1, 3);
        library.books.B000000012.acquiredTime = Date.UTC(2022, 0, 5, 3);
        library.books.B000000013.acquiredTime = latestVolumeAcquiredTime;
    });
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

    const seriesCard = page.locator('.series-item', { hasText: '星座の本' });

    await expect(seriesCard.locator('.book-acquired-date'))
        .toHaveText(`購入日: ${await formatDisplayedDate(page, latestVolumeAcquiredTime)}`);
});

test('本を別の本の上へドラッグすると、その直前へ動かし、並び順をカスタム順にして保存する', async ({ page }) => {
    await openUngroupedList(page);
    await page.locator('#sort-order').selectOption('title');
    await page.locator('#sort-direction').click();
    const [firstBookId, secondBookId, thirdBookId] = await readListedBookIds(page);

    await page.locator(`.book-item[data-book-id="${thirdBookId}"]`)
        .dragTo(page.locator(`.book-item[data-book-id="${firstBookId}"]`));

    await expect(page.locator('#sort-order')).toHaveValue('custom');
    await expect(page.locator('#sort-direction')).toHaveText('📝 カスタム順');
    await expect(page.locator('#sort-direction')).toBeDisabled();
    await expect(page.locator('#bookshelf .book-item').first()).toHaveAttribute('data-book-id', thirdBookId);
    expect((await readListedBookIds(page)).slice(0, 3)).toEqual([thirdBookId, firstBookId, secondBookId]);
    const savedOrder = (await readStoredUserData(page)).bookOrder.all;
    expect(savedOrder.slice(0, 3)).toEqual([thirdBookId, firstBookId, secondBookId]);
    await expect(page.locator('#bookshelf .book-item .drag-handle')).toHaveCount(FIXTURE_BOOK_COUNT);
});

test('ページ送りのボタンを押すと、そのページの本を出し、端のページでは「前へ」「次へ」を押せなくする', async ({ page }) => {
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
    await reloadWithConfig(page, { enableSeriesGrouping: false, booksPerPage: 5 }, FIXTURE_BOOK_COUNT);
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

/**
 * テスト用の蔵書に手を加えたものを、蔵書ファイルとして返すようにする。
 * @param {import('@playwright/test').Page} page
 * @param {function(Object): void} modify - 蔵書ファイルの中身を受け取り、書き換える処理
 */
async function serveModifiedLibrary(page, modify) {
    const library = JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8'));
    modify(library);
    await serveLibraryJson(page, library);
}

const SIX_BOOK_SHELF = {
    id: 'shelf1', name: '棚',
    books: ['B000000001', 'B000000002', 'B000000003', 'B000000004', 'B000000005', 'B000000006']
};

/**
 * 5 冊ずつのページに分けた一覧を開き、2 ページ目へ移る。
 * @param {import('@playwright/test').Page} page
 */
async function openSecondPage(page) {
    await serveModifiedLibrary(page, library => {
        library.bookshelves = [SIX_BOOK_SHELF];
    });
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
    await reloadWithConfig(page, { enableSeriesGrouping: false, booksPerPage: 5 }, FIXTURE_BOOK_COUNT);
    await page.locator('#pagination .next-page').click();
    await expect(page.locator('#pagination .current-page')).toHaveText('2');
}

const OPERATIONS_RETURNING_TO_FIRST_PAGE = [
    { name: '検索する', operate: page => page.locator('#search-input').fill('の') },
    { name: '並び順を変える', operate: page => page.locator('#sort-order').selectOption('title') },
    { name: '本棚を切り替える', operate: page => page.locator('#bookshelf-selector').selectOption('shelf1') }
];

for (const { name, operate } of OPERATIONS_RETURNING_TO_FIRST_PAGE) {
    test(`2 ページ目で${name}と、1 ページ目に戻る`, async ({ page }) => {
        await openSecondPage(page);

        await operate(page);

        await expect(page.locator('#pagination .current-page')).toHaveText('1');
        await expect(page.locator('#bookshelf .book-item')).toHaveCount(5);
    });
}

test('2 ページ目で表示モードを切り替えても、2 ページ目のまま表示する', async ({ page }) => {
    await openSecondPage(page);

    await page.locator('#view-list').click();

    await expect(page.locator('#bookshelf')).toHaveClass(/view-list/);
    await expect(page.locator('#pagination .current-page')).toHaveText('2');
});

test('表示している本棚を消すと、全ての本の一覧に戻る', async ({ page }) => {
    await serveModifiedLibrary(page, library => {
        library.bookshelves = [SIX_BOOK_SHELF];
    });
    await openUngroupedList(page);
    await page.locator('#bookshelf-selector').selectOption('shelf1');
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(SIX_BOOK_SHELF.books.length);

    await page.locator('#manage-bookshelves').click();
    await page.locator('.delete-bookshelf[data-id="shelf1"]').click();

    await expect(page.locator('#bookshelf-selector')).toHaveValue('all');
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(FIXTURE_BOOK_COUNT);
});

test('シリーズの表紙に出す巻を選ぶと、その巻の表紙に変わり、開き直しても残る', async ({ page }) => {
    await serveModifiedLibrary(page, library => {
        library.books.B000000011.productImage = 'https://covers.example/volume-1.jpg';
        library.books.B000000013.productImage = 'https://covers.example/volume-3.jpg';
    });
    await page.route('https://covers.example/**', route => route.abort());
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
    const cover = page.locator('.series-item', { hasText: '星座の本' }).locator('img.book-cover');
    await expect(page.locator('#series-cover-volume')).toHaveValue('first');
    await expect(cover).toHaveAttribute('data-src', 'https://covers.example/volume-1.jpg');

    await page.locator('#series-cover-volume').selectOption('latest');

    await expect(cover).toHaveAttribute('data-src', 'https://covers.example/volume-3.jpg');
    await expect.poll(async () => (await readStoredUserData(page)).settings.seriesCoverVolume).toBe('latest');
    await page.reload();
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
    await expect(page.locator('#series-cover-volume')).toHaveValue('latest');
    await expect(cover).toHaveAttribute('data-src', 'https://covers.example/volume-3.jpg');
});

test('設定ファイルに並び順がなければ、購入日の新しい順に並べる', async ({ page }) => {
    await serveModifiedLibrary(page, library => {
        library.books.B000000007.acquiredTime = 1800000000000;
        library.books.B000000001.acquiredTime = 1600000000000;
    });
    await page.route('**/data/config.json', route => route.fulfill({ json: { enableSeriesGrouping: false } }));

    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

    await expect(page.locator('#sort-order')).toHaveValue('acquiredTime');
    await expect(page.locator('#sort-direction')).toHaveText('↓ 新しい順');
    const listedBookIds = await readListedBookIds(page);
    expect(listedBookIds[0]).toBe('B000000007');
    expect(listedBookIds.at(-1)).toBe('B000000001');
});

test('保存されている表示の設定を、起動したときに一覧と操作部品に反映する', async ({ page }) => {
    await page.route('**/data/config.json', route => route.fulfill({
        json: {
            defaultView: 'list', coverSize: 'large', booksPerPage: 25,
            enableSeriesGrouping: false, sortOrder: 'title', sortDirection: 'asc'
        }
    }));

    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

    await expect(page.locator('#bookshelf')).toHaveClass(/view-list/);
    await expect(page.locator('#bookshelf')).toHaveClass(/size-large/);
    await expect(page.locator('#view-list')).toHaveClass(/active/);
    await expect(page.locator('#view-covers')).not.toHaveClass(/active/);
    await expect(page.locator('#bookshelf .book-item:not(.series-item)')).toHaveCount(FIXTURE_BOOK_COUNT);
    await expect(page.locator('#cover-size')).toHaveValue('large');
    await expect(page.locator('#books-per-page')).toHaveValue('25');
    await expect(page.locator('#series-grouping')).not.toBeChecked();
    await expect(page.locator('#sort-order')).toHaveValue('title');
    await expect(page.locator('#sort-direction')).toHaveText('↑ 昇順（A→Z）');
});

test('表紙表示では切られる長さのメモを、リスト表示では最後まで出す', async ({ page }) => {
    const memo = 'あ'.repeat(350);
    await serveModifiedLibrary(page, library => {
        library.books.B000000006.memo = memo;
    });
    await openUngroupedList(page);
    const memoElement = page.locator('.book-item[data-book-id="B000000006"] .book-memo');
    await expect(memoElement).toContainText('...');

    await page.locator('#view-list').click();

    await expect(memoElement).toHaveText(`📝 ${memo}`);
});

test('本棚を表示して本をドラッグすると、その本棚の並び順だけを書き換える', async ({ page }) => {
    await serveModifiedLibrary(page, library => {
        library.bookshelves = [{ id: 'shelf1', name: '棚', books: ['B000000006', 'B000000007', 'B000000008'] }];
        library.bookOrder = { all: ['B000000013'] };
    });
    await openUngroupedList(page);
    await page.locator('#bookshelf-selector').selectOption('shelf1');
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(3);

    await page.locator('.book-item[data-book-id="B000000008"]')
        .dragTo(page.locator('.book-item[data-book-id="B000000006"]'));

    await expect(page.locator('#bookshelf .book-item').first()).toHaveAttribute('data-book-id', 'B000000008');
    expect(await readListedBookIds(page)).toEqual(['B000000008', 'B000000006', 'B000000007']);
    const { bookOrder } = await readStoredUserData(page);
    expect(bookOrder).toEqual({ all: ['B000000013'], shelf1: ['B000000008', 'B000000006', 'B000000007'] });
});

test('表紙の画像を、カードを一覧に出した後で読み込む', async ({ page }) => {
    const transparentPixelPng = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'
    );
    const imageUrl = 'https://images-na.ssl-images-amazon.com/images/I/cover.jpg';
    await page.route(imageUrl, route => route.fulfill({ contentType: 'image/png', body: transparentPixelPng }));
    await serveModifiedLibrary(page, library => {
        library.books.B000000006.productImage = imageUrl;
    });

    await openUngroupedList(page);

    const cover = page.locator('.book-item[data-book-id="B000000006"] img.book-cover');
    await expect(cover).toHaveAttribute('src', imageUrl);
    await expect(cover).not.toHaveClass(/lazy/);
});
