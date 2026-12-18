// @ts-check
// 蔵書ファイル（library.json）の読み込み・エクスポート・「サーバーデータを適用」で、データが失われないかを確かめる E2E テスト
const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const {
    FIXTURE_BOOK_COUNT, FIXTURE_LIBRARY_PATH, serveFixtureData, waitForBookshelf,
    serveLibraryJson, exportLibrary, reloadFromLibraryJson
} = require('./fixture-data');

const NOTED_BOOK_ID = 'B000000006';
const SHELF = {
    id: 'bookshelf_1700000000000',
    name: 'お気に入り',
    emoji: '⭐',
    description: 'よく読み返す本',
    isPublic: false,
    books: ['B000000006', 'B000000001'],
    createdAt: '2026-01-01T00:00:00.000Z'
};

/**
 * テスト用の library.json に、メモ・星評価・本棚・並び順を足したデータを返す。
 * @returns {any}
 */
function createLibraryWithUserData() {
    const library = JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8'));
    library.books[NOTED_BOOK_ID].memo = '読み返したい';
    library.books[NOTED_BOOK_ID].rating = 4;
    library.bookshelves = [SHELF];
    library.bookOrder = { [SHELF.id]: ['B000000001', 'B000000006'] };
    return library;
}

/**
 * アプリが今持っているユーザーデータのうち、蔵書ファイルで運ぶ項目を返す。
 * @param {import('@playwright/test').Page} page
 */
async function readUserData(page) {
    return page.evaluate(() => {
        const { notes, bookshelves, bookOrder, seriesOverrides } = window.bookshelf.userData;
        return { notes, bookshelves, bookOrder, seriesOverrides };
    });
}

/**
 * 「🔄 サーバーデータを適用」を押し、確認と結果の通知を閉じる。出た通知の文面を返す。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<string>} 確認の次に出た通知（適用の結果）の文面
 */
async function applyServerData(page) {
    const messages = [];
    const resultShown = new Promise(resolve => {
        page.on('dialog', async dialog => {
            messages.push(dialog.message());
            await dialog.accept();
            if (dialog.type() === 'alert') {
                resolve(undefined);
            }
        });
    });
    await page.locator('#sync-from-server').click();
    await resultShown;
    return messages[messages.length - 1];
}

test.beforeEach(async ({ page }) => {
    await serveFixtureData(page);
});

test('library.json のメモ・星評価・本棚・並び順・シリーズ設定を、起動時に読み込む', async ({ page }) => {
    const library = createLibraryWithUserData();
    await serveLibraryJson(page, library);

    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

    expect(await readUserData(page)).toEqual({
        notes: { [NOTED_BOOK_ID]: { memo: '読み返したい', rating: 4 } },
        bookshelves: [SHELF],
        bookOrder: library.bookOrder,
        seriesOverrides: library.seriesOverrides
    });
});

test('エクスポートした library.json から復元すると、メモ・星評価・本棚・並び順・シリーズ設定が元に戻る', async ({ page }) => {
    await serveLibraryJson(page, createLibraryWithUserData());
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
    const before = await readUserData(page);
    page.on('dialog', dialog => dialog.accept());
    const exported = await exportLibrary(page);
    await serveLibraryJson(page, exported);

    await reloadFromLibraryJson(page, FIXTURE_BOOK_COUNT);

    expect(await readUserData(page)).toEqual(before);
    expect(Object.keys(exported.books)).toHaveLength(FIXTURE_BOOK_COUNT);
});

test('エクスポートした library.json は、本のデータを README の形式で持つ', async ({ page }) => {
    await serveLibraryJson(page, createLibraryWithUserData());
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
    page.on('dialog', dialog => dialog.accept());

    const exported = await exportLibrary(page);

    expect(exported.books[NOTED_BOOK_ID]).toEqual({
        title: '単発の本',
        authors: '著者A',
        acquiredTime: 1700000000000,
        readStatus: 'READ',
        productImage: '',
        source: 'manual_add',
        addedDate: 1700000000000,
        memo: '読み返したい',
        rating: 4
    });
    expect(exported.stats).toEqual({ totalBooks: FIXTURE_BOOK_COUNT, notesCount: 1 });
    expect(exported.version).toBe('2.0');
    expect(exported.settings).not.toHaveProperty('affiliateId');
});

test('「サーバーデータを適用」で、蔵書とメモ・星評価・本棚が library.json の内容に置き換わり、開き直しても残る', async ({ page }) => {
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
    const library = createLibraryWithUserData();
    delete library.books.B000000011;
    await serveLibraryJson(page, library);

    const resultMessage = await applyServerData(page);

    expect(resultMessage).toContain('サーバーデータを適用しました');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT - 1);
    const expected = {
        notes: { [NOTED_BOOK_ID]: { memo: '読み返したい', rating: 4 } },
        bookshelves: [SHELF],
        bookOrder: library.bookOrder,
        seriesOverrides: library.seriesOverrides
    };
    expect(await readUserData(page)).toEqual(expected);
    await page.reload();
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT - 1);
    expect(await readUserData(page)).toEqual(expected);
});

test('books のない library.json は適用せず、理由を出して今の蔵書を保つ', async ({ page }) => {
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
    await serveLibraryJson(page, { bookshelves: [SHELF] });

    const resultMessage = await applyServerData(page);

    expect(resultMessage).toContain('サーバーデータの適用に失敗しました');
    expect(resultMessage).toContain('books');
    expect(await page.evaluate(() => window.bookshelf.books.length)).toBe(FIXTURE_BOOK_COUNT);
    expect((await readUserData(page)).bookshelves).toEqual([]);
});
