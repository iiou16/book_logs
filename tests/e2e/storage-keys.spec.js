// @ts-check
// アプリ名が Virtual Bookshelf だったころのキーでブラウザに残っているデータを、データベースへ取り込めるかを確かめる E2E テスト
const { test, expect } = require('./app-test');
const {
    STORAGE_KEYS, serveFixtureData, waitForBookshelf, readStoredData, seedBrowserStorage, readBrowserStorage
} = require('./fixture-data');

const LEGACY_LIBRARY_KEY = 'virtualBookshelf_library';
const LEGACY_USER_DATA_KEY = 'virtualBookshelf_userData';

/** 蔵書とユーザーデータを読む API の場所。データベースが取り込み前かどうかを確かめるのに使う */
const LIBRARY_API_PATH = 'api/library';

/** 旧いキーに入れておく蔵書。テスト用の library.json（11 冊）と冊数を変えて、どちらを取り込んだか見分ける */
const LEGACY_LIBRARY = {
    books: [
        { bookId: 'L000000001', title: '引き継ぎ物語 1', authors: '著者L', acquiredTime: 1700000000000, readStatus: 'READ', productImage: '', source: 'manual_add', addedDate: 1700000000000 },
        { bookId: 'L000000002', title: '引き継ぎ物語 外伝', authors: '著者L', acquiredTime: 1700000000000, readStatus: 'UNKNOWN', productImage: '', source: 'manual_add', addedDate: 1700000000000 }
    ],
    metadata: { totalBooks: 2, manuallyAdded: 2, importedFromKindle: 0, lastImportDate: null }
};

/** 旧いキーに入れておくユーザーデータ。メモと手動のシリーズ設定が取り込まれることを確かめる */
const LEGACY_USER_DATA = {
    exportDate: '2026-11-01T00:00:00.000Z',
    bookshelves: [],
    notes: { L000000001: { memo: '旧いキーで書いたメモ' } },
    settings: {},
    bookOrder: {},
    seriesOverrides: {
        L000000002: { seriesName: '引き継ぎ物語', volumeNumber: 0 }
    },
    stats: { totalBooks: 2, notesCount: 1 },
    version: '2.0'
};

/** 旧いキーだけにデータがあるブラウザの中身 */
const LEGACY_ONLY_ITEMS = {
    [LEGACY_LIBRARY_KEY]: JSON.stringify(LEGACY_LIBRARY),
    [LEGACY_USER_DATA_KEY]: JSON.stringify(LEGACY_USER_DATA)
};

/** 旧いキーと今のキーの両方に、ユーザーデータがあるブラウザの中身 */
const CONFLICTING_ITEMS = {
    [LEGACY_USER_DATA_KEY]: JSON.stringify(LEGACY_USER_DATA),
    [STORAGE_KEYS.userData]: JSON.stringify({ ...LEGACY_USER_DATA, notes: {} })
};

/**
 * 旧いキーだけにデータがあるブラウザでアプリを開き、起動が終わるまで待つ。
 * @param {import('@playwright/test').Page} page
 */
async function openWithLegacyKeys(page) {
    await seedBrowserStorage(page, LEGACY_ONLY_ITEMS);
    await page.goto('/');
    await waitForBookshelf(page, LEGACY_LIBRARY.books.length);
}

/**
 * 旧いキーと今のキーの両方にデータがあるブラウザでアプリを開き、起動に失敗したことが画面に出るまで待つ。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<import('@playwright/test').Locator>} 失敗の理由の表示
 */
async function openWithConflictingKeys(page) {
    await seedBrowserStorage(page, CONFLICTING_ITEMS);
    await page.goto('/');
    const errorMessage = page.locator('.error-message');
    await expect(errorMessage).toBeVisible();
    return errorMessage;
}

test.beforeEach(async ({ page }) => {
    await serveFixtureData(page);
});

test.describe('旧いキーだけにデータがあるとき（R-移行-5）', () => {
    test('蔵書・メモ・シリーズ設定を、データベースに取り込む', async ({ page }) => {
        await openWithLegacyKeys(page);

        const { library, userData } = await readStoredData(page);
        expect({
            titles: library.books.map(book => book.title).sort(),
            notes: userData.notes,
            seriesOverrides: userData.seriesOverrides
        }).toEqual({
            titles: ['引き継ぎ物語 1', '引き継ぎ物語 外伝'],
            notes: LEGACY_USER_DATA.notes,
            seriesOverrides: LEGACY_USER_DATA.seriesOverrides
        });
    });

    test('取り込んだデータは、今のキーに移して、ブラウザに残す', async ({ page }) => {
        await openWithLegacyKeys(page);

        const { [STORAGE_KEYS.importedToDatabaseAt]: importedAt, ...dataItems } = await readBrowserStorage(page);
        expect(dataItems).toEqual({
            [STORAGE_KEYS.library]: LEGACY_ONLY_ITEMS[LEGACY_LIBRARY_KEY],
            [STORAGE_KEYS.userData]: LEGACY_ONLY_ITEMS[LEGACY_USER_DATA_KEY]
        });
        expect(importedAt).toEqual(expect.any(String));
    });

    test('取り込んだ後に開き直すと、取り込んだデータで起動し、取り込んでいないデータの知らせは出ない', async ({ page }) => {
        await openWithLegacyKeys(page);

        await page.reload();
        await waitForBookshelf(page, LEGACY_LIBRARY.books.length);

        // 2 冊は、取り込んだ手動のシリーズ設定で 1 つのシリーズにまとまって出る
        await expect(page.locator('.series-item', { hasText: '引き継ぎ物語' })).toHaveCount(1);
        await expect(page.locator('.error-message')).toHaveCount(0);
        await expect(page.locator('#legacy-data-notice')).toBeHidden();
    });
});

test.describe('旧いキーと今のキーの両方にデータがあるとき', () => {
    test('蔵書を読み込まずに止まる', async ({ page }) => {
        await openWithConflictingKeys(page);

        await expect(page.locator('#bookshelf .book-item')).toHaveCount(0);
        await expect(page.locator('#total-books')).toHaveText('-');
    });

    test('どのキーかと、直し方を画面に出す', async ({ page }) => {
        const errorMessage = await openWithConflictingKeys(page);

        await expect(errorMessage).toContainText(`「${LEGACY_USER_DATA_KEY}」と「${STORAGE_KEYS.userData}」`);
        await expect(errorMessage).toContainText('どちらを残すか決めて');
    });

    test('どちらのキーのデータも変えない', async ({ page }) => {
        await openWithConflictingKeys(page);

        expect(await readBrowserStorage(page)).toEqual(CONFLICTING_ITEMS);
    });

    test('データベースは取り込み前のままである', async ({ page }) => {
        await openWithConflictingKeys(page);

        const response = await page.request.get(LIBRARY_API_PATH);
        expect((await response.json()).initialized).toBe(false);
    });
});
