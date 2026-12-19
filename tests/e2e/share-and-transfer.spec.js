// @ts-check
// 共有ページを作る・開く操作と、エクスポート・サーバーデータの適用・蔵書のクリアを、画面から操作して確かめる E2E テスト
const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const { FIXTURE_BOOK_COUNT, serveFixtureData, waitForBookshelf } = require('./fixture-data');

const USER_DATA_KEY = 'bookLog_userData';
const PUBLIC_SHELF = {
    id: 'bookshelf_1700000000000',
    name: '公開棚',
    emoji: '🚀',
    description: '',
    isPublic: true,
    books: ['B000000001', 'B000000002', 'B000000003'],
    createdAt: '2026-01-15T12:00:00.000Z'
};
const PRIVATE_SHELF = { ...PUBLIC_SHELF, id: 'bookshelf_1700000000001', name: '非公開棚', isPublic: false };

// 共有ページの日付は、ブラウザのタイムゾーンで出すので、テストを動かす場所で結果が変わらないように固定する
test.use({ timezoneId: 'UTC' });

/** @type {string[]} テストの中で出た確認と通知の文面 */
let dialogMessages;
/** @type {boolean} 確認（confirm）に「OK」と答えるか */
let acceptsConfirm;

test.beforeEach(async ({ page }) => {
    dialogMessages = [];
    acceptsConfirm = true;
    page.on('dialog', async dialog => {
        dialogMessages.push(dialog.message());
        if (dialog.type() === 'confirm' && !acceptsConfirm) {
            await dialog.dismiss();
        } else {
            await dialog.accept();
        }
    });
    await serveFixtureData(page);
    await page.route('https://images-na.ssl-images-amazon.com/**', route => route.abort());
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
});

/**
 * ブラウザに保存されているユーザーデータの一部を書き換えてから、開き直す。
 * @param {import('@playwright/test').Page} page
 * @param {Object} changes - 書き換える項目と値
 */
async function reloadWithStoredUserData(page, changes) {
    await page.evaluate(([key, userDataChanges]) => {
        const userData = { ...JSON.parse(localStorage.getItem(key)), ...userDataChanges };
        localStorage.setItem(key, JSON.stringify(userData));
    }, [USER_DATA_KEY, changes]);
    await page.reload();
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
}

/**
 * 本棚管理の画面から、最初の本棚の共有ページを作り、書き出された HTML を返す。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<string>}
 */
async function generateSharedPage(page) {
    await page.locator('#manage-bookshelves').click();
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#bookshelves-list .share-bookshelf').first().click();
    return fs.readFileSync(await (await downloadPromise).path(), 'utf8');
}

/**
 * 書き出された共有ページを、別のタブで開く。
 * @param {import('@playwright/test').BrowserContext} context
 * @param {string} sharedPage - 共有ページの HTML
 * @returns {Promise<import('@playwright/test').Page>}
 */
async function openSharedPage(context, sharedPage) {
    const sharedTab = await context.newPage();
    await sharedTab.route('**/static/shared.html', route => route.fulfill({ contentType: 'text/html', body: sharedPage }));
    await sharedTab.route('https://images-na.ssl-images-amazon.com/**', route => route.abort());
    await sharedTab.goto('/static/shared.html');
    return sharedTab;
}

/**
 * これ以降に開こうとした別のタブを、開かずに URL だけ覚えておく。覚えた URL は readOpenedUrls で読む。
 * @param {import('@playwright/test').Page} page
 */
async function captureOpenedUrls(page) {
    await page.evaluate(() => {
        window.openedUrls = [];
        window.open = url => {
            window.openedUrls.push(String(url));
            return null;
        };
    });
}

/**
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<string[]>} captureOpenedUrls の後に、開こうとした URL
 */
async function readOpenedUrls(page) {
    return page.evaluate(() => window.openedUrls);
}

test.describe('共有ページを作る', () => {
    test('本を、本棚に足した順に並べる', async ({ page, context }) => {
        await reloadWithStoredUserData(page, { bookshelves: [PUBLIC_SHELF] });

        const sharedTab = await openSharedPage(context, await generateSharedPage(page));

        await expect(sharedTab.locator('.static-book-title')).toHaveText(['冒険譚 1', '冒険譚 2', '冒険譚 完結編']);
    });

    test('本棚に手で並べた順があれば、その順に並べ、並べていない本を後ろに置く', async ({ page, context }) => {
        await reloadWithStoredUserData(page, {
            bookshelves: [PUBLIC_SHELF], bookOrder: { [PUBLIC_SHELF.id]: ['B000000003', 'B000000001'] }
        });

        const sharedTab = await openSharedPage(context, await generateSharedPage(page));

        await expect(sharedTab.locator('.static-book-title')).toHaveText(['冒険譚 完結編', '冒険譚 1', '冒険譚 2']);
    });

    test('本の星評価とメモを載せる', async ({ page, context }) => {
        await reloadWithStoredUserData(page, {
            bookshelves: [PUBLIC_SHELF], notes: { B000000001: { memo: '共有するメモ', rating: 3 } }
        });

        const sharedTab = await openSharedPage(context, await generateSharedPage(page));

        const firstBook = sharedTab.locator('.static-book-item').first();
        await expect(firstBook.locator('.static-book-rating')).toHaveText('⭐⭐⭐');
        await expect(firstBook.locator('.static-book-memo')).toHaveText('共有するメモ');
    });

    test('星評価もメモもない本には、星とメモの欄を作らない', async ({ page, context }) => {
        await reloadWithStoredUserData(page, { bookshelves: [PUBLIC_SHELF] });

        const sharedTab = await openSharedPage(context, await generateSharedPage(page));

        await expect(sharedTab.locator('.static-book-rating, .static-book-memo')).toHaveCount(0);
    });

    test('本棚の絵文字・名前・冊数を載せ、説明のない本棚には、名前から作った説明を載せる', async ({ page, context }) => {
        await reloadWithStoredUserData(page, { bookshelves: [PUBLIC_SHELF] });

        const sharedTab = await openSharedPage(context, await generateSharedPage(page));

        await expect(sharedTab.locator('.bookshelf-title')).toHaveText('🚀 公開棚');
        await expect(sharedTab.locator('.bookshelf-stat').first()).toHaveText('📚 3冊');
        await expect(sharedTab.locator('.bookshelf-description')).toHaveText('公開棚の本棚です');
    });

    test('作った後の画面に、本棚・冊数・ファイル名を出す', async ({ page }) => {
        await reloadWithStoredUserData(page, { bookshelves: [PUBLIC_SHELF] });

        await generateSharedPage(page);

        const info = page.locator('#share-results .generation-info');
        await expect(info).toContainText('本棚: 🚀 公開棚');
        await expect(info).toContainText('書籍数: 3冊');
        await expect(info).toContainText(`ファイル名: ${PUBLIC_SHELF.id}.html`);
    });

    test('本棚を作った日を載せる', async ({ page, context }) => {
        await reloadWithStoredUserData(page, { bookshelves: [PUBLIC_SHELF] });

        const sharedTab = await openSharedPage(context, await generateSharedPage(page));

        await expect(sharedTab.locator('.bookshelf-stat').nth(1)).toHaveText('📅 2026年1月15日');
    });

    test('テンプレートを読めなかったら、共有ページを書き出さずに理由を出し、再試行して作り直せる', async ({ page }) => {
        await reloadWithStoredUserData(page, { bookshelves: [PUBLIC_SHELF] });
        let isTemplateAvailable = false;
        await page.route('**/templates/bookshelf-template.html', route =>
            (isTemplateAvailable ? route.fallback() : route.fulfill({ status: 500 })));
        let downloadCount = 0;
        page.on('download', () => {
            downloadCount += 1;
        });
        await page.locator('#manage-bookshelves').click();
        await page.locator('#bookshelves-list .share-bookshelf').click();
        await expect(page.locator('#share-results .error-message'))
            .toContainText('templates/bookshelf-template.html を取得できませんでした（HTTP 500）');
        expect(downloadCount).toBe(0);
        isTemplateAvailable = true;

        await page.locator('#share-results .retry-static-share').click();
        await page.locator('#generate-static-page').click();

        await expect(page.locator('#share-results .success-message')).toBeVisible();
        expect(downloadCount).toBe(1);
    });

    test('共有ページの情報を保存できなかったら、保存できなかったことを知らせて、作り直せる画面に戻す', async ({ page }) => {
        await reloadWithStoredUserData(page, { bookshelves: [PUBLIC_SHELF] });
        await page.locator('#manage-bookshelves').click();
        await page.evaluate(() => {
            Storage.prototype.setItem = () => {
                throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
            };
        });

        let downloadCount = 0;
        page.on('download', () => {
            downloadCount += 1;
        });

        await page.locator('#bookshelves-list .share-bookshelf').click();

        await expect.poll(() => dialogMessages).toHaveLength(1);
        expect(dialogMessages[0]).toContain('保存できませんでした');
        await expect(page.locator('#generate-static-page')).toBeEnabled();
        await expect(page.locator('#share-results')).toBeHidden();
        expect(downloadCount).toBe(0);
    });

    test('作っている間に画面を閉じると、共有ページを書き出さず、本棚にも保存しない', async ({ page }) => {
        await reloadWithStoredUserData(page, { bookshelves: [PUBLIC_SHELF] });
        /** @type {function(): void} */
        let releaseTemplate;
        const templateReleased = new Promise(resolve => {
            releaseTemplate = resolve;
        });
        await page.route('**/templates/bookshelf-template.html', async route => {
            await templateReleased;
            await route.fallback();
        });
        let downloadCount = 0;
        page.on('download', () => {
            downloadCount += 1;
        });
        await page.locator('#manage-bookshelves').click();
        await page.locator('#bookshelves-list .share-bookshelf').click();
        await expect(page.locator('#generate-static-page')).toBeDisabled();
        await page.locator('#static-share-modal-close').click();

        releaseTemplate();

        await expect(page.locator('#generate-static-page')).toBeEnabled();
        expect(downloadCount).toBe(0);
        const [storedBookshelf] = await page.evaluate(key => JSON.parse(localStorage.getItem(key)).bookshelves, USER_DATA_KEY);
        expect(storedBookshelf.staticPageInfo).toBeUndefined();
    });

    test('共有ページを、本棚の ID を名前にしたファイルとして書き出し、ファイル名・URL・作った日時を本棚に保存する', async ({ page }) => {
        await reloadWithStoredUserData(page, { bookshelves: [PUBLIC_SHELF] });
        await page.locator('#manage-bookshelves').click();
        const downloadPromise = page.waitForEvent('download');

        await page.locator('#bookshelves-list .share-bookshelf').click();

        expect((await downloadPromise).suggestedFilename()).toBe(`${PUBLIC_SHELF.id}.html`);
        await expect(page.locator('#share-results .success-message')).toBeVisible();
        const { staticPageInfo } = await page.evaluate(
            key => JSON.parse(localStorage.getItem(key)).bookshelves[0], USER_DATA_KEY);
        expect(staticPageInfo.filename).toBe(`${PUBLIC_SHELF.id}.html`);
        expect(new URL(staticPageInfo.url).pathname).toBe(`/static/${PUBLIC_SHELF.id}.html`);
        expect(new Date(staticPageInfo.lastGenerated).toISOString()).toBe(staticPageInfo.lastGenerated);
    });

    test('作り直している間は、前に作ったときの結果を出さず、作るボタンを「生成中...」にして押せなくする', async ({ page }) => {
        await reloadWithStoredUserData(page, { bookshelves: [PUBLIC_SHELF] });
        await generateSharedPage(page);
        await page.locator('#static-share-modal-close').click();
        /** @type {function(): void} */
        let releaseTemplate;
        const templateReleased = new Promise(resolve => {
            releaseTemplate = resolve;
        });
        await page.route('**/templates/bookshelf-template.html', async route => {
            await templateReleased;
            await route.fallback();
        });

        await page.locator('#bookshelves-list .share-bookshelf').click();

        await expect(page.locator('#generate-static-page')).toBeDisabled();
        await expect(page.locator('#generate-static-page')).toHaveText('生成中...');
        await expect(page.locator('#share-results')).toBeHidden();
        releaseTemplate();
        await expect(page.locator('#share-results .success-message')).toBeVisible();
        await expect(page.locator('#generate-static-page')).toHaveText('📄 静的ページを生成');
    });

    test('作った後の画面を × で閉じられる', async ({ page }) => {
        await reloadWithStoredUserData(page, { bookshelves: [PUBLIC_SHELF] });
        await generateSharedPage(page);

        await page.locator('#static-share-modal-close').click();

        await expect(page.locator('#static-share-modal')).not.toHaveClass(/show/);
    });
});

test.describe('共有ページを開く', () => {
    test.beforeEach(async ({ page }) => {
        await reloadWithStoredUserData(page, { bookshelves: [PUBLIC_SHELF, PRIVATE_SHELF] });
        await captureOpenedUrls(page);
    });

    test('公開する本棚を表示して「静的ページ」を押すと、その本棚の共有ページを別のタブで開く', async ({ page }) => {
        await page.locator('#bookshelf-selector').selectOption(PUBLIC_SHELF.id);

        await page.locator('#view-static-page').click();

        const [openedUrl] = await readOpenedUrls(page);
        expect(new URL(openedUrl).pathname).toBe(`/static/${PUBLIC_SHELF.id}.html`);
    });

    test('本棚の一覧の「静的ページ」を押すと、その本棚の共有ページを別のタブで開く', async ({ page }) => {
        await page.locator(`.bookshelf-preview[data-bookshelf-id="${PUBLIC_SHELF.id}"] .open-static-page`).click();

        const [openedUrl] = await readOpenedUrls(page);
        expect(new URL(openedUrl).pathname).toBe(`/static/${PUBLIC_SHELF.id}.html`);
    });

    test('公開しない本棚を表示しているときは、「静的ページ」のボタンを出さない', async ({ page }) => {
        await page.locator('#bookshelf-selector').selectOption(PUBLIC_SHELF.id);
        await expect(page.locator('#view-static-page')).toBeVisible();

        await page.locator('#bookshelf-selector').selectOption(PRIVATE_SHELF.id);

        await expect(page.locator('#view-static-page')).toBeHidden();
    });

    test('公開しない本棚の一覧には、「静的ページ」のボタンを出さない', async ({ page }) => {
        const privatePreview = page.locator(`.bookshelf-preview[data-bookshelf-id="${PRIVATE_SHELF.id}"]`);

        await expect(privatePreview).toHaveCount(1);
        await expect(privatePreview.locator('.open-static-page')).toHaveCount(0);
    });
});

test.describe('エクスポート', () => {
    test('「データエクスポート」を押すと、library.json を書き出して、書き出したことを知らせる', async ({ page }) => {
        const downloadPromise = page.waitForEvent('download');

        await page.locator('#export-unified').click();

        expect((await downloadPromise).suggestedFilename()).toBe('library.json');
        await expect.poll(() => dialogMessages).toEqual(['📦 library.json をエクスポートしました！']);
    });

    test('「設定エクスポート」を押すと、表示の設定だけを config.json として書き出す', async ({ page }) => {
        // 表示の設定は、起動のたびに data/config.json から読む
        await page.route('**/data/config.json', route => route.fulfill({ json: {
            affiliateId: 'someone-22', defaultView: 'list', coverSize: 'large', booksPerPage: 50,
            enableSeriesGrouping: false, showImagesInOverview: false, sortOrder: 'title', sortDirection: 'asc'
        } }));
        await page.reload();
        await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
        const downloadPromise = page.waitForEvent('download');

        await page.locator('#export-settings').click();

        const download = await downloadPromise;
        expect(download.suggestedFilename()).toBe('config.json');
        expect(JSON.parse(fs.readFileSync(await download.path(), 'utf8'))).toEqual({
            defaultView: 'list', coverSize: 'large', booksPerPage: 50,
            enableSeriesGrouping: false, showImagesInOverview: false, sortOrder: 'title', sortDirection: 'asc'
        });
    });

    test('「設定エクスポート」を押すと、書き出したことと、置き場所を知らせる', async ({ page }) => {
        const downloadPromise = page.waitForEvent('download');

        await page.locator('#export-settings').click();
        await downloadPromise;

        await expect.poll(() => dialogMessages).toHaveLength(1);
        expect(dialogMessages[0]).toContain('⚙️ config.json をエクスポートしました！');
        expect(dialogMessages[0]).toContain('data/config.json');
    });
});

test.describe('サーバーデータの適用と、蔵書のクリア', () => {
    test('「サーバーデータを適用」の確認で取り消すと、蔵書を変えない', async ({ page }) => {
        let libraryRequestCount = 0;
        await page.route('**/data/library.json', route => {
            libraryRequestCount += 1;
            return route.fulfill({ json: { books: {} } });
        });
        acceptsConfirm = false;

        await page.locator('#sync-from-server').click();

        await expect.poll(() => dialogMessages).toHaveLength(1);
        expect(dialogMessages[0]).toContain('サーバーデータを適用しますか？');
        // 適用は、最初に library.json を取りに行く。取りに行っていなければ、適用を始めていない
        await page.locator('#export-settings').click();
        await expect.poll(() => dialogMessages).toHaveLength(2);
        expect(libraryRequestCount).toBe(0);
        expect(await page.evaluate(() => window.bookshelf.session.books.length)).toBe(FIXTURE_BOOK_COUNT);
    });

    test('「サーバーデータを適用」が終わると、読み込んだ冊数を知らせる', async ({ page }) => {
        await page.locator('#sync-from-server').click();

        await expect.poll(() => dialogMessages).toHaveLength(2);
        expect(dialogMessages[1]).toContain('✅ サーバーデータを適用しました！');
        expect(dialogMessages[1]).toContain(`📚 ${FIXTURE_BOOK_COUNT}冊の書籍データを読み込みました。`);
    });

    test('「蔵書をクリア」の確認で取り消すと、蔵書を変えない', async ({ page }) => {
        acceptsConfirm = false;

        await page.locator('#clear-library').click();

        await expect.poll(() => dialogMessages).toHaveLength(1);
        expect(dialogMessages[0]).toContain('全データを完全にクリアしますか？');
        // クリアは保存を待ってから一覧を描き直すので、別の操作を 1 つ終えてから、変わっていないことを確かめる
        await page.locator('#export-settings').click();
        await expect.poll(() => dialogMessages).toHaveLength(2);
        expect(await page.evaluate(() => window.bookshelf.session.books.length)).toBe(FIXTURE_BOOK_COUNT);
        await expect(page.locator('#bookshelf .book-item')).not.toHaveCount(0);
    });

    test('蔵書をクリアできなかったら、保存できなかったことを知らせて、クリアしたとは出さない', async ({ page }) => {
        await page.evaluate(() => {
            Storage.prototype.setItem = () => {
                throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
            };
        });

        await page.locator('#clear-library').click();

        await expect.poll(() => dialogMessages).toHaveLength(2);
        expect(dialogMessages[1]).toContain('保存できませんでした');
        expect(await page.evaluate(() => window.bookshelf.session.books.length)).toBe(FIXTURE_BOOK_COUNT);
    });

    test('「蔵書をクリア」が終わると、一覧を空にして、クリアしたことを知らせる', async ({ page }) => {
        await page.locator('#clear-library').click();

        await expect.poll(() => dialogMessages).toHaveLength(2);
        expect(dialogMessages[1]).toBe('✅ 全データを完全にクリアしました');
        await expect(page.locator('#bookshelf .book-item')).toHaveCount(0);
    });
});
