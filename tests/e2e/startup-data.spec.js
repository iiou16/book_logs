// @ts-check
// 起動時に、データベース・ブラウザに残っているデータ（localStorage）・data/library.json のどれから何を読むかを確かめる E2E テスト
const fs = require('node:fs');
const { test, expect } = require('./app-test');
const {
    FIXTURE_BOOK_COUNT, FIXTURE_LIBRARY_PATH, STORAGE_KEYS, SAVE_FAILURE_MESSAGE, serveFixtureData, waitForBookshelf,
    serveLibraryJson, readAppData, readStoredData, readStoredUserData, writeStoredUserData, failLibrarySaves,
    seedBrowserStorage, readBrowserStorage
} = require('./fixture-data');

/** 蔵書とユーザーデータを読む API の場所。データベースが取り込み前かどうかを確かめるのに使う */
const LIBRARY_API_PATH = 'api/library';

/** ブラウザに残しておく蔵書。テスト用の library.json（11 冊）と冊数を変えて、どちらを取り込んだか見分ける */
const BROWSER_LIBRARY = {
    books: [
        { bookId: 'S000000001', title: 'りんごの本', authors: '著者S', acquiredTime: 1700000000000, readStatus: 'READ', productImage: '', source: 'manual_add', addedDate: 1700000000000 },
        { bookId: 'S000000002', title: 'みかんの本', authors: '著者S', acquiredTime: 1700000000000, readStatus: 'READ', productImage: '', source: 'manual_add', addedDate: 1700000000000 }
    ],
    metadata: { totalBooks: 2, manuallyAdded: 2, importedFromKindle: 0, lastImportDate: null }
};
const BROWSER_BOOK_TITLES = ['みかんの本', 'りんごの本'];

/** ブラウザに残しておくユーザーデータ */
const BROWSER_USER_DATA = {
    exportDate: '2026-11-01T00:00:00.000Z',
    bookshelves: [],
    notes: { S000000001: { memo: 'ブラウザに残っているメモ' } },
    settings: {},
    bookOrder: {},
    seriesOverrides: {},
    stats: { totalBooks: 2, notesCount: 1 },
    version: '2.0'
};

/** テスト用の library.json に足すメモ。メモを library.json から取り込んだことを見分ける */
const LIBRARY_FILE_NOTES = { B000000006: { memo: 'ファイルのメモ' } };

const BROKEN_LIBRARY_TEXT = '{"books": [';
const BROKEN_USER_DATA_TEXT = '{"notes": ';

/** メモを 1 つ持つ、テスト用の library.json の中身 */
function createLibraryWithNote() {
    const library = JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8'));
    library.books.B000000006.memo = LIBRARY_FILE_NOTES.B000000006.memo;
    return library;
}

/**
 * data/library.json を、指定した本文と状態で返すようにする。serveFixtureData より後に呼ぶ。
 * @param {import('@playwright/test').Page} page
 * @param {{status: number, body: string}} response
 */
async function serveLibraryJsonResponse(page, response) {
    await page.route('**/data/library.json', route => route.fulfill(response));
}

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
 * ブラウザに指定したデータだけを残してアプリを開き、起動に失敗したことが画面に出るまで待つ。
 * @param {import('@playwright/test').Page} page
 * @param {Object<string, string>} browserItems - ブラウザに残しておくキーと、保存する文字列
 * @returns {Promise<import('@playwright/test').Locator>} 失敗の理由の表示
 */
async function openExpectingStartupError(page, browserItems) {
    await seedBrowserStorage(page, browserItems);
    await page.goto('/');
    const errorMessage = page.locator('.error-message');
    await expect(errorMessage).toBeVisible();
    return errorMessage;
}

/**
 * データベースに入っている本のタイトルと、メモを返す。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{titles: string[], notes: Object}>} タイトルは名前の順
 */
async function readDatabaseContent(page) {
    const { library, userData } = await readStoredData(page);
    return { titles: library.books.map(book => book.title).sort(), notes: userData.notes };
}

/**
 * データベースが、取り込み済みかどうかを返す。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<boolean>}
 */
async function readDatabaseInitialized(page) {
    const response = await page.request.get(LIBRARY_API_PATH);
    return (await response.json()).initialized;
}

test.beforeEach(async ({ page }) => {
    await serveFixtureData(page);
});

test.describe('データベースに、まだ何も取り込んでいないとき（R-移行-1）', () => {
    test('ブラウザに蔵書もユーザーデータも残っていれば、library.json を使わずに、ブラウザのデータを取り込む', async ({ page }) => {
        await serveLibraryJson(page, createLibraryWithNote());

        await openWithBrowserData(page, {
            [STORAGE_KEYS.library]: JSON.stringify(BROWSER_LIBRARY),
            [STORAGE_KEYS.userData]: JSON.stringify(BROWSER_USER_DATA)
        }, BROWSER_LIBRARY.books.length);

        expect(await readDatabaseContent(page)).toEqual({ titles: BROWSER_BOOK_TITLES, notes: BROWSER_USER_DATA.notes });
    });

    test('ブラウザに何も残っていなければ、蔵書もメモも library.json から取り込む', async ({ page }) => {
        await serveLibraryJson(page, createLibraryWithNote());

        await openWithBrowserData(page, {}, FIXTURE_BOOK_COUNT);

        const { library, userData } = await readStoredData(page);
        expect({ bookCount: library.books.length, notes: userData.notes }).toEqual({
            bookCount: FIXTURE_BOOK_COUNT, notes: LIBRARY_FILE_NOTES
        });
    });

    test('ブラウザに何も残っていなければ、取り込んだ後も、ブラウザには何も書かない', async ({ page }) => {
        await openWithBrowserData(page, {}, FIXTURE_BOOK_COUNT);

        expect(await readBrowserStorage(page)).toEqual({});
    });

    test('ブラウザに蔵書だけが残っていれば、蔵書はブラウザから、メモは library.json から取り込む', async ({ page }) => {
        await serveLibraryJson(page, createLibraryWithNote());

        await openWithBrowserData(
            page, { [STORAGE_KEYS.library]: JSON.stringify(BROWSER_LIBRARY) }, BROWSER_LIBRARY.books.length
        );

        expect(await readDatabaseContent(page)).toEqual({ titles: BROWSER_BOOK_TITLES, notes: LIBRARY_FILE_NOTES });
    });

    test('ブラウザにユーザーデータだけが残っていれば、蔵書は library.json から、メモはブラウザから取り込む', async ({ page }) => {
        await serveLibraryJson(page, createLibraryWithNote());

        await openWithBrowserData(
            page, { [STORAGE_KEYS.userData]: JSON.stringify(BROWSER_USER_DATA) }, FIXTURE_BOOK_COUNT
        );

        const { library, userData } = await readStoredData(page);
        expect({ bookCount: library.books.length, notes: userData.notes }).toEqual({
            bookCount: FIXTURE_BOOK_COUNT, notes: BROWSER_USER_DATA.notes
        });
    });

    test('ブラウザに何も残っておらず library.json もなければ、空の蔵書を取り込んで起動する', async ({ page }) => {
        await serveLibraryJsonResponse(page, { status: 404, body: '' });

        await openWithBrowserData(page, {}, 0);

        expect(await readDatabaseContent(page)).toEqual({ titles: [], notes: {} });
        await expect(page.locator('.error-message')).toHaveCount(0);
    });

    test('ブラウザに何も残っておらず library.json が空のファイルなら、空の蔵書を取り込んで起動する', async ({ page }) => {
        await serveLibraryJsonResponse(page, { status: 200, body: '' });

        await openWithBrowserData(page, {}, 0);

        expect(await readDatabaseContent(page)).toEqual({ titles: [], notes: {} });
        await expect(page.locator('.error-message')).toHaveCount(0);
    });

    test('メモや本棚が蔵書にない本を指していても、そのまま取り込んで、蔵書を表示する', async ({ page }) => {
        const notesOfMissingBook = { GONE000001: { memo: 'もうない本のメモ' } };

        await openWithBrowserData(page, {
            [STORAGE_KEYS.library]: JSON.stringify(BROWSER_LIBRARY),
            [STORAGE_KEYS.userData]: JSON.stringify({
                ...BROWSER_USER_DATA,
                notes: notesOfMissingBook,
                bookshelves: [{ id: 'bookshelf_1', name: '棚', emoji: '📚', description: '', isPublic: false, books: ['GONE000001', 'S000000001'], createdAt: '2026-01-01T00:00:00.000Z' }],
                bookOrder: { all: ['GONE000001', 'S000000002', 'S000000001'] },
                seriesOverrides: { GONE000001: { excluded: true } }
            })
        }, BROWSER_LIBRARY.books.length);

        await expect(page.locator('.book-item')).toHaveCount(BROWSER_LIBRARY.books.length);
        expect((await readStoredUserData(page)).notes).toEqual(notesOfMissingBook);
    });
});

test.describe('取り込めないときに、画面に出す理由', () => {
    test('ブラウザに残っている蔵書が壊れていれば、library.json で代えずに、どのデータかと直し方を出す', async ({ page }) => {
        const errorMessage = await openExpectingStartupError(page, {
            [STORAGE_KEYS.library]: BROKEN_LIBRARY_TEXT,
            [STORAGE_KEYS.userData]: JSON.stringify(BROWSER_USER_DATA)
        });

        await expect(errorMessage).toContainText('ブラウザに保存されている蔵書');
        await expect(errorMessage).toContainText(STORAGE_KEYS.library);
        await expect(errorMessage).toContainText('キーを削除し、ページを再読み込みしてください');
    });

    test('ブラウザに残っているユーザーデータが壊れていれば、どのデータかを出す', async ({ page }) => {
        const errorMessage = await openExpectingStartupError(page, {
            [STORAGE_KEYS.library]: JSON.stringify(BROWSER_LIBRARY),
            [STORAGE_KEYS.userData]: BROKEN_USER_DATA_TEXT
        });

        await expect(errorMessage).toContainText('ブラウザに保存されているユーザーデータ');
        await expect(errorMessage).toContainText(STORAGE_KEYS.userData);
    });

    test('ブラウザに残っているユーザーデータの項目の形が不正なら、どの項目かを出す', async ({ page }) => {
        const errorMessage = await openExpectingStartupError(page, {
            [STORAGE_KEYS.library]: JSON.stringify(BROWSER_LIBRARY),
            [STORAGE_KEYS.userData]: JSON.stringify({ ...BROWSER_USER_DATA, notes: [] })
        });

        await expect(errorMessage).toContainText('ユーザーデータの notes が正しい形ではありません');
    });

    test('library.json が JSON として読めなければ、空の蔵書で始めずに、理由を出す', async ({ page }) => {
        await serveLibraryJsonResponse(page, { status: 200, body: '{"books": ' });

        const errorMessage = await openExpectingStartupError(page, {});

        await expect(errorMessage).toContainText('data/library.json が JSON として読めません');
    });

    test('library.json の取得にサーバーが失敗を返したら、空の蔵書で始めずに、理由を出す', async ({ page }) => {
        await serveLibraryJsonResponse(page, { status: 500, body: '' });

        const errorMessage = await openExpectingStartupError(page, {});

        await expect(errorMessage).toContainText('data/library.json を取得できませんでした');
    });

    test('サーバーが取り込みを断ったら、断られた理由と、元のデータが残っていることを出す', async ({ page }) => {
        const errorMessage = await openExpectingStartupError(page, {
            [STORAGE_KEYS.library]: JSON.stringify(BROWSER_LIBRARY),
            [STORAGE_KEYS.userData]: JSON.stringify({ ...BROWSER_USER_DATA, bookshelves: [{ name: 'ID のない本棚', books: [] }] })
        });

        await expect(errorMessage).toContainText('データベースへの取り込みに失敗しました');
        await expect(errorMessage).toContainText('bookshelves');
        await expect(errorMessage).toContainText('そのまま残っています');
    });

    test('取り込めなかったときは、蔵書を表示しない', async ({ page }) => {
        await openExpectingStartupError(page, { [STORAGE_KEYS.library]: BROKEN_LIBRARY_TEXT });

        await expect(page.locator('#bookshelf .book-item')).toHaveCount(0);
        await expect(page.locator('#total-books')).toHaveText('-');
    });
});

/**
 * 取り込みが失敗する場面。
 * @type {{name: string, browserItems: Object<string, string>, libraryJsonResponse: {status: number, body: string}|null}[]}
 */
const IMPORT_FAILURES = [
    {
        name: 'ブラウザに残っている蔵書が壊れている',
        browserItems: {
            [STORAGE_KEYS.library]: BROKEN_LIBRARY_TEXT,
            [STORAGE_KEYS.userData]: JSON.stringify(BROWSER_USER_DATA)
        },
        libraryJsonResponse: null
    },
    {
        name: 'ブラウザに残っているユーザーデータが壊れている',
        browserItems: {
            [STORAGE_KEYS.library]: JSON.stringify(BROWSER_LIBRARY),
            [STORAGE_KEYS.userData]: BROKEN_USER_DATA_TEXT
        },
        libraryJsonResponse: null
    },
    {
        name: 'ブラウザに残っていない蔵書を補う library.json が読めない',
        browserItems: { [STORAGE_KEYS.userData]: JSON.stringify(BROWSER_USER_DATA) },
        libraryJsonResponse: { status: 500, body: '' }
    },
    {
        name: 'ブラウザにデータがなく、library.json が読めない',
        browserItems: {},
        libraryJsonResponse: { status: 200, body: '{"books": ' }
    },
    {
        name: 'サーバーが取り込みを断る',
        browserItems: {
            [STORAGE_KEYS.library]: JSON.stringify(BROWSER_LIBRARY),
            [STORAGE_KEYS.userData]: JSON.stringify({ ...BROWSER_USER_DATA, bookshelves: [{ name: 'ID のない本棚', books: [] }] })
        },
        libraryJsonResponse: null
    }
];

test.describe('取り込みに失敗したとき（R-移行-3）', () => {
    for (const { name, browserItems, libraryJsonResponse } of IMPORT_FAILURES) {
        test(`${name}とき、データベースは取り込み前のままである`, async ({ page }) => {
            if (libraryJsonResponse !== null) {
                await serveLibraryJsonResponse(page, libraryJsonResponse);
            }

            await openExpectingStartupError(page, browserItems);

            expect(await readDatabaseInitialized(page)).toBe(false);
        });

        test(`${name}とき、ブラウザに残っているデータは変わらない`, async ({ page }) => {
            if (libraryJsonResponse !== null) {
                await serveLibraryJsonResponse(page, libraryJsonResponse);
            }

            await openExpectingStartupError(page, browserItems);

            expect(await readBrowserStorage(page)).toEqual(browserItems);
        });
    }

    test('失敗の原因を直して開き直すと、取り込める', async ({ page }) => {
        await openExpectingStartupError(page, {
            [STORAGE_KEYS.library]: BROKEN_LIBRARY_TEXT,
            [STORAGE_KEYS.userData]: JSON.stringify(BROWSER_USER_DATA)
        });

        await page.evaluate(
            ([key, value]) => localStorage.setItem(key, value), [STORAGE_KEYS.library, JSON.stringify(BROWSER_LIBRARY)]
        );
        await page.reload();
        await waitForBookshelf(page, BROWSER_LIBRARY.books.length);

        expect(await readDatabaseContent(page)).toEqual({ titles: BROWSER_BOOK_TITLES, notes: BROWSER_USER_DATA.notes });
    });
});

test.describe('データベースが取り込み済みのとき', () => {
    test.beforeEach(async ({ page }) => {
        await openWithBrowserData(page, {}, FIXTURE_BOOK_COUNT);
    });

    test('開き直しても library.json を読まず、データベースの蔵書で起動する', async ({ page }) => {
        let libraryFileRequestCount = 0;
        await page.route('**/data/library.json', route => {
            libraryFileRequestCount += 1;
            return route.fulfill({ status: 500, body: '' });
        });

        await page.reload();
        await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

        expect(libraryFileRequestCount).toBe(0);
    });

    test('ブラウザに残っているデータが壊れていても読まず、データベースの蔵書で起動する', async ({ page }) => {
        await seedBrowserStorage(page, { [STORAGE_KEYS.library]: BROKEN_LIBRARY_TEXT });

        await page.goto('/');
        await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

        await expect(page.locator('.error-message')).toHaveCount(0);
    });

    test('ブラウザにデータが残っていても、データベースの蔵書とメモは変わらない', async ({ page }) => {
        const storedBeforeOpen = await readStoredData(page);
        await seedBrowserStorage(page, {
            [STORAGE_KEYS.library]: JSON.stringify(BROWSER_LIBRARY),
            [STORAGE_KEYS.userData]: JSON.stringify(BROWSER_USER_DATA)
        });

        await page.goto('/');
        await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

        expect(await readStoredData(page)).toEqual(storedBeforeOpen);
    });

    test('保存に失敗したら、理由を知らせて、画面の設定を変えない（R-保存-4）', async ({ page }) => {
        const messages = [];
        page.on('dialog', dialog => {
            messages.push(dialog.message());
            return dialog.accept();
        });
        await failLibrarySaves(page);

        await page.locator('#cover-size').selectOption('large');

        await expect.poll(() => messages).toHaveLength(1);
        expect(messages[0]).toContain(SAVE_FAILURE_MESSAGE);
        expect(messages[0]).toContain('画面には反映していません');
        expect((await readAppData(page)).settings.coverSize).toBe('medium');
        await expect(page.locator('#bookshelf')).not.toHaveClass(/size-large/);
    });

    test('config.json を取得できなければ、起動を止めて、どのファイルかを画面に出す', async ({ page }) => {
        await page.route('**/data/config.json', route => route.fulfill({ status: 404, body: '' }));

        await page.reload();

        await expect(page.locator('.error-message')).toContainText('data/config.json を取得できませんでした');
    });

    test('config.json の設定の値が不正なら、起動を止めて、どの項目かを画面に出す', async ({ page }) => {
        await page.route('**/data/config.json', route => route.fulfill({ json: { coverSize: 'huge' } }));

        await page.reload();

        await expect(page.locator('.error-message')).toContainText('設定 coverSize の値（"huge"）が不正です');
    });

    test('データベースに保存されている設定の値が不正なら、起動を止めて、どの項目かを画面に出す', async ({ page }) => {
        // config.json の値は保存されている設定より優先されるので、同じ項目を config.json が上書きしないようにする
        await page.route('**/data/config.json', route => route.fulfill({ json: {} }));
        await writeStoredUserData(page, { settings: { sortDirection: 'up' } });

        await page.reload();

        await expect(page.locator('.error-message')).toContainText('設定 sortDirection の値（"up"）が不正です');
    });

    test('データベースに保存されているユーザーデータの項目の形が不正なら、起動を止めて、どの項目かを画面に出す', async ({ page }) => {
        await writeStoredUserData(page, { bookOrder: [] });

        await page.reload();

        await expect(page.locator('.error-message')).toContainText('ユーザーデータの bookOrder が正しい形ではありません');
    });
});
