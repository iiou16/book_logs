// @ts-check
// 「シリーズにまとめる」画面を、ブラウザで実際に操作して確かめる E2E テスト
const { test, expect } = require('@playwright/test');
const {
    FIXTURE_BOOK_COUNT, serveFixtureData, waitForBookshelf, readAppData, readStoredUserData
} = require('./fixture-data');

/**
 * 一覧の、指定した名前のシリーズのカード。
 * @param {import('@playwright/test').Page} page
 * @param {string} seriesName
 */
function seriesCard(page, seriesName) {
    return page.locator('#bookshelf .series-item')
        .filter({ has: page.locator('.book-title').getByText(seriesName, { exact: true }) });
}

/**
 * 一覧からシリーズの詳細を開いて、巻のタイトルを並び順に読み、詳細を閉じる。
 * @param {import('@playwright/test').Page} page
 * @param {string} seriesName
 * @returns {Promise<string[]>}
 */
async function readSeriesVolumeTitles(page, seriesName) {
    await seriesCard(page, seriesName).locator('.series-cover-link').click();
    const overlay = page.locator('.series-modal-overlay');
    await expect(overlay).toHaveClass(/active/);
    const titles = await overlay.locator('.series-volumes-list .book-title').allTextContents();
    await overlay.locator('.series-modal-close').click();
    await expect(overlay).toHaveCount(0);
    return titles;
}

/**
 * localStorage に保存された手動のシリーズ設定を返す。
 * @param {import('@playwright/test').Page} page
 */
async function readStoredSeriesOverrides(page) {
    return (await readStoredUserData(page)).seriesOverrides;
}

/**
 * アプリが今使っている（保存前を含む）手動のシリーズ設定を返す。
 * @param {import('@playwright/test').Page} page
 */
async function readCurrentSeriesOverrides(page) {
    return (await readAppData(page)).seriesOverrides;
}

/**
 * 「シリーズにまとめる」画面の、指定したタイトルの本の行。
 * @param {import('@playwright/test').Page} page
 * @param {string} title
 */
function editorRow(page, title) {
    return page.locator('.series-editor-row')
        .filter({ has: page.locator('.series-editor-row-title').getByText(title, { exact: true }) });
}

/**
 * サイドバーから「シリーズにまとめる」画面を開き、本を探す。
 * @param {import('@playwright/test').Page} page
 * @param {string} query - 「本を探す」に入れる語
 */
async function openSeriesEditorFromSidebar(page, query) {
    await page.locator('#open-series-editor').click();
    await page.locator('.series-editor-search').fill(query);
}

/**
 * 一覧の本にチェックを入れ、巻数を入れる。
 * @param {import('@playwright/test').Page} page
 * @param {string} title - 本のタイトル
 * @param {string} volume - 巻数欄に入れる値
 */
async function checkBookWithVolume(page, title, volume) {
    await editorRow(page, title).locator('.series-editor-check').check();
    await editorRow(page, title).locator('.series-editor-volume').fill(volume);
}

/**
 * シリーズのまとめ表示を ON にして、指定したシリーズの詳細から「シリーズを編集」を開く。
 * @param {import('@playwright/test').Page} page
 * @param {string} seriesName
 */
async function openSeriesEditorFromDetail(page, seriesName) {
    await page.locator('#series-grouping').check();
    await page.locator('.series-item')
        .filter({ has: page.locator('.book-title').getByText(seriesName, { exact: true }) })
        .locator('.series-cover-link')
        .click();
    await page.locator('.series-edit-button').click();
    await expect(page.locator('.series-editor-overlay')).toBeVisible();
}

/**
 * 開いている「シリーズにまとめる」画面で保存し、閉じるまで待つ。
 * @param {import('@playwright/test').Page} page
 */
async function saveSeriesEditor(page) {
    await page.locator('.series-editor-save').click();
    await expect(page.locator('.series-editor-overlay')).toHaveCount(0);
}

/** @type {string[]} */
let dialogMessages;
/** 確認ダイアログに OK で答えるか。キャンセルを確かめるテストだけ false にする */
let acceptsDialog;

test.beforeEach(async ({ page }) => {
    dialogMessages = [];
    acceptsDialog = true;
    page.on('dialog', dialog => {
        dialogMessages.push(dialog.message());
        return acceptsDialog ? dialog.accept() : dialog.dismiss();
    });
    await serveFixtureData(page);
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
});

test('サイドバーから開き、検索した本に巻数を付けて既存のシリーズに足せる', async ({ page }) => {
    await openSeriesEditorFromSidebar(page, '冒険譚');

    await expect(page.locator('.series-editor-name')).toHaveValue('冒険譚');
    await checkBookWithVolume(page, '冒険譚 完結編', '３');
    await saveSeriesEditor(page);

    expect(await readSeriesVolumeTitles(page, '冒険譚')).toEqual(['冒険譚 1', '冒険譚 2', '冒険譚 完結編']);
});

test('サイドバーから開くと、すでにシリーズに入っている本はチェックされていない', async ({ page }) => {
    await openSeriesEditorFromSidebar(page, '冒険譚');

    await expect(editorRow(page, '冒険譚 1').locator('.series-editor-check')).not.toBeChecked();
    await expect(editorRow(page, '冒険譚 2').locator('.series-editor-check')).not.toBeChecked();
});

test('巻数を入れずに保存するとエラーを出し、画面を閉じない', async ({ page }) => {
    await openSeriesEditorFromSidebar(page, '冒険譚');
    await editorRow(page, '冒険譚 完結編').locator('.series-editor-check').check();

    await page.locator('.series-editor-save').click();

    await expect(page.locator('.series-editor-overlay')).toBeVisible();
    expect(dialogMessages).toEqual(['📚 巻数を 0 以上の整数で入力してください: 冒険譚 完結編']);
});

test('本にチェックを入れた後に検索し直しても、シリーズ名とチェックした本は変わらない', async ({ page }) => {
    await openSeriesEditorFromSidebar(page, '冒険譚');
    await editorRow(page, '冒険譚 完結編').locator('.series-editor-check').check();

    await page.locator('.series-editor-search').fill('月');

    await expect(page.locator('.series-editor-name')).toHaveValue('冒険譚');
    await expect(editorRow(page, '冒険譚 完結編').locator('.series-editor-check')).toBeChecked();
    await expect(editorRow(page, '月の物語')).toBeVisible();
});

test('シリーズ詳細から開くと、そのシリーズの巻がチェックされている', async ({ page }) => {
    await openSeriesEditorFromDetail(page, '冒険譚');

    await expect(page.locator('.series-editor-name')).toHaveValue('冒険譚');
    await expect(editorRow(page, '冒険譚 1').locator('.series-editor-check')).toBeChecked();
    await expect(editorRow(page, '冒険譚 2').locator('.series-editor-check')).toBeChecked();
});

test('シリーズ詳細から開いてチェックを外した本は、再読み込みしても自動判定でシリーズに戻らない', async ({ page }) => {
    await openSeriesEditorFromDetail(page, '星座の本');
    await editorRow(page, '星座の本 2').locator('.series-editor-check').uncheck();
    await saveSeriesEditor(page);

    await page.reload();
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

    expect(await readSeriesVolumeTitles(page, '星座の本')).toEqual(['星座の本 1', '星座の本 3']);
    expect((await readStoredSeriesOverrides(page)).B000000012).toEqual({ excluded: true });
});

test('新しいシリーズを作ると、再読み込みしても残る', async ({ page }) => {
    await openSeriesEditorFromSidebar(page, '物語');
    await page.locator('.series-editor-name').fill('天体物語');
    await checkBookWithVolume(page, '星の物語', '1');
    await checkBookWithVolume(page, '月の物語', '2');
    await saveSeriesEditor(page);

    await page.reload();
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

    expect(await readSeriesVolumeTitles(page, '天体物語')).toEqual(['星の物語', '月の物語']);
});

test('シリーズ詳細から開いてシリーズ名を変えられる', async ({ page }) => {
    await openSeriesEditorFromDetail(page, '四季物語');
    await page.locator('.series-editor-name').fill('季節の物語');
    await saveSeriesEditor(page);

    await expect(seriesCard(page, '季節の物語').locator('.series-badge')).toHaveText('全2巻');
    await expect(seriesCard(page, '四季物語')).toHaveCount(0);
});

test('1 冊だけのシリーズを保存するときは確認を出す', async ({ page }) => {
    await openSeriesEditorFromSidebar(page, '単発');
    await checkBookWithVolume(page, '単発の本', '1');

    await saveSeriesEditor(page);

    expect(dialogMessages).toHaveLength(1);
    expect(dialogMessages[0]).toContain('1 冊だけ');
    expect((await readStoredSeriesOverrides(page)).B000000006).toEqual({ seriesName: '単発', volumeNumber: 1 });
});

test('1 冊だけになる確認でキャンセルすると、保存せずに画面を開いたままにする', async ({ page }) => {
    acceptsDialog = false;
    await openSeriesEditorFromSidebar(page, '単発');
    await checkBookWithVolume(page, '単発の本', '1');

    await page.locator('.series-editor-save').click();

    expect(dialogMessages).toHaveLength(1);
    await expect(page.locator('.series-editor-overlay')).toBeVisible();
    expect(Object.keys(await readCurrentSeriesOverrides(page))).not.toContain('B000000006');
});

test('別のシリーズへ移した本の元のシリーズが 1 冊だけ残るときは確認を出す', async ({ page }) => {
    await openSeriesEditorFromSidebar(page, '春の章');
    await page.locator('.series-editor-name').fill('冒険譚');
    await checkBookWithVolume(page, '春の章', '4');

    await saveSeriesEditor(page);

    expect(dialogMessages).toHaveLength(1);
    expect(dialogMessages[0]).toContain('1 冊だけ');
    await expect(seriesCard(page, '四季物語')).toHaveCount(0);
});

test('キャンセルボタンで閉じると、チェックや巻数を保存しない', async ({ page }) => {
    await openSeriesEditorFromSidebar(page, '物語');
    await page.locator('.series-editor-name').fill('天体物語');
    await checkBookWithVolume(page, '星の物語', '1');
    await checkBookWithVolume(page, '月の物語', '2');

    await page.locator('.series-editor-cancel').click();

    await expect(page.locator('.series-editor-overlay')).toHaveCount(0);
    await expect(seriesCard(page, '天体物語')).toHaveCount(0);
});

test('シリーズから本を外して保存すると、すぐに一覧にその本のカードが単独で出る', async ({ page }) => {
    const removedBookCard = page.locator('#bookshelf .book-item:not(.series-item)[data-book-id="B000000012"]');
    await openSeriesEditorFromDetail(page, '星座の本');
    await expect(removedBookCard).toHaveCount(0);

    await editorRow(page, '星座の本 2').locator('.series-editor-check').uncheck();
    await saveSeriesEditor(page);

    await expect(removedBookCard).toHaveCount(1);
});

const WAYS_TO_CLOSE_EDITOR = [
    { name: '閉じるボタン', close: page => page.locator('.series-editor-close').click() },
    { name: '画面の外側', close: page => page.locator('.series-editor-overlay').click({ position: { x: 5, y: 5 } }) },
    { name: 'ESC キー', close: page => page.keyboard.press('Escape') }
];

for (const { name, close } of WAYS_TO_CLOSE_EDITOR) {
    test(`${name}で「シリーズにまとめる」画面を閉じると、保存しない`, async ({ page }) => {
        await openSeriesEditorFromDetail(page, '星座の本');
        await editorRow(page, '星座の本 2').locator('.series-editor-check').uncheck();

        await close(page);

        await expect(page.locator('.series-editor-overlay')).toHaveCount(0);
        expect(await readCurrentSeriesOverrides(page)).not.toHaveProperty('B000000012');
    });
}
