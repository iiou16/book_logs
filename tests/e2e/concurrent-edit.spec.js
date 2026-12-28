// @ts-check
// 2 つのタブで同じデータベースを開いているときに、片方の変更が、もう片方の古い内容で上書きされないことを確かめる E2E テスト
const { test, expect } = require('./app-test');
const { FIXTURE_BOOK_COUNT, serveFixtureData, waitForBookshelf, readStoredUserData } = require('./fixture-data');

const BOOK_ID = 'B000000006';
const OTHER_BOOK_ID = 'B000000007';
const FIRST_TAB_MEMO = '先に書いたタブのメモ';
const STALE_TAB_MEMO = '古い内容のままのタブのメモ';

/**
 * アプリを開き、起動が終わるまで待つ。出た通知の文面を、返した配列に足していく。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<string[]>} このタブで出た通知の文面
 */
async function openApp(page) {
    /** @type {string[]} */
    const dialogMessages = [];
    page.on('dialog', async dialog => {
        dialogMessages.push(dialog.message());
        await dialog.accept();
    });
    await serveFixtureData(page);
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
    return dialogMessages;
}

/**
 * 一覧のカードから本の詳細を開き、メモを書いて、欄から離れる。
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
}

test.describe('ほかのタブが先に書き換えたデータベースへ、古い内容のタブから保存しようとしたとき', () => {
    /** @type {import('@playwright/test').Page} */
    let staleTab;
    /** @type {string[]} */
    let staleTabMessages;

    test.beforeEach(async ({ page, context }) => {
        // 2 つのタブが同じ内容を読んだ後で、片方だけが書き換える
        staleTab = await context.newPage();
        staleTabMessages = await openApp(staleTab);
        await openApp(page);
        await writeMemo(page, BOOK_ID, FIRST_TAB_MEMO);
        await expect.poll(async () => (await readStoredUserData(page)).notes[BOOK_ID]?.memo).toBe(FIRST_TAB_MEMO);
    });

    test('保存を断り、ほかで書き換えられたことと、再読み込みが要ることを知らせる', async () => {
        await writeMemo(staleTab, OTHER_BOOK_ID, STALE_TAB_MEMO);

        await expect.poll(() => staleTabMessages).toHaveLength(1);
        expect(staleTabMessages[0]).toContain('データベースに保存できませんでした');
        expect(staleTabMessages[0]).toContain('ほかのタブやブラウザで、データが書き換えられています');
        expect(staleTabMessages[0]).toContain('再読み込み');
    });

    test('先に書いたタブの変更は、データベースに残る', async ({ page }) => {
        await writeMemo(staleTab, OTHER_BOOK_ID, STALE_TAB_MEMO);
        await expect.poll(() => staleTabMessages).toHaveLength(1);

        const notes = (await readStoredUserData(page)).notes;
        expect(notes[BOOK_ID].memo).toBe(FIRST_TAB_MEMO);
        expect(notes[OTHER_BOOK_ID]).toBeUndefined();
    });

    test('読み込み直せば、先に書いたタブの変更を見たうえで、続けて保存できる', async ({ page }) => {
        await staleTab.reload();
        await waitForBookshelf(staleTab, FIXTURE_BOOK_COUNT);

        await writeMemo(staleTab, OTHER_BOOK_ID, STALE_TAB_MEMO);

        await expect.poll(async () => (await readStoredUserData(page)).notes[OTHER_BOOK_ID]?.memo).toBe(STALE_TAB_MEMO);
        expect((await readStoredUserData(page)).notes[BOOK_ID].memo).toBe(FIRST_TAB_MEMO);
        expect(staleTabMessages).toEqual([]);
    });
});
