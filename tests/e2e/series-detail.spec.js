// @ts-check
// シリーズ詳細（巻の一覧、表示の切り替え、閉じ方、本棚への追加と削除、編集画面への移動）を、画面から操作して確かめる E2E テスト
const fs = require('node:fs');
const { test, expect } = require('./app-test');
const {
    FIXTURE_BOOK_COUNT, FIXTURE_LIBRARY_PATH, serveFixtureData, serveLibraryJson, waitForBookshelf,
    readAppData
} = require('./fixture-data');

const SERIES_NAME = '星座の本';
const SERIES_BOOK_IDS = ['B000000011', 'B000000012', 'B000000013'];
const SHELF = { id: 'shelf1', name: '棚 1', books: [] };

/** @type {string[]} テストの中で出た、通知と確認の文面 */
let dialogMessages;

test.beforeEach(async ({ page }) => {
    dialogMessages = [];
    page.on('dialog', async dialog => {
        dialogMessages.push(dialog.message());
        await dialog.accept();
    });
    await serveFixtureData(page);
    await page.route('https://images-na.ssl-images-amazon.com/**', route => route.abort());
});

/**
 * テスト用の蔵書を開き、シリーズ詳細を開く。modify を渡すと、蔵書ファイルの中身を書き換えてから開く。
 * @param {import('@playwright/test').Page} page
 * @param {function(Object): void} [modify] - 蔵書ファイルの中身を受け取り、書き換える処理
 * @returns {Promise<import('@playwright/test').Locator>} シリーズ詳細
 */
async function openSeriesDetail(page, modify) {
    if (modify) {
        const library = JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8'));
        modify(library);
        await serveLibraryJson(page, library);
    }
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
    await page.locator('#bookshelf .series-item', { hasText: SERIES_NAME }).locator('.series-cover-link').click();
    const overlay = page.locator('.series-modal-overlay');
    await expect(overlay).toHaveClass(/active/);
    return overlay;
}

/**
 * 本棚に入っている本の ID を返す。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<string[]>}
 */
async function readShelfBookIds(page) {
    return (await readAppData(page)).bookshelves[0].books;
}

test('シリーズ詳細は、シリーズ名と著者を出し、全巻を巻の順に並べる', async ({ page }) => {
    const overlay = await openSeriesDetail(page);

    await expect(overlay.locator('.series-modal-title')).toHaveText(SERIES_NAME);
    await expect(overlay.locator('.series-modal-author')).toHaveText('著者C');
    const listedBookIds = await overlay.locator('.series-volumes-list .book-item')
        .evaluateAll(cards => cards.map(card => card.dataset.bookId));
    expect(listedBookIds).toEqual(SERIES_BOOK_IDS);
    await expect(overlay.locator('#add-series-to-bookshelf')).toHaveText('全3巻を追加');
});

test('シリーズ詳細の巻は、一覧と同じ表示モードと表紙の大きさで出し、ドラッグのつまみは付けない', async ({ page }) => {
    const overlay = await openSeriesDetail(page);

    const volumesList = overlay.locator('.series-volumes-list');
    await expect(volumesList).toHaveClass(/view-covers/);
    await expect(volumesList).toHaveClass(/size-medium/);
    await expect(overlay.locator('.series-view-toggle [data-view="covers"]')).toHaveClass(/active/);
    await expect(volumesList.locator('.drag-handle')).toHaveCount(0);
    await expect(volumesList.locator('.book-item').first()).not.toHaveAttribute('draggable', 'true');
});

test('シリーズ詳細の表示モードを切り替えても、一覧の表示モードは変えない', async ({ page }) => {
    const overlay = await openSeriesDetail(page);

    await overlay.locator('.series-view-toggle [data-view="list"]').click();

    await expect(overlay.locator('.series-volumes-list')).toHaveClass(/view-list/);
    await expect(overlay.locator('.series-view-toggle [data-view="list"]')).toHaveClass(/active/);
    await expect(overlay.locator('.series-view-toggle [data-view="covers"]')).not.toHaveClass(/active/);
    await expect(overlay.locator('.series-volumes-list .book-item')).toHaveCount(SERIES_BOOK_IDS.length);
    await expect(page.locator('#bookshelf')).toHaveClass(/view-covers/);
});

test('一覧がリスト表示のときは、シリーズ詳細もリスト表示で開く', async ({ page }) => {
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
    await page.locator('#view-list').click();

    await page.locator('#bookshelf .series-item', { hasText: SERIES_NAME }).locator('.series-cover-link').click();

    await expect(page.locator('.series-modal-overlay .series-volumes-list')).toHaveClass(/view-list/);
});

const WAYS_TO_CLOSE = [
    { name: '閉じるボタン', close: page => page.locator('.series-modal-overlay .series-modal-close').click() },
    { name: '画面の外側', close: page => page.locator('.series-modal-overlay').click({ position: { x: 5, y: 5 } }) },
    { name: 'ESC キー', close: page => page.keyboard.press('Escape') }
];

for (const { name, close } of WAYS_TO_CLOSE) {
    test(`${name}でシリーズ詳細を閉じる`, async ({ page }) => {
        await openSeriesDetail(page);

        await close(page);

        await expect(page.locator('.series-modal-overlay')).toHaveCount(0);
    });
}

test('シリーズ詳細を閉じてから開き直しても、シリーズ詳細は 1 つだけ出る', async ({ page }) => {
    await openSeriesDetail(page);
    await page.keyboard.press('Escape');

    await page.locator('#bookshelf .series-item', { hasText: SERIES_NAME }).locator('.series-cover-link').click();

    await expect(page.locator('.series-modal-overlay.active')).toHaveCount(1);
    await expect(page.locator('.series-modal-overlay')).toHaveCount(1);
});

test('「シリーズを編集」を押すと、シリーズ詳細を閉じて、そのシリーズの編集画面を開く', async ({ page }) => {
    const overlay = await openSeriesDetail(page);

    await overlay.locator('.series-edit-button').click();

    await expect(page.locator('.series-editor-overlay .series-editor-name')).toHaveValue(SERIES_NAME);
    await expect(page.locator('.series-modal-overlay')).toHaveCount(0);
});

test('シリーズ詳細から全巻を本棚に足すと、足した巻数を知らせて、本棚の選択を空に戻す', async ({ page }) => {
    const overlay = await openSeriesDetail(page, library => {
        library.bookshelves = [{ ...SHELF, books: [SERIES_BOOK_IDS[0]] }];
    });

    await overlay.locator('#series-bookshelf-select').selectOption(SHELF.id);
    await overlay.locator('#add-series-to-bookshelf').click();

    await expect.poll(() => dialogMessages).toEqual(['✅ 「棚 1」に2巻を追加しました！\n（1巻は既に追加済み）']);
    expect(await readShelfBookIds(page)).toEqual(SERIES_BOOK_IDS);
    await expect(overlay.locator('#series-bookshelf-select')).toHaveValue('');
    await expect(overlay).toHaveClass(/active/);
});

for (const buttonId of ['add-series-to-bookshelf', 'remove-series-from-bookshelf']) {
    test(`本棚を選ばずに #${buttonId} を押すと、本棚を選ぶように知らせる`, async ({ page }) => {
        const overlay = await openSeriesDetail(page, library => {
            library.bookshelves = [{ ...SHELF, books: [SERIES_BOOK_IDS[0]] }];
        });

        await overlay.locator(`#${buttonId}`).click();

        await expect.poll(() => dialogMessages).toEqual(['📚 本棚を選択してください']);
        expect(await readShelfBookIds(page)).toEqual([SERIES_BOOK_IDS[0]]);
    });
}

test('シリーズ詳細から開いた巻にメモを書くと、一覧のシリーズを開き直したときに、その巻のカードに出る', async ({ page }) => {
    const overlay = await openSeriesDetail(page);
    await overlay.locator(`.book-item[data-book-id="${SERIES_BOOK_IDS[1]}"] .detail-link`).click();
    await page.locator('#book-modal .edit-mode-btn').click();

    await page.locator('#book-modal .note-textarea').fill('読み終えた');
    await page.locator('#book-modal .note-textarea').blur();
    await page.locator('#modal-close').click();
    await page.locator('#bookshelf .series-item', { hasText: SERIES_NAME }).locator('.series-cover-link').click();

    const volumeCard = page.locator(`.series-modal-overlay.active .book-item[data-book-id="${SERIES_BOOK_IDS[1]}"]`);
    await expect(volumeCard.locator('.book-memo')).toContainText('読み終えた');
});

test('表示している本棚からシリーズの全巻を外すと、確認を取ってから外し、裏の一覧からも消す', async ({ page }) => {
    await serveLibraryJson(page, {
        ...JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8')),
        bookshelves: [{ ...SHELF, books: [...SERIES_BOOK_IDS, 'B000000006'] }]
    });
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
    await page.locator('#bookshelf-selector').selectOption(SHELF.id);
    await page.locator('#bookshelf .series-item .series-cover-link').click();
    const overlay = page.locator('.series-modal-overlay');

    await overlay.locator('#series-bookshelf-select').selectOption(SHELF.id);
    await overlay.locator('#remove-series-from-bookshelf').click();

    await expect.poll(() => dialogMessages).toEqual([
        '「棚 1」から「星座の本」の全巻を削除しますか？', '✅ 「棚 1」から3巻を削除しました'
    ]);
    expect(await readShelfBookIds(page)).toEqual(['B000000006']);
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(1);
    await expect(page.locator('#bookshelf .series-item')).toHaveCount(0);
});

for (const view of ['covers', 'list']) {
    test(`シリーズ詳細を ${view} の表示にすると、巻の表紙の読み込みを始める`, async ({ page }) => {
        const coverUrl = 'https://images-na.ssl-images-amazon.com/images/I/cover.jpg';
        const overlay = await openSeriesDetail(page, library => {
            library.books[SERIES_BOOK_IDS[2]].productImage = coverUrl;
        });

        await overlay.locator(`.series-view-toggle [data-view="${view}"]`).click();

        const lastVolumeCover = overlay.locator(`.book-item[data-book-id="${SERIES_BOOK_IDS[2]}"] img`);
        // 表紙は画面に近づくまで読み込まない。巻が詳細の中のスクロールで隠れていても確かめられるよう、見える位置まで動かす
        await lastVolumeCover.scrollIntoViewIfNeeded();
        await expect(lastVolumeCover).toHaveAttribute('src', coverUrl);
    });
}

test('閉じている途中のシリーズ詳細で表示モードのボタンを押しても、例外を出さない', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await openSeriesDetail(page);

    await page.evaluate(() => {
        const overlay = document.querySelector('.series-modal-overlay');
        overlay.querySelector('.series-modal-close').click();
        overlay.querySelector('.series-view-toggle [data-view="list"]').click();
    });

    await expect(page.locator('.series-modal-overlay')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
});
