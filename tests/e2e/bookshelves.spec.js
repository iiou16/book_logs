// @ts-check
// 本棚の管理（作成、編集、削除）と、本棚の一覧（プレビュー、切り替え、表紙の表示）を、画面から操作して確かめる E2E テスト
const fs = require('node:fs');
const { test, expect } = require('./app-test');
const {
    FIXTURE_BOOK_COUNT, FIXTURE_LIBRARY_PATH, serveFixtureData, serveLibraryJson, waitForBookshelf,
    readAppData, countEventListeners, reloadWithConfig
} = require('./fixture-data');

const PUBLIC_SHELF = {
    id: 'shelf-public', name: '公開の棚', emoji: '🌟', description: '人に見せる棚', isPublic: true,
    books: ['B000000001', 'B000000002']
};
const PRIVATE_SHELF = { id: 'shelf-private', name: '自分の棚', books: ['B000000006'] };
const MAX_PREVIEW_BOOKS = 8;

/** @type {string[]} テストの中で出た、通知と確認の文面 */
let dialogMessages;
/** 確認に「OK」で答えるか。テストの中で false にすると「キャンセル」で答える */
let acceptsDialog;

test.beforeEach(async ({ page }) => {
    dialogMessages = [];
    acceptsDialog = true;
    page.on('dialog', async dialog => {
        dialogMessages.push(dialog.message());
        await (acceptsDialog ? dialog.accept() : dialog.dismiss());
    });
    await serveFixtureData(page);
    await page.route('https://images-na.ssl-images-amazon.com/**', route => route.abort());
});

/**
 * テスト用の蔵書に本棚などを足した状態で、アプリを開く。
 * @param {import('@playwright/test').Page} page
 * @param {Object} overrides - 蔵書ファイルの最上位の項目のうち、差し替えるもの
 */
async function openWith(page, overrides) {
    await serveLibraryJson(page, { ...JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8')), ...overrides });
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
}

/**
 * アプリが今持っている本棚を読む。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object[]>}
 */
async function readBookshelves(page) {
    return (await readAppData(page)).bookshelves;
}

test.describe('本棚の管理', () => {
    test('管理画面は、本棚を並べて、絵文字・名前・説明・冊数を出す', async ({ page }) => {
        await openWith(page, { bookshelves: [PUBLIC_SHELF, PRIVATE_SHELF] });

        await page.locator('#manage-bookshelves').click();

        await expect(page.locator('#bookshelf-modal')).toHaveClass(/show/);
        const items = page.locator('#bookshelves-list .bookshelf-item');
        await expect(items.locator('h4')).toHaveText([/🌟 公開の棚/, /📚 自分の棚/]);
        await expect(items.first().locator('.bookshelf-info p')).toHaveText('人に見せる棚');
        await expect(items.locator('.book-count')).toHaveText(['2冊', '1冊']);
    });

    test('公開する本棚にだけ、公開中の印と、共有ページを作るボタンを出す', async ({ page }) => {
        await openWith(page, { bookshelves: [PUBLIC_SHELF, PRIVATE_SHELF] });

        await page.locator('#manage-bookshelves').click();

        const items = page.locator('#bookshelves-list .bookshelf-item');
        await expect(items.first().locator('.public-badge')).toHaveCount(1);
        await expect(items.first().locator('.share-bookshelf')).toHaveCount(1);
        await expect(items.last().locator('.public-badge')).toHaveCount(0);
        await expect(items.last().locator('.share-bookshelf')).toHaveCount(0);
    });

    test('管理画面を閉じるボタンで閉じる', async ({ page }) => {
        await openWith(page, {});
        await page.locator('#manage-bookshelves').click();

        await page.locator('#bookshelf-modal-close').click();

        await expect(page.locator('#bookshelf-modal')).not.toHaveClass(/show/);
    });

    test('新しい本棚のフォームは、空の名前と既定の絵文字で開く', async ({ page }) => {
        await openWith(page, { bookshelves: [PUBLIC_SHELF] });
        await page.locator('#manage-bookshelves').click();
        await page.locator('.edit-bookshelf').click();
        await page.locator('#cancel-bookshelf-form').click();

        await page.locator('#add-bookshelf').click();

        await expect(page.locator('#bookshelf-form-title')).toHaveText('📚 新しい本棚');
        await expect(page.locator('#bookshelf-name')).toHaveValue('');
        await expect(page.locator('#bookshelf-emoji')).toHaveValue('📚');
        await expect(page.locator('#bookshelf-description')).toHaveValue('');
        await expect(page.locator('#bookshelf-is-public')).not.toBeChecked();
    });

    test('本棚を作ると、フォームを閉じて、管理画面と選択欄に出す', async ({ page }) => {
        await openWith(page, {});
        await page.locator('#manage-bookshelves').click();
        await page.locator('#add-bookshelf').click();

        await page.locator('#bookshelf-name').fill('  積読  ');
        await page.locator('#bookshelf-emoji').fill('🔖');
        await page.locator('#bookshelf-description').fill('これから読む');
        await page.locator('#save-bookshelf-form').click();

        await expect(page.locator('#bookshelf-form-modal')).not.toHaveClass(/show/);
        await expect(page.locator('#bookshelves-list .bookshelf-item h4')).toHaveText(/🔖 積読/);
        await expect(page.locator('#bookshelf-selector option')).toHaveText(['📚 全ての本', /どの本棚にも入っていない本/, '🔖 積読']);
        const [bookshelf] = await readBookshelves(page);
        expect(bookshelf).toMatchObject({ name: '積読', emoji: '🔖', description: 'これから読む', isPublic: false, books: [] });
        expect(bookshelf.id).toMatch(/^bookshelf_\d+$/);
    });

    test('名前の欄で Enter キーを押しても、本棚を保存する', async ({ page }) => {
        await openWith(page, {});
        await page.locator('#manage-bookshelves').click();
        await page.locator('#add-bookshelf').click();

        await page.locator('#bookshelf-name').fill('積読');
        await page.locator('#bookshelf-name').press('Enter');

        await expect(page.locator('#bookshelves-list .bookshelf-item')).toHaveCount(1);
    });

    test('名前が空のまま保存すると、名前を入れるように知らせて、保存しない', async ({ page }) => {
        await openWith(page, {});
        await page.locator('#manage-bookshelves').click();
        await page.locator('#add-bookshelf').click();

        await page.locator('#bookshelf-name').fill('   ');
        await page.locator('#save-bookshelf-form').click();

        await expect.poll(() => dialogMessages).toEqual(['本棚の名前を入力してください']);
        await expect(page.locator('#bookshelf-form-modal')).toHaveClass(/show/);
        expect(await readBookshelves(page)).toEqual([]);
    });

    test('絵文字を空にして保存すると、既定の絵文字にする', async ({ page }) => {
        await openWith(page, {});
        await page.locator('#manage-bookshelves').click();
        await page.locator('#add-bookshelf').click();

        await page.locator('#bookshelf-name').fill('積読');
        await page.locator('#bookshelf-emoji').fill('');
        await page.locator('#save-bookshelf-form').click();

        await expect.poll(async () => (await readBookshelves(page)).map(bookshelf => bookshelf.emoji)).toEqual(['📚']);
    });

    test('編集のフォームは、その本棚の今の値で開く', async ({ page }) => {
        await openWith(page, { bookshelves: [PUBLIC_SHELF] });
        await page.locator('#manage-bookshelves').click();

        await page.locator('.edit-bookshelf').click();

        await expect(page.locator('#bookshelf-form-title')).toHaveText('📚 本棚を編集');
        await expect(page.locator('#bookshelf-name')).toHaveValue('公開の棚');
        await expect(page.locator('#bookshelf-emoji')).toHaveValue('🌟');
        await expect(page.locator('#bookshelf-description')).toHaveValue('人に見せる棚');
        await expect(page.locator('#bookshelf-is-public')).toBeChecked();
    });

    test('本棚を編集して保存すると、入っている本はそのままで、名前と公開の設定が変わる', async ({ page }) => {
        await openWith(page, { bookshelves: [PUBLIC_SHELF] });
        await page.locator('#manage-bookshelves').click();
        await page.locator('.edit-bookshelf').click();

        await page.locator('#bookshelf-name').fill('しまう棚');
        await page.locator('#bookshelf-is-public').uncheck();
        await page.locator('#save-bookshelf-form').click();

        await expect(page.locator('#bookshelves-list .bookshelf-item h4')).toHaveText(/🌟 しまう棚/);
        await expect(page.locator('#bookshelves-list .share-bookshelf')).toHaveCount(0);
        expect((await readBookshelves(page))[0]).toMatchObject({
            id: PUBLIC_SHELF.id, name: 'しまう棚', isPublic: false, books: PUBLIC_SHELF.books
        });
    });

    for (const buttonId of ['cancel-bookshelf-form', 'bookshelf-form-modal-close']) {
        test(`フォームを #${buttonId} で閉じると、保存しない`, async ({ page }) => {
            await openWith(page, { bookshelves: [PUBLIC_SHELF] });
            await page.locator('#manage-bookshelves').click();
            await page.locator('.edit-bookshelf').click();
            await page.locator('#bookshelf-name').fill('変えた名前');

            await page.locator(`#${buttonId}`).click();

            await expect(page.locator('#bookshelf-form-modal')).not.toHaveClass(/show/);
            expect((await readBookshelves(page))[0].name).toBe('公開の棚');
        });
    }

    test('本棚の削除の確認を断ると、消さない', async ({ page }) => {
        await openWith(page, { bookshelves: [PUBLIC_SHELF] });
        await page.locator('#manage-bookshelves').click();
        acceptsDialog = false;

        await page.locator('.delete-bookshelf').click();

        await expect.poll(() => dialogMessages).toEqual(['📚 本棚「公開の棚」を削除しますか？\n\n⚠️ この操作は取り消せません。']);
        await expect(page.locator('#bookshelves-list .bookshelf-item')).toHaveCount(1);
    });

    test('本棚に本が足された後に管理画面を開き直すと、冊数が変わっている', async ({ page }) => {
        await openWith(page, { bookshelves: [PRIVATE_SHELF] });
        await page.locator('#manage-bookshelves').click();
        await page.locator('#bookshelf-modal-close').click();
        await page.locator('.book-item[data-book-id="B000000007"] .detail-link').first().click();
        await page.locator('#book-modal .edit-mode-btn').click();
        await page.locator('#bookshelf-select-B000000007').selectOption(PRIVATE_SHELF.id);
        await page.locator('#book-modal .add-to-bookshelf').click();
        await page.locator('#modal-close').click();

        await page.locator('#manage-bookshelves').click();

        await expect(page.locator('#bookshelves-list .book-count')).toHaveText('2冊');
    });
});

test.describe('本棚の一覧', () => {
    test('本棚が 1 つもないときは、本棚の一覧を出さない', async ({ page }) => {
        await openWith(page, {});

        await expect(page.locator('#bookshelves-overview')).toBeHidden();
    });

    test('本棚の一覧は、絵文字・名前・説明・冊数を出す', async ({ page }) => {
        await openWith(page, { bookshelves: [PUBLIC_SHELF, PRIVATE_SHELF] });

        const previews = page.locator('#bookshelves-grid .bookshelf-preview');
        await expect(previews.locator('h3')).toHaveText([/🌟 公開の棚/, /📚 自分の棚/]);
        await expect(previews.first()).toContainText('人に見せる棚');
        await expect(previews.locator('.book-count')).toHaveText(['2冊', '1冊']);
    });

    test('公開する本棚にだけ、公開中の印と、共有ページを開くボタンを出す', async ({ page }) => {
        await openWith(page, { bookshelves: [PUBLIC_SHELF, PRIVATE_SHELF] });

        const previews = page.locator('#bookshelves-grid .bookshelf-preview');
        await expect(previews.first().locator('.public-badge')).toHaveCount(1);
        await expect(previews.first().locator('.open-static-page')).toHaveCount(1);
        await expect(previews.last().locator('.public-badge')).toHaveCount(0);
        await expect(previews.last().locator('.open-static-page')).toHaveCount(0);
    });

    test('プレビューは、表紙のある本は画像で、ない本は印で出す', async ({ page }) => {
        const coverUrl = 'https://images-na.ssl-images-amazon.com/images/I/cover.jpg';
        const library = JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8'));
        library.books.B000000001.productImage = coverUrl;
        await openWith(page, { books: library.books, bookshelves: [PUBLIC_SHELF] });

        const previewBooks = page.locator('#bookshelves-grid .bookshelf-preview-book');
        await expect(previewBooks).toHaveCount(2);
        await expect(previewBooks.first().locator('img')).toHaveAttribute('src', coverUrl);
        await expect(previewBooks.last()).toHaveClass(/bookshelf-preview-placeholder/);
    });

    test('プレビューは、その本棚で並べた順の先頭から、決まった冊数までを出す', async ({ page }) => {
        const coverUrl = 'https://images-na.ssl-images-amazon.com/images/I/cover.jpg';
        const library = JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8'));
        const allBookIds = Object.keys(library.books);
        const firstInOrder = allBookIds[allBookIds.length - 1];
        library.books[firstInOrder].productImage = coverUrl;
        await openWith(page, {
            books: library.books,
            bookshelves: [{ ...PRIVATE_SHELF, books: allBookIds }],
            bookOrder: { [PRIVATE_SHELF.id]: [firstInOrder] }
        });

        const previewBooks = page.locator('#bookshelves-grid .bookshelf-preview-book');
        await expect(previewBooks).toHaveCount(MAX_PREVIEW_BOOKS);
        await expect(previewBooks.first().locator('img')).toHaveAttribute('src', coverUrl);
    });

    for (const [name, selector] of [['「表示」ボタン', '.select-bookshelf'], ['本棚のカード', '.book-count']]) {
        test(`${name}を押すと、その本棚の本だけを一覧に出し、選択欄も合わせる`, async ({ page }) => {
            await openWith(page, { bookshelves: [PUBLIC_SHELF, PRIVATE_SHELF] });

            await page.locator(`.bookshelf-preview[data-bookshelf-id="${PRIVATE_SHELF.id}"] ${selector}`).click();

            await expect(page.locator('#bookshelf-selector')).toHaveValue(PRIVATE_SHELF.id);
            await expect(page.locator('#bookshelf .book-item')).toHaveCount(1);
        });
    }

    test('表紙の表示を切り替えると、プレビューを文字だけにして、ボタンの文面を変える', async ({ page }) => {
        await openWith(page, { bookshelves: [PUBLIC_SHELF] });

        await page.locator('#toggle-bookshelf-display').click();

        await expect(page.locator('#bookshelves-grid .bookshelf-preview')).toHaveClass(/text-only/);
        await expect(page.locator('#toggle-bookshelf-display')).toHaveText('📝 テキストのみ');
    });

    test('表紙の表示をもう一度切り替えると、元に戻す', async ({ page }) => {
        await openWith(page, { bookshelves: [PUBLIC_SHELF] });
        await page.locator('#toggle-bookshelf-display').click();
        await expect(page.locator('#toggle-bookshelf-display')).toHaveText('📝 テキストのみ');

        await page.locator('#toggle-bookshelf-display').click();

        await expect(page.locator('#bookshelves-grid .bookshelf-preview')).not.toHaveClass(/text-only/);
        await expect(page.locator('#toggle-bookshelf-display')).toHaveText('🖼️ 画像表示切替');
    });
});

test.describe('本棚が変わったときの、ほかの画面への反映', () => {
    test('本棚を作ると、読み込み直さなくても、本棚の一覧に出る', async ({ page }) => {
        await openWith(page, {});
        await page.locator('#manage-bookshelves').click();
        await page.locator('#add-bookshelf').click();

        await page.locator('#bookshelf-name').fill('積読');
        await page.locator('#save-bookshelf-form').click();

        await expect(page.locator('#bookshelves-grid .bookshelf-preview h3')).toHaveText(/積読/);
    });

    test('表示している本棚の名前を変えても、選択欄はその本棚を選んだままにする', async ({ page }) => {
        await openWith(page, { bookshelves: [PUBLIC_SHELF, PRIVATE_SHELF] });
        await page.locator('#bookshelf-selector').selectOption(PRIVATE_SHELF.id);
        await page.locator('#manage-bookshelves').click();
        await page.locator(`.edit-bookshelf[data-id="${PRIVATE_SHELF.id}"]`).click();

        await page.locator('#bookshelf-name').fill('別の名前');
        await page.locator('#save-bookshelf-form').click();

        await expect(page.locator('#bookshelf-selector option:checked')).toHaveText('📚 別の名前');
        await expect(page.locator('#bookshelf .book-item')).toHaveCount(1);
    });

    test('本を本棚に足すと、読み込み直さなくても、本棚の一覧の冊数が変わる', async ({ page }) => {
        await openWith(page, { bookshelves: [PRIVATE_SHELF] });
        await page.locator('#bookshelf .book-item[data-book-id="B000000007"] .detail-link').click();
        await page.locator('#book-modal .edit-mode-btn').click();

        await page.locator('#bookshelf-select-B000000007').selectOption(PRIVATE_SHELF.id);
        await page.locator('#book-modal .add-to-bookshelf').click();

        await expect(page.locator('#bookshelves-grid .book-count')).toHaveText('2冊');
    });

    test('蔵書をクリアすると、本棚の一覧を隠し、選択欄から本棚を消す', async ({ page }) => {
        await openWith(page, { bookshelves: [PUBLIC_SHELF] });
        await page.locator('#bookshelf-selector').selectOption(PUBLIC_SHELF.id);

        await page.locator('#clear-library').click();

        await expect(page.locator('#bookshelves-overview')).toBeHidden();
        await expect(page.locator('#bookshelf-selector option')).toHaveText(['📚 全ての本', '📭 どの本棚にも入っていない本（0冊）']);
        await expect(page.locator('#bookshelf-selector')).toHaveValue('all');
    });

    test('表示している本棚がなくなる蔵書ファイルを適用すると、全ての本の一覧に戻し、共有ページのボタンを隠す', async ({ page }) => {
        await openWith(page, { bookshelves: [PUBLIC_SHELF] });
        const allBooksItemCount = await page.locator('#bookshelf .book-item').count();
        await page.locator('#bookshelf-selector').selectOption(PUBLIC_SHELF.id);
        await expect(page.locator('#view-static-page')).toBeVisible();
        await serveLibraryJson(page, JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8')));

        await page.locator('#sync-from-server').click();

        await expect(page.locator('#bookshelf-selector')).toHaveValue('all');
        await expect(page.locator('#bookshelf .book-item')).toHaveCount(allBooksItemCount);
        await expect(page.locator('#view-static-page')).toBeHidden();
    });

    test('表示している本棚が残る蔵書ファイルを適用すると、その本棚を選んだままにする', async ({ page }) => {
        await openWith(page, { bookshelves: [PUBLIC_SHELF, PRIVATE_SHELF] });
        await page.locator('#bookshelf-selector').selectOption(PRIVATE_SHELF.id);

        await page.locator('#sync-from-server').click();

        await expect.poll(() => dialogMessages.length).toBe(2);
        await expect(page.locator('#bookshelf-selector')).toHaveValue(PRIVATE_SHELF.id);
        await expect(page.locator('#bookshelf .book-item')).toHaveCount(1);
    });

    test('公開の本棚を表示したまま蔵書をクリアすると、共有ページのボタンを隠す', async ({ page }) => {
        await openWith(page, { bookshelves: [PUBLIC_SHELF] });
        await page.locator('#bookshelf-selector').selectOption(PUBLIC_SHELF.id);
        await expect(page.locator('#view-static-page')).toBeVisible();

        await page.locator('#clear-library').click();

        await expect(page.locator('#view-static-page')).toBeHidden();
    });

    test('表示していない本棚から本を外しても、一覧のページは変えない', async ({ page }) => {
        const library = JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8'));
        await openWith(page, { bookshelves: [{ ...PRIVATE_SHELF, books: Object.keys(library.books) }] });
        await reloadWithConfig(page, { booksPerPage: 5 }, FIXTURE_BOOK_COUNT);
        await page.locator('#pagination [data-page="2"]').first().click();
        await page.locator('#bookshelf .book-item:not(.series-item) .detail-link').first().click();
        await page.locator('#book-modal .edit-mode-btn').click();

        await page.locator('#book-modal .remove-from-bookshelf').click();

        await expect(page.locator('#book-modal')).not.toHaveClass(/show/);
        await expect(page.locator('#pagination .current-page')).toHaveText('2');
    });

    test('本棚の一覧を描き直した後でも、一覧のクリックの処理は 1 つだけ登録されている', async ({ page }) => {
        await openWith(page, { bookshelves: [PUBLIC_SHELF] });

        await page.locator('#toggle-bookshelf-display').click();
        await expect(page.locator('#toggle-bookshelf-display')).toHaveText('📝 テキストのみ');

        expect(await countEventListeners(page, '#bookshelves-grid', 'click')).toBe(1);
        expect(await countEventListeners(page, '#bookshelves-grid .select-bookshelf', 'click')).toBe(0);
    });

    test('本棚の一覧を描き直した後でも、本棚を押すと、その本棚の本に切り替える', async ({ page }) => {
        await openWith(page, { bookshelves: [PUBLIC_SHELF] });
        await page.locator('#toggle-bookshelf-display').click();
        await expect(page.locator('#toggle-bookshelf-display')).toHaveText('📝 テキストのみ');

        await page.locator('#bookshelves-grid .select-bookshelf').click();

        await expect(page.locator('#bookshelf-selector')).toHaveValue(PUBLIC_SHELF.id);
        // 公開の棚の 2 冊は「冒険譚」の 1 つにまとまる
        await expect(page.locator('#bookshelf .book-item .book-title')).toHaveText(['冒険譚']);
    });

    test('本棚の一覧の、共有ページを開くボタンを押しても、本棚は切り替えない', async ({ page }) => {
        await openWith(page, { bookshelves: [PUBLIC_SHELF] });
        const popupPromise = page.waitForEvent('popup');

        await page.locator('#bookshelves-grid .open-static-page').click();

        await popupPromise;
        await expect(page.locator('#bookshelf-selector')).toHaveValue('all');
    });

    test('表示している公開の本棚を非公開に変えると、共有ページのボタンを隠す', async ({ page }) => {
        await openWith(page, { bookshelves: [PUBLIC_SHELF] });
        await page.locator('#bookshelf-selector').selectOption(PUBLIC_SHELF.id);
        await expect(page.locator('#view-static-page')).toBeVisible();
        await page.locator('#manage-bookshelves').click();
        await page.locator('.edit-bookshelf').click();

        await page.locator('#bookshelf-is-public').uncheck();
        await page.locator('#save-bookshelf-form').click();

        await expect(page.locator('#view-static-page')).toBeHidden();
    });

    test('表紙を出さない設定で起動すると、切り替えのボタンの文面も、その設定に合っている', async ({ page }) => {
        await page.route('**/data/config.json', route => route.fulfill({ json: { showImagesInOverview: false } }));

        await openWith(page, { bookshelves: [PUBLIC_SHELF] });

        await expect(page.locator('#bookshelves-grid .bookshelf-preview')).toHaveClass(/text-only/);
        await expect(page.locator('#toggle-bookshelf-display')).toHaveText('📝 テキストのみ');
    });
});
