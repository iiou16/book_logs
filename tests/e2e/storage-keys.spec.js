// @ts-check
// アプリ名が Virtual Bookshelf だったころのキーで保存されたデータを、起動時に引き継げるかを確かめる E2E テスト
const { test, expect } = require('@playwright/test');
const { FIXTURE_BOOK_COUNT, serveFixtureData, waitForBookshelf } = require('./fixture-data');

const LEGACY_LIBRARY_KEY = 'virtualBookshelf_library';
const LEGACY_USER_DATA_KEY = 'virtualBookshelf_userData';
const LIBRARY_KEY = 'bookLog_library';
const USER_DATA_KEY = 'bookLog_userData';

/** 旧いキーに入れておく蔵書。テスト用の library.json（11 冊）と冊数を変えて、どちらを読んだか見分ける */
const LEGACY_LIBRARY = {
    books: [
        { bookId: 'L000000001', title: '引き継ぎ物語 1', authors: '著者L', acquiredTime: 1700000000000, readStatus: 'READ', productImage: '', source: 'manual_add', addedDate: 1700000000000 },
        { bookId: 'L000000002', title: '引き継ぎ物語 外伝', authors: '著者L', acquiredTime: 1700000000000, readStatus: 'UNKNOWN', productImage: '', source: 'manual_add', addedDate: 1700000000000 }
    ],
    metadata: { totalBooks: 2, manuallyAdded: 2, importedFromKindle: 0, lastImportDate: null }
};

/** 旧いキーに入れておくユーザーデータ。メモと手動のシリーズ設定が引き継がれることを確かめる */
const LEGACY_USER_DATA = {
    exportDate: '2026-11-01T00:00:00.000Z',
    bookshelves: [],
    notes: { L000000001: { memo: '旧いキーで書いたメモ', rating: 4 } },
    settings: {},
    bookOrder: {},
    seriesOverrides: {
        L000000002: { seriesName: '引き継ぎ物語', volumeNumber: 0 }
    },
    stats: { totalBooks: 2, notesCount: 1 },
    version: '2.0'
};

/**
 * localStorage を指定した中身だけにして、ページを開き直す。
 * @param {import('@playwright/test').Page} page
 * @param {Object<string, unknown>} items - 保存するキーと値（JSON にして入れる）
 */
async function reloadWithStoredItems(page, items) {
    await page.evaluate(storedItems => {
        localStorage.clear();
        Object.entries(storedItems).forEach(([key, value]) => localStorage.setItem(key, JSON.stringify(value)));
    }, items);
    await page.reload();
}

/**
 * localStorage に今あるキーを、名前の順で返す。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<string[]>}
 */
async function readStoredKeys(page) {
    return page.evaluate(() => Object.keys(localStorage).sort());
}

test.beforeEach(async ({ page }) => {
    await serveFixtureData(page);
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
});

test('旧いキーだけにデータがあれば、蔵書・メモ・シリーズ設定を引き継ぎ、旧いキーを消す', async ({ page }) => {
    await reloadWithStoredItems(page, {
        [LEGACY_LIBRARY_KEY]: LEGACY_LIBRARY,
        [LEGACY_USER_DATA_KEY]: LEGACY_USER_DATA
    });
    await waitForBookshelf(page, LEGACY_LIBRARY.books.length);

    const loaded = await page.evaluate(() => ({
        titles: window.bookshelf.books.map(book => book.title).sort(),
        memo: window.bookshelf.userData.notes.L000000001.memo,
        seriesOverrides: window.bookshelf.userData.seriesOverrides
    }));
    expect(loaded).toEqual({
        titles: ['引き継ぎ物語 1', '引き継ぎ物語 外伝'],
        memo: '旧いキーで書いたメモ',
        seriesOverrides: LEGACY_USER_DATA.seriesOverrides
    });
    expect(await readStoredKeys(page)).toEqual([LIBRARY_KEY, USER_DATA_KEY]);
});

test('引き継いだあとに開き直しても、引き継いだデータで起動する', async ({ page }) => {
    await reloadWithStoredItems(page, {
        [LEGACY_LIBRARY_KEY]: LEGACY_LIBRARY,
        [LEGACY_USER_DATA_KEY]: LEGACY_USER_DATA
    });
    await waitForBookshelf(page, LEGACY_LIBRARY.books.length);

    await page.reload();
    await waitForBookshelf(page, LEGACY_LIBRARY.books.length);

    const memo = await page.evaluate(() => window.bookshelf.userData.notes.L000000001.memo);
    expect(memo).toBe('旧いキーで書いたメモ');
    await expect(page.locator('.error-message')).toHaveCount(0);
});

test('旧いキーと今のキーの両方にデータがあれば、蔵書を読み込まずに止まる', async ({ page }) => {
    await reloadWithStoredItems(page, {
        [LEGACY_USER_DATA_KEY]: LEGACY_USER_DATA,
        [USER_DATA_KEY]: { ...LEGACY_USER_DATA, notes: {} }
    });
    await expect(page.locator('.error-message')).toBeVisible();

    const loadedBookCount = await page.evaluate(() => window.bookshelf.books.length);

    expect(loadedBookCount).toBe(0);
});

test('旧いキーと今のキーの両方にデータがあれば、直し方を画面に出し、どちらのデータも変えない', async ({ page }) => {
    const storedItems = {
        [LEGACY_USER_DATA_KEY]: LEGACY_USER_DATA,
        [USER_DATA_KEY]: { ...LEGACY_USER_DATA, notes: {} }
    };
    await reloadWithStoredItems(page, storedItems);

    await expect(page.locator('.error-message')).toContainText(
        `「${LEGACY_USER_DATA_KEY}」と「${USER_DATA_KEY}」`
    );
    const storedValues = await page.evaluate(
        keys => keys.map(key => JSON.parse(localStorage.getItem(key) ?? 'null')),
        [LEGACY_USER_DATA_KEY, USER_DATA_KEY]
    );
    expect(storedValues).toEqual([storedItems[LEGACY_USER_DATA_KEY], storedItems[USER_DATA_KEY]]);
});
