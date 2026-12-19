// @ts-check
// 本の詳細画面（表示、編集、メモ、星評価、ハイライト）を、画面から操作して確かめる E2E テスト
const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const {
    FIXTURE_BOOK_COUNT, FIXTURE_LIBRARY_PATH, serveFixtureData, serveLibraryJson, waitForBookshelf
} = require('./fixture-data');

const BOOK_ID = 'B000000006';
const OTHER_BOOK_ID = 'B000000007';
const USER_DATA_KEY = 'bookLog_userData';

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
 * テスト用の蔵書を開く。modify を渡すと、蔵書ファイルの中身を書き換えてから開く。
 * @param {import('@playwright/test').Page} page
 * @param {function(Object): void} [modify] - 蔵書ファイルの中身を受け取り、書き換える処理
 */
async function openLibrary(page, modify) {
    if (modify) {
        const library = JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8'));
        modify(library);
        await serveLibraryJson(page, library);
    }
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
}

/**
 * 一覧のカードから、本の詳細画面を開く。
 * @param {import('@playwright/test').Page} page
 * @param {string} bookId
 * @returns {Promise<import('@playwright/test').Locator>} 詳細画面
 */
async function openBookDetail(page, bookId) {
    await page.locator(`.book-item[data-book-id="${bookId}"] .detail-link`).first().click();
    const detail = page.locator('#book-modal .book-detail');
    await expect(detail).toBeVisible();
    return detail;
}

/**
 * 本の詳細画面を、編集モードで開く。
 * @param {import('@playwright/test').Page} page
 * @param {string} bookId
 * @returns {Promise<import('@playwright/test').Locator>} 詳細画面
 */
async function openBookDetailForEdit(page, bookId) {
    const detail = await openBookDetail(page, bookId);
    await detail.locator('.edit-mode-btn').click();
    await expect(page.locator('#book-modal .book-edit-section')).toBeVisible();
    return page.locator('#book-modal .book-detail');
}

/**
 * 蔵書にある本を返す。
 * @param {import('@playwright/test').Page} page
 * @param {string} bookId
 */
async function readBook(page, bookId) {
    return page.evaluate(id => window.bookshelf.books.find(book => book.bookId === id), bookId);
}

/**
 * 時刻を、詳細画面に出る日付の形にする。ブラウザのタイムゾーンで日付が変わるので、ブラウザの中で作る。
 * @param {import('@playwright/test').Page} page
 * @param {number} time - 1970 年からのミリ秒
 * @returns {Promise<string>}
 */
async function formatDisplayedDate(page, time) {
    return page.evaluate(value => new Date(value).toLocaleDateString('ja-JP'), time);
}

test('詳細を開くと、本の情報とリンクを出し、編集とメモの欄は出さない', async ({ page }) => {
    await openLibrary(page);

    const detail = await openBookDetail(page, BOOK_ID);

    await expect(detail.locator('.book-info-section h2')).toHaveText('単発の本');
    await expect(detail.locator('.book-info-section')).toContainText('著者: 著者A');
    const acquiredDate = await formatDisplayedDate(page, (await readBook(page, BOOK_ID)).acquiredTime);
    await expect(detail.locator('.book-info-section')).toContainText(`購入日: ${acquiredDate}`);
    await expect(detail.locator('.book-info-section')).toContainText(`商品コード: ${BOOK_ID}`);
    await expect(detail.locator('.book-actions a.store-link')).toHaveCount(1);
    await expect(detail.locator('.book-edit-section')).toBeHidden();
    await expect(detail.locator('.book-notes-section')).toBeHidden();
    await expect(detail.locator('.delete-btn')).toBeHidden();
    await expect(detail.locator('.bookshelf-actions')).toBeHidden();
});

test('閉じるボタンを押すと、詳細を閉じて中身を消す', async ({ page }) => {
    await openLibrary(page);
    await openBookDetail(page, BOOK_ID);

    await page.locator('#modal-close').click();

    await expect(page.locator('#book-modal')).not.toHaveClass(/show/);
    await expect(page.locator('#modal-body')).toBeEmpty();
});

test('Kindle から取り込んだ本の詳細には、Kindle で読むリンクも出す', async ({ page }) => {
    await openLibrary(page, library => {
        library.books[BOOK_ID].source = 'kindle_import';
    });

    const detail = await openBookDetail(page, BOOK_ID);

    await expect(detail.locator('.book-actions a.reader-link')).toHaveAttribute('href', new RegExp(BOOK_ID));
    await expect(detail.locator('.book-actions a.store-link')).toHaveCount(2);
});

test('メモのある本の詳細は、編集しなくてもメモを出し、メモのリンクを押せる', async ({ page }) => {
    await openLibrary(page, library => {
        library.books[BOOK_ID].memo = '1 行目\n[公式](https://example.com/)';
    });

    const detail = await openBookDetail(page, BOOK_ID);

    await expect(detail.locator('.note-display')).toContainText('1 行目');
    await expect(detail.locator('.note-display a')).toHaveAttribute('href', 'https://example.com/');
    await expect(detail.locator('.note-textarea')).toBeHidden();
    await expect(detail.locator('.rating-section')).toBeHidden();
});

test('タイトル・著者・購入日を書き換えて保存すると、詳細と一覧に反映して、表示に戻る', async ({ page }) => {
    await openLibrary(page);
    const detail = await openBookDetailForEdit(page, BOOK_ID);

    await detail.locator('.edit-title').fill('  書き換えた本  ');
    await detail.locator('.edit-authors').fill('著者Z');
    await detail.locator('.edit-acquired-time').fill('2020-01-02');
    await detail.locator('.save-book-changes').click();

    await expect(page.locator('#book-modal .book-info-section h2')).toHaveText('書き換えた本');
    await expect(page.locator('#book-modal .book-edit-section')).toBeHidden();
    const acquiredDate = await formatDisplayedDate(page, new Date('2020-01-02').getTime());
    await expect(page.locator('#book-modal .book-info-section')).toContainText(`購入日: ${acquiredDate}`);
    await expect(page.locator(`.book-item[data-book-id="${BOOK_ID}"] .book-title`)).toHaveText('書き換えた本');
    const book = await readBook(page, BOOK_ID);
    expect({ title: book.title, authors: book.authors, acquiredTime: book.acquiredTime }).toEqual({
        title: '書き換えた本', authors: '著者Z', acquiredTime: new Date('2020-01-02').getTime()
    });
    expect(dialogMessages).toEqual(['✅ 本の情報を更新しました']);
});

test('著者を空にして保存すると、著者未設定にする', async ({ page }) => {
    await openLibrary(page);
    const detail = await openBookDetailForEdit(page, BOOK_ID);

    await detail.locator('.edit-authors').fill('');
    await detail.locator('.save-book-changes').click();

    await expect(page.locator('#book-modal .book-info-section')).toContainText('著者: 著者未設定');
});

const REJECTED_EDITS = [
    { name: 'タイトルが空', field: '.edit-title', value: '   ', message: '📖 タイトルは必須です' },
    { name: 'オリジナル商品コードが 10 桁の英数字でない', field: '.edit-original-asin', value: 'abc', message: '🔖 オリジナル商品コードは10桁の英数字で入力してください' },
    { name: '変更後商品コードが 10 桁の英数字でない', field: '.edit-updated-asin', value: 'abc', message: '🔗 変更後商品コードは10桁の英数字で入力してください' },
    { name: 'オリジナル商品コードが、ほかの本と同じ', field: '.edit-original-asin', value: OTHER_BOOK_ID, message: '🔖 この商品コードは既に使用されています' }
];

for (const { name, field, value, message } of REJECTED_EDITS) {
    test(`${name}ときは、理由を知らせて、保存せずに編集を続けさせる`, async ({ page }) => {
        await openLibrary(page);
        const before = await readBook(page, BOOK_ID);
        const detail = await openBookDetailForEdit(page, BOOK_ID);

        await detail.locator(field).fill(value);
        await detail.locator('.save-book-changes').click();

        await expect.poll(() => dialogMessages.length).toBe(1);
        expect(dialogMessages[0]).toContain(message);
        await expect(detail.locator('.book-edit-section')).toBeVisible();
        expect(await readBook(page, BOOK_ID)).toEqual(before);
    });
}

test('編集をキャンセルすると、書きかけを捨てて表示に戻る', async ({ page }) => {
    await openLibrary(page);
    const detail = await openBookDetailForEdit(page, BOOK_ID);
    await detail.locator('.edit-title').fill('書きかけ');

    await detail.locator('.cancel-edit-btn').click();

    await expect(page.locator('#book-modal .book-edit-section')).toBeHidden();
    await expect(page.locator('#book-modal .book-info-section h2')).toHaveText('単発の本');
    expect((await readBook(page, BOOK_ID)).title).toBe('単発の本');
});

test('メモを書いている間、リンクと改行を反映したプレビューを出し、空にすると消す', async ({ page }) => {
    await openLibrary(page);
    const detail = await openBookDetailForEdit(page, BOOK_ID);
    await expect(detail.locator('.note-preview')).toBeHidden();

    await detail.locator('.note-textarea').fill('1 行目\n[公式](https://example.com/)');

    await expect(detail.locator('.note-preview')).toBeVisible();
    await expect(detail.locator('.note-preview-content a')).toHaveAttribute('href', 'https://example.com/');
    await expect(detail.locator('.note-preview-content br')).toHaveCount(1);
    await detail.locator('.note-textarea').fill('');
    await expect(detail.locator('.note-preview')).toBeHidden();
});

test('星を押すと、押した数までの星に色を付け、開き直しても同じ数だけ付いている', async ({ page }) => {
    await openLibrary(page);
    const detail = await openBookDetailForEdit(page, BOOK_ID);

    await detail.locator('.star-rating .star[data-rating="3"]').click();

    await expect(detail.locator('.star-rating .star.active')).toHaveCount(3);
    await expect(detail.locator('.star-rating')).toHaveAttribute('data-current-rating', '3');
    await page.locator('#modal-close').click();
    const reopened = await openBookDetailForEdit(page, BOOK_ID);
    await expect(reopened.locator('.star-rating .star.active')).toHaveCount(3);
    await reopened.locator('.rating-reset').click();
    await expect(reopened.locator('.star-rating .star.active')).toHaveCount(0);
});

test('本を消すと、確認を取ってから消し、詳細を閉じて、消したことを知らせる', async ({ page }) => {
    await openLibrary(page);
    const detail = await openBookDetailForEdit(page, BOOK_ID);

    await detail.locator('.delete-btn').click();

    await waitForBookshelf(page, FIXTURE_BOOK_COUNT - 1);
    await expect(page.locator('#book-modal')).not.toHaveClass(/show/);
    await expect(page.locator(`.book-item[data-book-id="${BOOK_ID}"]`)).toHaveCount(0);
    expect(dialogMessages[0]).toContain('書籍「単発の本」を完全削除しますか？');
    expect(dialogMessages[1]).toBe('✅ 「単発の本」を削除しました');
});

/**
 * ハイライトのファイルを返すようにする。
 * @param {import('@playwright/test').Page} page
 * @param {number} highlightCount - ファイルに入れるハイライトの数
 */
async function serveHighlights(page, highlightCount) {
    const highlights = Array.from({ length: highlightCount }, (_, index) =>
        `${index + 1} つめのハイライトの本文です。 — location: [${(index + 1) * 100}]`);
    await page.route('**/data/highlights-index.json*', route => route.fulfill({ json: { [BOOK_ID]: 'book.md' } }));
    await page.route('**/data/HighlightsASCII/book.md', route => route.fulfill({
        contentType: 'text/markdown', body: `# 本\n\n## Highlights\n\n${highlights.join('\n\n---\n\n')}\n`
    }));
}

test('ハイライトが多い本は、はじめの 3 つだけを出し、「全て表示」で残りを出したり隠したりする', async ({ page }) => {
    await serveHighlights(page, 5);
    await openLibrary(page);

    const detail = await openBookDetail(page, BOOK_ID);

    const toggleButton = detail.locator('.toggle-highlights');
    await expect(detail.locator('.highlights-count')).toHaveText('5個のハイライト');
    await expect(detail.locator('.highlight-item:visible')).toHaveCount(3);
    await toggleButton.click();
    await expect(detail.locator('.highlight-item:visible')).toHaveCount(5);
    await expect(toggleButton).toHaveText('一部のみ表示');
    await toggleButton.click();
    await expect(detail.locator('.highlight-item:visible')).toHaveCount(3);
    await expect(toggleButton).toHaveText('全て表示');
});

test('ハイライトが 3 つ以下の本は、「全て表示」のボタンを出さない', async ({ page }) => {
    await serveHighlights(page, 2);
    await openLibrary(page);

    const detail = await openBookDetail(page, BOOK_ID);

    await expect(detail.locator('.highlight-item')).toHaveCount(2);
    await expect(detail.locator('.toggle-highlights')).toBeHidden();
});

test('ハイライトの一覧表にない本は、ハイライトのファイルを取りに行かない', async ({ page }) => {
    const requestedFiles = [];
    await page.route('**/data/HighlightsASCII/**', route => {
        requestedFiles.push(route.request().url());
        return route.fulfill({ status: 404 });
    });
    await openLibrary(page);

    const detail = await openBookDetail(page, BOOK_ID);

    await expect(detail.locator('.no-highlights')).toHaveText('この本のハイライトはありません');
    expect(requestedFiles).toEqual([]);
});

test('ハイライトの一覧表を読めないときは、ハイライトの欄に理由を出し、本の情報は見せる', async ({ page }) => {
    await page.route('**/data/highlights-index.json*', route => route.fulfill({ status: 500, body: '' }));
    await openLibrary(page);

    const detail = await openBookDetail(page, BOOK_ID);

    await expect(detail.locator('.highlights-error')).toContainText('ハイライトの読み込みに失敗しました');
    await expect(detail.locator('.highlights-error')).toContainText('data/highlights-index.json');
    await expect(detail.locator('.book-info-section h2')).toHaveText('単発の本');
});

test('一覧表にあるハイライトのファイルがないときは、ハイライトの欄にどのファイルかを出す', async ({ page }) => {
    await page.route('**/data/highlights-index.json*', route => route.fulfill({ json: { [BOOK_ID]: 'missing.md' } }));
    await openLibrary(page);

    const detail = await openBookDetail(page, BOOK_ID);

    await expect(detail.locator('.highlights-error')).toContainText('data/HighlightsASCII/missing.md');
});

test('星評価をリセットすると、星の色も付いていない色に戻す', async ({ page }) => {
    await openLibrary(page, library => {
        library.books[BOOK_ID].rating = 4;
    });
    const detail = await openBookDetailForEdit(page, BOOK_ID);
    await expect(detail.locator('.star-rating .star').first()).toHaveCSS('color', 'rgb(255, 165, 0)');

    await detail.locator('.rating-reset').click();

    await expect(detail.locator('.star-rating .star.active')).toHaveCount(0);
    await expect(detail.locator('.star-rating .star').first()).toHaveCSS('color', 'rgb(221, 221, 221)');
});

test('購入日に触らずに保存すると、購入日時を書き換えない', async ({ page }) => {
    await openLibrary(page);
    const { acquiredTime } = await readBook(page, BOOK_ID);
    const detail = await openBookDetailForEdit(page, BOOK_ID);

    await detail.locator('.edit-title').fill('書き換えた本');
    await detail.locator('.save-book-changes').click();

    await expect(page.locator('#book-modal .book-info-section h2')).toHaveText('書き換えた本');
    expect((await readBook(page, BOOK_ID)).acquiredTime).toBe(acquiredTime);
});

test('購入日を空にして保存すると、購入日時を書き換えない', async ({ page }) => {
    await openLibrary(page);
    const { acquiredTime } = await readBook(page, BOOK_ID);
    const detail = await openBookDetailForEdit(page, BOOK_ID);

    await detail.locator('.edit-acquired-time').fill('');
    await detail.locator('.save-book-changes').click();

    await expect(page.locator('#book-modal .book-edit-section')).toBeHidden();
    expect((await readBook(page, BOOK_ID)).acquiredTime).toBe(acquiredTime);
});

/**
 * これ以降の、ブラウザへの保存を失敗させる。
 * @param {import('@playwright/test').Page} page
 */
async function failStorageWrites(page) {
    await page.evaluate(() => {
        Storage.prototype.setItem = () => {
            throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        };
    });
}

test('本の情報を保存できなかったら、保存できなかったことを知らせて、編集を続けさせる', async ({ page }) => {
    await openLibrary(page);
    const detail = await openBookDetailForEdit(page, BOOK_ID);
    await failStorageWrites(page);

    await detail.locator('.edit-title').fill('保存できない本');
    await detail.locator('.save-book-changes').click();

    await expect.poll(() => dialogMessages.length).toBe(1);
    expect(dialogMessages[0]).toContain('保存できませんでした');
    await expect(detail.locator('.book-edit-section')).toBeVisible();
    expect((await readBook(page, BOOK_ID)).title).toBe('単発の本');
});

test('本を消せなかったら、保存できなかったことを知らせて、本を残す', async ({ page }) => {
    await openLibrary(page);
    const detail = await openBookDetailForEdit(page, BOOK_ID);
    await failStorageWrites(page);

    await detail.locator('.delete-btn').click();

    await expect.poll(() => dialogMessages.length).toBe(2);
    expect(dialogMessages[1]).toContain('保存できませんでした');
    await expect(page.locator(`.book-item[data-book-id="${BOOK_ID}"]`)).toHaveCount(1);
    expect(await readBook(page, BOOK_ID)).toBeDefined();
});

test('星評価を保存できなかったら、保存できなかったことを知らせて、星を付けない', async ({ page }) => {
    await openLibrary(page);
    const detail = await openBookDetailForEdit(page, BOOK_ID);
    await failStorageWrites(page);

    await detail.locator('.star-rating .star[data-rating="3"]').click();

    await expect.poll(() => dialogMessages.length).toBe(1);
    expect(dialogMessages[0]).toContain('保存できませんでした');
    await expect(detail.locator('.star-rating .star.active')).toHaveCount(0);
});

test('シリーズ詳細の中のカードから詳細を開くと、シリーズ詳細を閉じて、その巻の詳細を出す', async ({ page }) => {
    await openLibrary(page);
    await page.locator('.series-item', { hasText: '星座の本' }).locator('.series-cover-link').click();

    await page.locator('.series-modal-overlay .book-item[data-book-id="B000000012"] .detail-link').click();

    await expect(page.locator('.series-modal-overlay')).toHaveCount(0);
    await expect(page.locator('#book-modal .book-info-section h2')).toHaveText('星座の本 2');
});

const TWO_BOOKSHELVES = [
    { id: 'shelf1', name: '棚 1', books: [BOOK_ID] },
    { id: 'shelf2', name: '棚 2', books: [BOOK_ID] }
];

test('詳細から本を本棚から外すと、押した本棚からだけ外して、詳細を閉じる', async ({ page }) => {
    await openLibrary(page, library => {
        library.bookshelves = TWO_BOOKSHELVES;
    });
    const detail = await openBookDetailForEdit(page, BOOK_ID);

    await detail.locator('.remove-from-bookshelf[data-bookshelf-id="shelf2"]').click();

    await expect(page.locator('#book-modal')).not.toHaveClass(/show/);
    const bookshelves = await page.evaluate(() => window.bookshelf.userData.bookshelves.map(({ id, books }) => ({ id, books })));
    expect(bookshelves).toEqual([{ id: 'shelf1', books: [BOOK_ID] }, { id: 'shelf2', books: [] }]);
});

test('本棚を選ばずに「追加」を押すと、本棚を選ぶように知らせて、詳細を開いたままにする', async ({ page }) => {
    await openLibrary(page, library => {
        library.bookshelves = [{ id: 'shelf1', name: '棚 1', books: [] }];
    });
    const detail = await openBookDetailForEdit(page, BOOK_ID);

    await detail.locator('.add-to-bookshelf').click();

    await expect.poll(() => dialogMessages).toEqual(['📚 本棚を選択してください']);
    await expect(detail).toBeVisible();
    expect(await page.evaluate(() => window.bookshelf.userData.bookshelves[0].books)).toEqual([]);
});

test('詳細から本を本棚に足すと、足したことを知らせて、本棚の選択を空に戻す', async ({ page }) => {
    await openLibrary(page, library => {
        library.bookshelves = [{ id: 'shelf1', name: '棚 1', books: [] }];
    });
    const detail = await openBookDetailForEdit(page, BOOK_ID);

    await detail.locator('.bookshelf-select').selectOption('shelf1');
    await detail.locator('.add-to-bookshelf').click();

    await expect.poll(() => dialogMessages).toEqual(['✅ 「棚 1」に追加しました！']);
    await expect(detail.locator('.bookshelf-select')).toHaveValue('');
    expect(await page.evaluate(() => window.bookshelf.userData.bookshelves[0].books)).toEqual([BOOK_ID]);
});

test('表紙画像のある本の詳細は、表紙の画像を出す', async ({ page }) => {
    const imageUrl = 'https://images-na.ssl-images-amazon.com/images/I/cover.jpg';
    await openLibrary(page, library => {
        library.books[BOOK_ID].productImage = imageUrl;
    });

    const detail = await openBookDetail(page, BOOK_ID);

    await expect(detail.locator('img.book-detail-cover')).toHaveAttribute('src', imageUrl);
    await expect(detail.locator('img.book-detail-cover')).toHaveAttribute('alt', '単発の本');
    await expect(detail.locator('.book-detail-cover-placeholder')).toHaveCount(0);
});
