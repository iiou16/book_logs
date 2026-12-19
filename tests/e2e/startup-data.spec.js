// @ts-check
// 起動時に、ブラウザの保存データ（localStorage）と data/library.json のどちらから何を読むかを確かめる E2E テスト
const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const {
    FIXTURE_BOOK_COUNT, FIXTURE_LIBRARY_PATH, serveFixtureData, waitForBookshelf, serveLibraryJson,
    readAppData, readStoredUserData
} = require('./fixture-data');

const LIBRARY_KEY = 'bookLog_library';
const USER_DATA_KEY = 'bookLog_userData';

/** ブラウザに保存しておく蔵書。テスト用の library.json（11 冊）と冊数を変えて、どちらを読んだか見分ける */
const STORED_LIBRARY = {
    books: [
        { bookId: 'S000000001', title: 'りんごの本', authors: '著者S', acquiredTime: 1700000000000, readStatus: 'READ', productImage: '', source: 'manual_add', addedDate: 1700000000000 },
        { bookId: 'S000000002', title: 'みかんの本', authors: '著者S', acquiredTime: 1700000000000, readStatus: 'READ', productImage: '', source: 'manual_add', addedDate: 1700000000000 }
    ],
    metadata: { totalBooks: 2, manuallyAdded: 2, importedFromKindle: 0, lastImportDate: null }
};

/** ブラウザに保存しておくユーザーデータ */
const STORED_USER_DATA = {
    exportDate: '2026-11-01T00:00:00.000Z',
    bookshelves: [],
    notes: { S000000001: { memo: '保存済みのメモ', rating: 3 } },
    settings: {},
    bookOrder: {},
    seriesOverrides: {},
    stats: { totalBooks: 2, notesCount: 1 },
    version: '2.0'
};

/**
 * localStorage を指定した中身だけにする。値は文字列のまま入れる。
 * @param {import('@playwright/test').Page} page
 * @param {Object<string, string>} items - 保存するキーと、保存する文字列
 */
async function replaceStoredItems(page, items) {
    await page.evaluate(storedItems => {
        localStorage.clear();
        Object.entries(storedItems).forEach(([key, value]) => localStorage.setItem(key, value));
    }, items);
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
 * アプリが今持っている本のタイトルと、メモを返す。
 * 蔵書にない本のメモは画面にもエクスポートにも出ないので、設定を変えて保存させ、保存されたメモを読む。
 * @param {import('@playwright/test').Page} page
 */
async function readLoadedData(page) {
    const { books } = await readAppData(page);
    // 今の値と同じ値を選ぶと保存されないので、違う値を選べることを先に確かめる
    await expect(page.locator('#cover-size')).not.toHaveValue('large');
    await page.locator('#cover-size').selectOption('large');
    await expect.poll(async () => (await readStoredUserData(page))?.settings.coverSize).toBe('large');
    const { notes } = await readStoredUserData(page);
    return { titles: Object.values(books).map(book => book.title).sort(), notes };
}

/** メモを 1 つ持つ、テスト用の library.json の中身 */
function createLibraryWithNote() {
    const library = JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8'));
    library.books.B000000006.memo = 'ファイルのメモ';
    return library;
}

test.beforeEach(async ({ page }) => {
    await serveFixtureData(page);
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
});

test('ブラウザに蔵書もユーザーデータも保存されていれば、library.json を使わずに保存データで起動する', async ({ page }) => {
    await replaceStoredItems(page, {
        [LIBRARY_KEY]: JSON.stringify(STORED_LIBRARY),
        [USER_DATA_KEY]: JSON.stringify(STORED_USER_DATA)
    });
    await serveLibraryJson(page, createLibraryWithNote());

    await page.reload();
    await waitForBookshelf(page, STORED_LIBRARY.books.length);

    expect(await readLoadedData(page)).toEqual({
        titles: ['みかんの本', 'りんごの本'],
        notes: STORED_USER_DATA.notes
    });
});

test('ブラウザに何も保存されていなければ、蔵書もメモも library.json から読む', async ({ page }) => {
    await replaceStoredItems(page, {});
    await serveLibraryJson(page, createLibraryWithNote());

    await page.reload();
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

    expect((await readLoadedData(page)).notes).toEqual({ B000000006: { memo: 'ファイルのメモ', rating: 0 } });
});

test('ブラウザに蔵書だけが保存されていれば、蔵書は保存データから、メモは library.json から読む', async ({ page }) => {
    await replaceStoredItems(page, { [LIBRARY_KEY]: JSON.stringify(STORED_LIBRARY) });
    await serveLibraryJson(page, createLibraryWithNote());

    await page.reload();
    await waitForBookshelf(page, STORED_LIBRARY.books.length);

    expect(await readLoadedData(page)).toEqual({
        titles: ['みかんの本', 'りんごの本'],
        notes: { B000000006: { memo: 'ファイルのメモ', rating: 0 } }
    });
});

test('ブラウザにユーザーデータだけが保存されていれば、蔵書は library.json から、メモは保存データから読む', async ({ page }) => {
    await replaceStoredItems(page, { [USER_DATA_KEY]: JSON.stringify(STORED_USER_DATA) });
    await serveLibraryJson(page, createLibraryWithNote());

    await page.reload();
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

    expect((await readLoadedData(page)).notes).toEqual(STORED_USER_DATA.notes);
});

test('ブラウザに何も保存されておらず library.json もなければ、空の蔵書で起動する', async ({ page }) => {
    await replaceStoredItems(page, {});
    await serveLibraryJsonResponse(page, { status: 404, body: '' });

    await page.reload();
    await waitForBookshelf(page, 0);

    expect(await readLoadedData(page)).toEqual({ titles: [], notes: {} });
    await expect(page.locator('.error-message')).toHaveCount(0);
});

test('ブラウザに何も保存されておらず library.json が空のファイルなら、空の蔵書で起動する', async ({ page }) => {
    await replaceStoredItems(page, {});
    await serveLibraryJsonResponse(page, { status: 200, body: '' });

    await page.reload();
    await waitForBookshelf(page, 0);

    expect(await readLoadedData(page)).toEqual({ titles: [], notes: {} });
    await expect(page.locator('.error-message')).toHaveCount(0);
});

test('メモや本棚が蔵書にない本を指していても、起動して蔵書を表示する', async ({ page }) => {
    await replaceStoredItems(page, {
        [LIBRARY_KEY]: JSON.stringify(STORED_LIBRARY),
        [USER_DATA_KEY]: JSON.stringify({
            ...STORED_USER_DATA,
            notes: { GONE000001: { memo: 'もうない本のメモ', rating: 5 } },
            bookshelves: [{ id: 'bookshelf_1', name: '棚', emoji: '📚', description: '', isPublic: false, books: ['GONE000001', 'S000000001'], createdAt: '2026-01-01T00:00:00.000Z' }],
            bookOrder: { all: ['GONE000001', 'S000000002', 'S000000001'] },
            seriesOverrides: { GONE000001: { excluded: true } }
        })
    });

    await page.reload();
    await waitForBookshelf(page, STORED_LIBRARY.books.length);

    await expect(page.locator('.book-item')).toHaveCount(STORED_LIBRARY.books.length);
    expect((await readLoadedData(page)).notes).toEqual({ GONE000001: { memo: 'もうない本のメモ', rating: 5 } });
});

test('ブラウザに保存した蔵書が壊れていれば、library.json に置き換えずに、理由を画面に出して保存データを保つ', async ({ page }) => {
    const brokenLibrary = '{"books": [';
    await replaceStoredItems(page, { [LIBRARY_KEY]: brokenLibrary, [USER_DATA_KEY]: JSON.stringify(STORED_USER_DATA) });

    await page.reload();

    await expect(page.locator('.error-message')).toContainText('ブラウザに保存されている蔵書');
    await expect(page.locator('.error-message')).toContainText(LIBRARY_KEY);
    await expect(page.locator('.error-message')).toContainText('キーを削除し、ページを再読み込みしてください');
    expect(await page.evaluate(key => localStorage.getItem(key), LIBRARY_KEY)).toBe(brokenLibrary);
});

test('ブラウザに保存したユーザーデータが壊れていれば、どのデータかを画面に出して保存データを保つ', async ({ page }) => {
    const brokenUserData = '{"notes": ';
    await replaceStoredItems(page, { [LIBRARY_KEY]: JSON.stringify(STORED_LIBRARY), [USER_DATA_KEY]: brokenUserData });

    await page.reload();

    await expect(page.locator('.error-message')).toContainText('ブラウザに保存されているユーザーデータ');
    await expect(page.locator('.error-message')).toContainText(USER_DATA_KEY);
    expect(await page.evaluate(key => localStorage.getItem(key), USER_DATA_KEY)).toBe(brokenUserData);
});

test('library.json が JSON として読めなければ、空の蔵書で始めずに、理由を画面に出す', async ({ page }) => {
    await replaceStoredItems(page, {});
    await serveLibraryJsonResponse(page, { status: 200, body: '{"books": ' });

    await page.reload();

    await expect(page.locator('.error-message')).toContainText('data/library.json が JSON として読めません');
});

test('library.json の取得にサーバーが失敗を返したら、空の蔵書で始めずに、理由を画面に出す', async ({ page }) => {
    await replaceStoredItems(page, {});
    await serveLibraryJsonResponse(page, { status: 500, body: '' });

    await page.reload();

    await expect(page.locator('.error-message')).toContainText('data/library.json を取得できませんでした');
});

test('起動に失敗したあとは、ブラウザの保存データを書き換えない', async ({ page }) => {
    await replaceStoredItems(page, {});
    await serveLibraryJsonResponse(page, { status: 500, body: '' });

    await page.reload();
    await expect(page.locator('.error-message')).toBeVisible();

    expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
});

test('ブラウザへの保存に失敗したら、保存できなかったことを知らせる', async ({ page }) => {
    const messages = [];
    page.on('dialog', dialog => {
        messages.push(dialog.message());
        return dialog.accept();
    });
    await page.evaluate(() => {
        Storage.prototype.setItem = () => {
            throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        };
    });

    await page.locator('#cover-size').selectOption('large');

    await expect.poll(() => messages).toHaveLength(1);
    expect(messages[0]).toContain('ユーザーデータをブラウザに保存できませんでした');
    expect(messages[0]).toContain('保存されていません');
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

test('保存されている設定の値が不正なら、起動を止めて、どの項目かを画面に出す', async ({ page }) => {
    await page.route('**/data/config.json', route => route.fulfill({ json: {} }));
    await replaceStoredItems(page, {
        [LIBRARY_KEY]: JSON.stringify(STORED_LIBRARY),
        [USER_DATA_KEY]: JSON.stringify({ ...STORED_USER_DATA, settings: { sortDirection: 'up' } })
    });

    await page.reload();

    await expect(page.locator('.error-message')).toContainText('設定 sortDirection の値（"up"）が不正です');
});

test('保存されているユーザーデータの項目の形が不正なら、起動を止めて、どの項目かを画面に出す', async ({ page }) => {
    await replaceStoredItems(page, {
        [LIBRARY_KEY]: JSON.stringify(STORED_LIBRARY),
        [USER_DATA_KEY]: JSON.stringify({ ...STORED_USER_DATA, notes: [] })
    });

    await page.reload();

    await expect(page.locator('.error-message')).toContainText('ユーザーデータの notes が正しい形ではありません');
});
