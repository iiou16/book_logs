// @ts-check
// ブラウザ（localStorage）に残っているデータを、データベースへ移すことを確かめる E2E テスト
const { test, expect } = require('./app-test');
const {
    FIXTURE_BOOK_COUNT, STORAGE_KEYS, serveFixtureData, waitForBookshelf, readStoredData, readStoredBooks,
    readStoredUserData, seedBrowserStorage, readBrowserStorage
} = require('./fixture-data');

/** 確かめ済みの Kindle の本の ID を読む API の場所 */
const KNOWN_KINDLE_BOOK_IDS_API_PATH = 'api/known-kindle-book-ids';
/** 取り込みの API の場所 */
const IMPORT_API_PATH = 'api/import';
const HTTP_STATUS_NOT_FOUND = 404;
const HTTP_STATUS_SERVER_ERROR = 500;
/** 取り込みを失敗させるときに、サーバーの代わりに返す失敗の理由 */
const IMPORT_FAILURE_MESSAGE = 'データベースを読み書きできません（テスト用の取り込みの失敗）';

const MANUAL_BOOK_ID = 'S000000001';
/** ブラウザに残しておく、Kindle から取り込んだ本と、その購入日。自動の取り込みは、この購入日より後の本を新しい本とみなす */
const KINDLE_BOOK_ID = 'S000000002';
const KINDLE_ACQUIRED_TIME = 1700000000000;

/** ブラウザに残しておく蔵書。テスト用の library.json（11 冊）と冊数を変えて、どちらのデータかを見分ける */
const BROWSER_LIBRARY = {
    books: [
        { bookId: MANUAL_BOOK_ID, title: 'りんごの本', authors: '著者S', acquiredTime: 1690000000000, readStatus: 'READ', productImage: '', source: 'manual_add', addedDate: 1690000000000 },
        { bookId: KINDLE_BOOK_ID, title: 'みかんの本', authors: '著者S', acquiredTime: KINDLE_ACQUIRED_TIME, readStatus: 'READ', productImage: '', source: 'kindle_import', addedDate: KINDLE_ACQUIRED_TIME }
    ],
    metadata: { totalBooks: 2, manuallyAdded: 1, importedFromKindle: 1, lastImportDate: KINDLE_ACQUIRED_TIME }
};
const BROWSER_BOOK_IDS = [MANUAL_BOOK_ID, KINDLE_BOOK_ID];

const BROWSER_MEMO = 'ブラウザに残っているメモ';
/** ブラウザに残しておくユーザーデータ */
const BROWSER_USER_DATA = {
    exportDate: '2026-11-01T00:00:00.000Z',
    bookshelves: [],
    notes: { [MANUAL_BOOK_ID]: { memo: BROWSER_MEMO } },
    settings: {},
    bookOrder: {},
    seriesOverrides: {},
    stats: { totalBooks: 2, notesCount: 1 },
    version: '2.0'
};

/**
 * 利用者が蔵書から消した Kindle の本。確かめ済みで、蔵書にはない。
 * 購入日を蔵書の Kindle の本より後にして、確かめ済みの ID が移っていなければ、新しい本として蔵書に足されるようにする
 */
const DELETED_KINDLE_BOOK = {
    asin: 'K000000001', title: '利用者が消した本', authors: '著者K', acquiredTime: KINDLE_ACQUIRED_TIME + 1,
    readStatus: 'UNREAD', productImage: ''
};
/** 取得スクリプトが書き出す形の、蔵書にある Kindle の本 */
const LISTED_LIBRARY_BOOK = {
    asin: KINDLE_BOOK_ID, title: 'みかんの本', authors: '著者S', acquiredTime: KINDLE_ACQUIRED_TIME,
    readStatus: 'READ', productImage: ''
};
const BROWSER_KNOWN_KINDLE_BOOK_IDS = [KINDLE_BOOK_ID, DELETED_KINDLE_BOOK.asin];

/** 蔵書・ユーザーデータ・確かめ済みの ID が残っている、取り込み済みの印のないブラウザの中身 */
const BROWSER_ITEMS = {
    [STORAGE_KEYS.library]: JSON.stringify(BROWSER_LIBRARY),
    [STORAGE_KEYS.userData]: JSON.stringify(BROWSER_USER_DATA),
    [STORAGE_KEYS.knownKindleBookIds]: JSON.stringify(BROWSER_KNOWN_KINDLE_BOOK_IDS)
};
const BROKEN_LIBRARY_TEXT = '{"books": [';

/** @type {string[]} テストの中で出た、通知と確認の文面 */
let dialogMessages;

test.beforeEach(async ({ page }) => {
    dialogMessages = [];
    page.on('dialog', async dialog => {
        dialogMessages.push(dialog.message());
        await dialog.accept();
    });
    await serveFixtureData(page);
});

const legacyDataNotice = page => page.locator('#legacy-data-notice');

/**
 * ブラウザに指定したデータだけを残してアプリを開き、起動が終わるまで待つ。
 * @param {import('@playwright/test').Page} page
 * @param {Object<string, string>} browserItems - ブラウザに残しておくキーと、保存する文字列
 * @param {number} expectedBookCount - 起動した後の冊数
 */
async function openWithBrowserData(page, browserItems, expectedBookCount) {
    await seedBrowserStorage(page, browserItems);
    await page.goto('/');
    await waitForBookshelf(page, expectedBookCount);
}

/**
 * データのないブラウザでアプリを開き、data/library.json の蔵書をデータベースに取り込ませる。
 * データベースを、このブラウザのデータを取り込んでいない、取り込み済みの状態にするために使う。
 * @param {import('@playwright/test').Page} page
 */
async function initializeDatabaseFromLibraryJson(page) {
    await openWithBrowserData(page, {}, FIXTURE_BOOK_COUNT);
}

/**
 * データベースに保存されている、確かめ済みの Kindle の本の ID を読む。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<string[]|null>} まだ保存していなければ null
 */
async function readStoredKnownKindleBookIds(page) {
    const response = await page.request.get(KNOWN_KINDLE_BOOK_IDS_API_PATH);
    return (await response.json()).bookIds;
}

/**
 * データベースに保存されている本の ID を、名前の順で返す。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<string[]>}
 */
async function readStoredBookIds(page) {
    return (await readStoredBooks(page)).map(book => book.bookId).sort();
}

/**
 * 一覧のカードから本の詳細を開き、メモを書いて、データベースに保存されるまで待つ。
 * @param {import('@playwright/test').Page} page
 * @param {string} bookId
 * @param {string} memo
 */
async function writeMemo(page, bookId, memo) {
    await page.locator(`.book-item[data-book-id="${bookId}"] .detail-link`).first().click();
    const detail = page.locator('#book-modal .book-detail');
    await detail.locator('.edit-mode-btn').click();
    await detail.locator('.note-textarea').fill(memo);
    await detail.locator('.note-textarea').blur();
    await expect.poll(async () => (await readStoredUserData(page)).notes[bookId]?.memo).toBe(memo);
}

/**
 * 保存データ（localStorage）を共有しない、別のブラウザでアプリを開き、起動が終わるまで待つ。
 * @param {import('@playwright/test').Browser} browser
 * @param {import('./app-test').AppServer} appServer
 * @param {number} expectedBookCount - 起動した後の冊数
 * @returns {Promise<import('@playwright/test').Page>} 開いたページ。使い終えたら、page.context().close() で閉じること
 */
async function openInOtherBrowser(browser, appServer, expectedBookCount) {
    const context = await browser.newContext({ baseURL: appServer.url });
    const otherPage = await context.newPage();
    await serveFixtureData(otherPage);
    await otherPage.goto('/');
    await waitForBookshelf(otherPage, expectedBookCount);
    return otherPage;
}

test.describe('取り込んだ後の、ブラウザに残っているデータ（R-移行-4）', () => {
    test('蔵書・ユーザーデータ・確かめ済みの ID を、そのままブラウザに残す', async ({ page }) => {
        await openWithBrowserData(page, BROWSER_ITEMS, BROWSER_LIBRARY.books.length);

        const { [STORAGE_KEYS.importedToDatabaseAt]: importedAt, ...dataItems } = await readBrowserStorage(page);
        expect(importedAt).toBeDefined();
        expect(dataItems).toEqual(BROWSER_ITEMS);
    });

    test('取り込んだ日時を、取り込み済みの印としてブラウザに書く', async ({ page }) => {
        await openWithBrowserData(page, BROWSER_ITEMS, BROWSER_LIBRARY.books.length);

        const importedAt = (await readBrowserStorage(page))[STORAGE_KEYS.importedToDatabaseAt];
        expect(new Date(importedAt).toISOString()).toBe(importedAt);
    });

    test('取り込んだ後にメモを書くと、データベースだけが変わり、ブラウザに残っているデータは変わらない', async ({ page }) => {
        await openWithBrowserData(page, BROWSER_ITEMS, BROWSER_LIBRARY.books.length);
        const browserStorageBeforeMemo = await readBrowserStorage(page);

        await writeMemo(page, KINDLE_BOOK_ID, '取り込んだ後に書いたメモ');

        expect(await readBrowserStorage(page)).toEqual(browserStorageBeforeMemo);
    });

    test('取り込んだ後にブラウザのデータが変わっても、開き直すと、データベースのデータで起動する', async ({ page }) => {
        await openWithBrowserData(page, BROWSER_ITEMS, BROWSER_LIBRARY.books.length);
        await page.evaluate(([key, value]) => localStorage.setItem(key, value), [
            STORAGE_KEYS.library, JSON.stringify({ ...BROWSER_LIBRARY, books: [BROWSER_LIBRARY.books[0]] })
        ]);

        await page.reload();
        await waitForBookshelf(page, BROWSER_LIBRARY.books.length);

        await expect(page.locator(`.book-item[data-book-id="${KINDLE_BOOK_ID}"]`)).toHaveCount(1);
    });
});

test.describe('確かめ済みの Kindle の本の ID（R-移行-7）', () => {
    /**
     * data/kindle.json として、指定した本の一覧を返すようにする。serveFixtureData より後に呼ぶ。
     * @param {import('@playwright/test').Page} page
     * @param {Object[]} books
     */
    async function serveKindleJson(page, books) {
        await page.route('**/data/kindle.json', route => route.fulfill({ json: books }));
    }

    /**
     * 指定した操作でページを開き（または開き直し）、Kindle の本の自動の取り込みが終わるまで待つ。
     * 本が足されないことを確かめるテストが、取り込みの途中で確かめてしまわないように、終わった印を待つ。
     * @param {import('@playwright/test').Page} page
     * @param {function(): Promise<unknown>} navigate - ページを開く操作
     */
    async function openAndWaitForAutoImport(page, navigate) {
        await navigate();
        await expect(page.locator('#kindle-auto-import-notice')).toHaveAttribute('data-auto-import', 'done');
    }

    test('ブラウザに残っている確かめ済みの ID を、データベースに移す', async ({ page }) => {
        await openWithBrowserData(page, BROWSER_ITEMS, BROWSER_LIBRARY.books.length);

        expect(await readStoredKnownKindleBookIds(page)).toEqual(BROWSER_KNOWN_KINDLE_BOOK_IDS);
    });

    test('ブラウザに確かめ済みの ID が残っていなければ、データベースにも保存しない', async ({ page }) => {
        await openWithBrowserData(page, {
            [STORAGE_KEYS.library]: JSON.stringify(BROWSER_LIBRARY),
            [STORAGE_KEYS.userData]: JSON.stringify(BROWSER_USER_DATA)
        }, BROWSER_LIBRARY.books.length);

        expect(await readStoredKnownKindleBookIds(page)).toBeNull();
    });

    test('データを移した起動では、確かめ済みで蔵書にない本が Kindle の一覧にあっても、蔵書に戻さない', async ({ page }) => {
        await serveKindleJson(page, [DELETED_KINDLE_BOOK, LISTED_LIBRARY_BOOK]);
        await seedBrowserStorage(page, BROWSER_ITEMS);

        await openAndWaitForAutoImport(page, () => page.goto('/'));

        expect(await readStoredBookIds(page)).toEqual(BROWSER_BOOK_IDS);
    });

    test('データを移した後に開き直しても、確かめ済みで蔵書にない本を、蔵書に戻さない', async ({ page }) => {
        await serveKindleJson(page, [DELETED_KINDLE_BOOK, LISTED_LIBRARY_BOOK]);
        await seedBrowserStorage(page, BROWSER_ITEMS);
        await openAndWaitForAutoImport(page, () => page.goto('/'));

        await openAndWaitForAutoImport(page, () => page.reload());

        expect(await readStoredBookIds(page)).toEqual(BROWSER_BOOK_IDS);
        await expect(page.locator(`.book-item[data-book-id="${DELETED_KINDLE_BOOK.asin}"]`)).toHaveCount(0);
    });
});

test.describe('別のブラウザで開いたとき（R-保存-2）', () => {
    test('取り込んだブラウザと同じ蔵書が見える', async ({ page, browser, appServer }) => {
        await openWithBrowserData(page, BROWSER_ITEMS, BROWSER_LIBRARY.books.length);

        const otherPage = await openInOtherBrowser(browser, appServer, BROWSER_LIBRARY.books.length);

        try {
            const shownBookIds = await otherPage.locator('.book-item').evaluateAll(
                items => items.map(item => item.getAttribute('data-book-id')).sort()
            );
            expect(shownBookIds).toEqual(BROWSER_BOOK_IDS);
        } finally {
            await otherPage.context().close();
        }
    });

    test('ほかのブラウザで書いたメモが見える', async ({ page, browser, appServer }) => {
        const memo = '取り込んだ後に書いたメモ';
        await openWithBrowserData(page, BROWSER_ITEMS, BROWSER_LIBRARY.books.length);
        await writeMemo(page, KINDLE_BOOK_ID, memo);

        const otherPage = await openInOtherBrowser(browser, appServer, BROWSER_LIBRARY.books.length);

        try {
            await otherPage.locator(`.book-item[data-book-id="${KINDLE_BOOK_ID}"] .detail-link`).first().click();
            await expect(otherPage.locator('#book-modal .book-detail .note-display')).toContainText(memo);
        } finally {
            await otherPage.context().close();
        }
    });

    test('データのないブラウザで開いても、ブラウザには何も書かない', async ({ page, browser, appServer }) => {
        await openWithBrowserData(page, BROWSER_ITEMS, BROWSER_LIBRARY.books.length);

        const otherPage = await openInOtherBrowser(browser, appServer, BROWSER_LIBRARY.books.length);

        try {
            expect(await readBrowserStorage(otherPage)).toEqual({});
        } finally {
            await otherPage.context().close();
        }
    });
});

test.describe('取り込み済みのデータベースを、取り込んでいないデータのあるブラウザで開いたとき（R-移行-6）', () => {
    test.beforeEach(async ({ page }) => {
        await initializeDatabaseFromLibraryJson(page);
    });

    test('印のないデータがブラウザに残っていれば、知らせを出す', async ({ page }) => {
        await openWithBrowserData(page, BROWSER_ITEMS, FIXTURE_BOOK_COUNT);

        await expect(legacyDataNotice(page)).toBeVisible();
        await expect(legacyDataNotice(page)).toContainText('データベースに取り込んでいないデータ');
    });

    test('旧いキーだけにデータが残っていても、知らせを出す', async ({ page }) => {
        await openWithBrowserData(
            page, { virtualBookshelf_library: JSON.stringify(BROWSER_LIBRARY) }, FIXTURE_BOOK_COUNT
        );

        await expect(legacyDataNotice(page)).toBeVisible();
    });

    test('確かめ済みの ID だけが残っているブラウザでは、知らせを出さない', async ({ page }) => {
        const knownIdsOnly = { [STORAGE_KEYS.knownKindleBookIds]: JSON.stringify(BROWSER_KNOWN_KINDLE_BOOK_IDS) };

        await openWithBrowserData(page, knownIdsOnly, FIXTURE_BOOK_COUNT);

        await expect(legacyDataNotice(page)).toBeHidden();
    });

    test('データのないブラウザでは、知らせを出さない', async ({ page }) => {
        await openWithBrowserData(page, {}, FIXTURE_BOOK_COUNT);

        await expect(legacyDataNotice(page)).toBeHidden();
    });

    test('取り込み済みの印のあるブラウザでは、知らせを出さない', async ({ page }) => {
        await openWithBrowserData(page, {
            ...BROWSER_ITEMS, [STORAGE_KEYS.importedToDatabaseAt]: '2026-12-01T00:00:00.000Z'
        }, FIXTURE_BOOK_COUNT);

        await expect(legacyDataNotice(page)).toBeHidden();
    });

    test('知らせを出すだけでは、データベースもブラウザのデータも変えない', async ({ page }) => {
        const storedBeforeOpen = await readStoredData(page);

        await openWithBrowserData(page, BROWSER_ITEMS, FIXTURE_BOOK_COUNT);
        await expect(legacyDataNotice(page)).toBeVisible();

        expect({ stored: await readStoredData(page), browser: await readBrowserStorage(page) }).toEqual({
            stored: storedBeforeOpen, browser: BROWSER_ITEMS
        });
    });
});

test.describe('「このブラウザのデータで置き換える」', () => {
    test.beforeEach(async ({ page }) => {
        await initializeDatabaseFromLibraryJson(page);
    });

    test('データベースの蔵書とメモが、そのブラウザのデータになる', async ({ page }) => {
        await openWithBrowserData(page, BROWSER_ITEMS, FIXTURE_BOOK_COUNT);

        await page.locator('#legacy-data-replace').click();

        await expect.poll(() => readStoredBookIds(page)).toEqual(BROWSER_BOOK_IDS);
        expect((await readStoredUserData(page)).notes).toEqual(BROWSER_USER_DATA.notes);
    });

    test('データベースの確かめ済みの ID も、そのブラウザのデータになる', async ({ page }) => {
        await openWithBrowserData(page, BROWSER_ITEMS, FIXTURE_BOOK_COUNT);

        await page.locator('#legacy-data-replace').click();

        await expect.poll(() => readStoredKnownKindleBookIds(page)).toEqual(BROWSER_KNOWN_KINDLE_BOOK_IDS);
    });

    test('置き換える前に確かめ、置き換えたことを知らせる', async ({ page }) => {
        await openWithBrowserData(page, BROWSER_ITEMS, FIXTURE_BOOK_COUNT);

        await page.locator('#legacy-data-replace').click();

        await expect.poll(() => dialogMessages).toHaveLength(2);
        expect(dialogMessages[0]).toContain('データベースを置き換えますか');
        expect(dialogMessages[1]).toContain('データベースを置き換えました');
    });

    test('置き換えた後は、読み込み直して、そのブラウザの蔵書を表示し、知らせを出さない', async ({ page }) => {
        await openWithBrowserData(page, BROWSER_ITEMS, FIXTURE_BOOK_COUNT);

        await page.locator('#legacy-data-replace').click();

        // 置き換える前の画面は library.json の冊数を出しているので、冊数が変われば、読み込み直した後の画面である
        await waitForBookshelf(page, BROWSER_LIBRARY.books.length);
        await expect(legacyDataNotice(page)).toBeHidden();
    });

    test('置き換えた後も、ブラウザのデータは残り、取り込み済みの印が付く', async ({ page }) => {
        await openWithBrowserData(page, BROWSER_ITEMS, FIXTURE_BOOK_COUNT);

        await page.locator('#legacy-data-replace').click();
        await waitForBookshelf(page, BROWSER_LIBRARY.books.length);

        const { [STORAGE_KEYS.importedToDatabaseAt]: importedAt, ...dataItems } = await readBrowserStorage(page);
        expect(importedAt).toEqual(expect.any(String));
        expect(dataItems).toEqual(BROWSER_ITEMS);
    });

    test.describe('ブラウザに残っているデータが壊れていて、置き換えられないとき', () => {
        const brokenItems = { ...BROWSER_ITEMS, [STORAGE_KEYS.library]: BROKEN_LIBRARY_TEXT };

        test('置き換えられなかったことと、理由を知らせる', async ({ page }) => {
            await openWithBrowserData(page, brokenItems, FIXTURE_BOOK_COUNT);

            await page.locator('#legacy-data-replace').click();

            await expect.poll(() => dialogMessages).toHaveLength(2);
            expect(dialogMessages[1]).toContain('データベースを置き換えられませんでした');
            expect(dialogMessages[1]).toContain(`ブラウザに保存されている蔵書（${STORAGE_KEYS.library}）が壊れていて読めません`);
        });

        test('データベースも、ブラウザのデータも変わらない', async ({ page }) => {
            const storedBeforeReplace = await readStoredData(page);
            await openWithBrowserData(page, brokenItems, FIXTURE_BOOK_COUNT);

            await page.locator('#legacy-data-replace').click();
            await expect.poll(() => dialogMessages).toHaveLength(2);

            expect({ stored: await readStoredData(page), browser: await readBrowserStorage(page) }).toEqual({
                stored: storedBeforeReplace, browser: brokenItems
            });
        });

        test('知らせを出したままにする', async ({ page }) => {
            await openWithBrowserData(page, brokenItems, FIXTURE_BOOK_COUNT);

            await page.locator('#legacy-data-replace').click();
            await expect.poll(() => dialogMessages).toHaveLength(2);

            await expect(legacyDataNotice(page)).toBeVisible();
        });
    });

    test.describe('ブラウザに蔵書だけが残っていて、ユーザーデータが残っていないとき', () => {
        const libraryOnlyItems = { [STORAGE_KEYS.library]: JSON.stringify(BROWSER_LIBRARY) };

        test('足りないデータを library.json で補わずに、置き換えを断り、理由を知らせる', async ({ page }) => {
            await openWithBrowserData(page, libraryOnlyItems, FIXTURE_BOOK_COUNT);

            await page.locator('#legacy-data-replace').click();

            await expect.poll(() => dialogMessages).toHaveLength(2);
            expect(dialogMessages[1]).toContain('データベースを置き換えられませんでした');
            expect(dialogMessages[1]).toContain('メモ・本棚などのユーザーデータが残っていない');
        });

        test('データベースも、ブラウザのデータも変わらない', async ({ page }) => {
            const storedBeforeReplace = await readStoredData(page);
            await openWithBrowserData(page, libraryOnlyItems, FIXTURE_BOOK_COUNT);

            await page.locator('#legacy-data-replace').click();
            await expect.poll(() => dialogMessages).toHaveLength(2);

            expect({ stored: await readStoredData(page), browser: await readBrowserStorage(page) }).toEqual({
                stored: storedBeforeReplace, browser: libraryOnlyItems
            });
        });
    });

    test.describe('サーバーが取り込みに失敗して、置き換えられないとき', () => {
        /**
         * これ以降の取り込み（POST api/import）を、サーバーの失敗にする。
         * @param {import('@playwright/test').Page} page
         */
        async function failImports(page) {
            await page.route(`**/${IMPORT_API_PATH}`, route => route.fulfill({
                status: HTTP_STATUS_SERVER_ERROR,
                json: { error: { code: 'database_error', message: IMPORT_FAILURE_MESSAGE } }
            }));
        }

        test('置き換えられなかったことと、理由を知らせる', async ({ page }) => {
            await openWithBrowserData(page, BROWSER_ITEMS, FIXTURE_BOOK_COUNT);
            await failImports(page);

            await page.locator('#legacy-data-replace').click();

            await expect.poll(() => dialogMessages).toHaveLength(2);
            expect(dialogMessages[1]).toContain('データベースを置き換えられませんでした');
            expect(dialogMessages[1]).toContain(IMPORT_FAILURE_MESSAGE);
        });

        test('ブラウザのデータに、取り込み済みの印を付けない', async ({ page }) => {
            await openWithBrowserData(page, BROWSER_ITEMS, FIXTURE_BOOK_COUNT);
            await failImports(page);

            await page.locator('#legacy-data-replace').click();
            await expect.poll(() => dialogMessages).toHaveLength(2);

            expect(await readBrowserStorage(page)).toEqual(BROWSER_ITEMS);
        });
    });
});

test.describe('「取り込まない」', () => {
    test.beforeEach(async ({ page }) => {
        await initializeDatabaseFromLibraryJson(page);
    });

    test('確かめてから、知らせを消す', async ({ page }) => {
        await openWithBrowserData(page, BROWSER_ITEMS, FIXTURE_BOOK_COUNT);

        await page.locator('#legacy-data-dismiss').click();

        await expect(legacyDataNotice(page)).toBeHidden();
        expect(dialogMessages).toHaveLength(1);
        expect(dialogMessages[0]).toContain('取り込まないままにしますか');
    });

    test('データベースは変わらない', async ({ page }) => {
        const storedBeforeDismiss = await readStoredData(page);
        await openWithBrowserData(page, BROWSER_ITEMS, FIXTURE_BOOK_COUNT);

        await page.locator('#legacy-data-dismiss').click();
        await expect(legacyDataNotice(page)).toBeHidden();

        expect(await readStoredData(page)).toEqual(storedBeforeDismiss);
    });

    test('ブラウザのデータは消さない', async ({ page }) => {
        await openWithBrowserData(page, BROWSER_ITEMS, FIXTURE_BOOK_COUNT);

        await page.locator('#legacy-data-dismiss').click();
        await expect(legacyDataNotice(page)).toBeHidden();

        const { [STORAGE_KEYS.importedToDatabaseAt]: dismissedAt, ...dataItems } = await readBrowserStorage(page);
        expect(dismissedAt).toEqual(expect.any(String));
        expect(dataItems).toEqual(BROWSER_ITEMS);
    });

    test('開き直しても、知らせを出さない', async ({ page }) => {
        await openWithBrowserData(page, BROWSER_ITEMS, FIXTURE_BOOK_COUNT);
        await page.locator('#legacy-data-dismiss').click();
        await expect(legacyDataNotice(page)).toBeHidden();

        await page.reload();
        await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

        await expect(legacyDataNotice(page)).toBeHidden();
    });
});

test('ファイルを配るだけのサーバーで開いたら、./scripts/serve.sh で起動するよう画面に出す', async ({ page }) => {
    // API を持たないサーバーは、api/library に、JSON ではない「見つからない」のページを返す
    await page.route('**/api/library', route => route.fulfill({
        status: HTTP_STATUS_NOT_FOUND,
        contentType: 'text/html',
        body: '<!DOCTYPE html><html><body><h1>Error response</h1><p>File not found.</p></body></html>'
    }));

    await page.goto('/');

    await expect(page.locator('.error-message')).toContainText('./scripts/serve.sh でサーバーを起動しているかを確かめてください');
});
