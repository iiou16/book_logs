// @ts-check
// 本棚への自動の振り分け（決まりの設定、まとめての振り分け、本を足したときの振り分け、手で直した結果の尊重）を、
// 画面から操作して確かめる E2E テスト
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('./app-test');
const { serveFixtureData, serveLibraryJson, waitForBookshelf, readStoredUserData } = require('./fixture-data');

const CONFIG_PATH = path.join(__dirname, 'fixtures', 'config.json');
const ACQUIRED_TIME = 1700000000000;

/**
 * 蔵書ファイルの本 1 冊を作る。
 * @param {string} title
 * @param {string} authors
 */
function createFileBook(title, authors) {
    return {
        title, authors, acquiredTime: ACQUIRED_TIME, readStatus: 'READ', productImage: '', source: 'kindle_import',
        addedDate: ACQUIRED_TIME, memo: ''
    };
}

/** レーベルが「コミックス」の漫画が 2 冊、同じシリーズでレーベルのない巻が 1 冊、文庫の小説が 1 冊、レーベルのない本が 1 冊 */
const BOOKS = {
    B00000M001: createFileBook('冒険 1 (少年コミックス)', '著者A'),
    B00000M002: createFileBook('冒険 2 (少年コミックス)', '著者A'),
    B00000M003: createFileBook('冒険 3', '著者A'),
    B00000N001: createFileBook('ある小説 (ある文庫)', '著者B'),
    B00000X001: createFileBook('入門 Python', '著者C')
};
const BOOK_COUNT = Object.keys(BOOKS).length;

const MANGA_SHELF = {
    id: 'shelf-manga', name: '漫画', emoji: '🎨', description: '', isPublic: false, books: [],
    createdAt: '2026-12-01T00:00:00.000Z'
};
const NOVEL_SHELF = { ...MANGA_SHELF, id: 'shelf-novel', name: '小説', emoji: '📖' };
const MANGA_RULE = { id: 'rule_manga', bookshelfId: 'shelf-manga', clue: 'label', keyword: 'コミック' };
const NOVEL_RULE = { id: 'rule_novel', bookshelfId: 'shelf-novel', clue: 'label', keyword: '文庫' };
const BOTH_RULES = { rules: [MANGA_RULE, NOVEL_RULE], assignments: {}, exclusions: {} };

/** @type {string[]} テストの中で出た、通知と確認の文面 */
let dialogMessages;

test.beforeEach(async ({ page }) => {
    dialogMessages = [];
    page.on('dialog', async dialog => {
        dialogMessages.push(dialog.message());
        await dialog.accept();
    });
    await serveFixtureData(page);
    // シリーズの巻も 1 冊ずつカードに出して、本の詳細を開けるようにする
    const config = { ...JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')), enableSeriesGrouping: false };
    await page.route('**/data/config.json', route => route.fulfill({ json: config }));
    await page.route('https://images-na.ssl-images-amazon.com/**', route => route.abort());
});

/**
 * 「漫画」「小説」の本棚と 5 冊の本を持つ蔵書で、アプリを開く。
 * @param {import('@playwright/test').Page} page
 * @param {Object} overrides - 蔵書ファイルの最上位の項目のうち、差し替えるもの
 */
async function openWith(page, overrides) {
    await serveLibraryJson(page, {
        books: BOOKS, bookshelves: [MANGA_SHELF, NOVEL_SHELF], bookOrder: {}, seriesOverrides: {}, settings: {}, ...overrides
    });
    await page.goto('/');
    await waitForBookshelf(page, BOOK_COUNT);
}

/**
 * 「本棚管理」から、自動の振り分けの画面を開く。
 * @param {import('@playwright/test').Page} page
 */
async function openRules(page) {
    await page.locator('#manage-bookshelves').click();
    await page.locator('#open-bookshelf-rules').click();
    await expect(page.locator('#bookshelf-rules-modal')).toHaveClass(/show/);
}

/**
 * フォームに決まりを入れて、保存のボタンを押す。
 * @param {import('@playwright/test').Page} page
 * @param {{clue: string, keyword?: string, bookshelfId: string}} rule
 */
async function submitRule(page, rule) {
    await page.locator('#bookshelf-rule-clue').selectOption(rule.clue);
    if (rule.keyword !== undefined) {
        await page.locator('#bookshelf-rule-keyword').fill(rule.keyword);
    }
    await page.locator('#bookshelf-rule-bookshelf').selectOption(rule.bookshelfId);
    await page.locator('#save-bookshelf-rule').click();
}

/**
 * データベースに保存されている、本棚ごとの本を読む。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object<string, string[]>>} 本棚の ID から、入っている本の ID の並びへの対応
 */
async function readShelvedBooks(page) {
    const { bookshelves } = await readStoredUserData(page);
    return Object.fromEntries(bookshelves.map(bookshelf => [bookshelf.id, bookshelf.books]));
}

/**
 * まとめての振り分けの確かめを出して、実行する。
 * @param {import('@playwright/test').Page} page
 */
async function runBulkAssignment(page) {
    await page.locator('#preview-bookshelf-assignment').click();
    await page.locator('#apply-bookshelf-assignment').click();
    await expect(page.locator('#bookshelf-assignment-preview')).toBeHidden();
}

/**
 * 開いているモーダルを閉じてから、本の詳細を編集モードで開く。
 * @param {import('@playwright/test').Page} page
 * @param {string} bookId
 */
async function openBookDetailForEdit(page, bookId) {
    await page.locator('#bookshelf-rules-modal-close').click();
    await page.locator('#bookshelf-modal-close').click();
    await page.locator(`.book-item[data-book-id="${bookId}"] .detail-link`).first().click();
    await page.locator('#modal-body .edit-mode-btn').click();
}

const ruleTexts = page => page.locator('#bookshelf-rules-list .bookshelf-rule-text');

const SLOW_SAVE_MS = 500;

/**
 * これ以降の、蔵書とユーザーデータの保存を遅らせる。保存が終わる前の操作を確かめるために使う。
 * @param {import('@playwright/test').Page} page
 */
async function slowDownSaving(page) {
    await page.route('**/api/library', async route => {
        if (route.request().method() === 'PUT') {
            await new Promise(resolve => setTimeout(resolve, SLOW_SAVE_MS));
        }
        await route.fallback();
    });
}

test.describe('決まりの設定', () => {
    test('決まりを足すと、並びに出て、データベースに保存される。本棚の中身は変わらない', async ({ page }) => {
        await openWith(page, {});
        await openRules(page);
        await expect(page.locator('#bookshelf-rules-list')).toHaveText('決まりは、まだありません');

        await submitRule(page, { clue: 'label', keyword: ' コミック ', bookshelfId: 'shelf-manga' });
        await submitRule(page, { clue: 'no-label', bookshelfId: 'shelf-novel' });

        await expect(ruleTexts(page)).toHaveText(['レーベルに「コミック」を含む → 🎨 漫画', 'レーベルがない → 📖 小説']);
        const { bookshelfAutoAssign } = await readStoredUserData(page);
        expect(bookshelfAutoAssign.rules.map(({ id, ...rule }) => rule)).toEqual([
            { bookshelfId: 'shelf-manga', clue: 'label', keyword: 'コミック' },
            { bookshelfId: 'shelf-novel', clue: 'no-label' }
        ]);
        expect(await readShelvedBooks(page)).toEqual({ 'shelf-manga': [], 'shelf-novel': [] });
    });

    test('「レーベルがない」を選んでいる間は、言葉の欄を使えなくする', async ({ page }) => {
        await openWith(page, {});
        await openRules(page);

        await page.locator('#bookshelf-rule-clue').selectOption('no-label');
        await expect(page.locator('#bookshelf-rule-keyword')).toBeDisabled();

        await page.locator('#bookshelf-rule-clue').selectOption('title');
        await expect(page.locator('#bookshelf-rule-keyword')).toBeEnabled();
    });

    test('保存が終わる前に Enter キーをもう一度押しても、決まりを重ねて足さない', async ({ page }) => {
        await openWith(page, {});
        await openRules(page);
        await slowDownSaving(page);
        await page.locator('#bookshelf-rule-bookshelf').selectOption('shelf-manga');
        await page.locator('#bookshelf-rule-keyword').fill('コミック');

        await page.locator('#bookshelf-rule-keyword').press('Enter');
        await page.locator('#bookshelf-rule-keyword').press('Enter');
        // 保存は順番に行われるので、後から足した決まりが出た時点で、Enter キーによる保存は、すべて終わっている
        await expect(ruleTexts(page)).toHaveCount(1);
        await submitRule(page, { clue: 'title', keyword: '入門', bookshelfId: 'shelf-manga' });

        await expect(ruleTexts(page)).toHaveText([
            'レーベルに「コミック」を含む → 🎨 漫画', 'タイトルに「入門」を含む → 🎨 漫画'
        ]);
        expect(dialogMessages).toEqual([]);
    });

    test('言葉が空の決まりは、理由を知らせて、保存しない', async ({ page }) => {
        await openWith(page, {});
        await openRules(page);

        await page.locator('#bookshelf-rule-bookshelf').selectOption('shelf-manga');
        await page.locator('#save-bookshelf-rule').click();

        expect(dialogMessages).toEqual(['探す言葉を入力してください']);
        await expect(ruleTexts(page)).toHaveCount(0);
        expect((await readStoredUserData(page)).bookshelfAutoAssign).toBeUndefined();
    });

    test('本棚を選んでいない決まりは、理由を知らせて、保存しない', async ({ page }) => {
        await openWith(page, {});
        await openRules(page);

        await page.locator('#bookshelf-rule-keyword').fill('コミック');
        await page.locator('#save-bookshelf-rule').click();

        expect(dialogMessages).toEqual(['入れる本棚を選んでください']);
        await expect(ruleTexts(page)).toHaveCount(0);
        expect((await readStoredUserData(page)).bookshelfAutoAssign).toBeUndefined();
    });

    test('決まりを直すと、並びの位置を変えずに入れ替わる', async ({ page }) => {
        await openWith(page, { bookshelfAutoAssign: BOTH_RULES });
        await openRules(page);

        await page.locator('.bookshelf-rule-item[data-rule-id="rule_manga"] .edit-rule').click();
        await expect(page.locator('#bookshelf-rule-form-title')).toHaveText('決まりを直す');
        await expect(page.locator('#bookshelf-rule-keyword')).toHaveValue('コミック');
        await expect(page.locator('#bookshelf-rule-bookshelf')).toHaveValue('shelf-manga');
        await submitRule(page, { clue: 'title', keyword: '冒険', bookshelfId: 'shelf-novel' });

        await expect(ruleTexts(page)).toHaveText(['タイトルに「冒険」を含む → 📖 小説', 'レーベルに「文庫」を含む → 📖 小説']);
        await expect(page.locator('#bookshelf-rule-form-title')).toHaveText('決まりを足す');
        expect((await readStoredUserData(page)).bookshelfAutoAssign.rules[0]).toEqual({
            id: 'rule_manga', bookshelfId: 'shelf-novel', clue: 'title', keyword: '冒険'
        });
    });

    test('決まりを、試す順の中で動かせる', async ({ page }) => {
        await openWith(page, { bookshelfAutoAssign: BOTH_RULES });
        await openRules(page);

        await page.locator('.bookshelf-rule-item[data-rule-id="rule_novel"] .move-rule-up').click();

        await expect(ruleTexts(page)).toHaveText([/文庫/, /コミック/]);
        expect((await readStoredUserData(page)).bookshelfAutoAssign.rules.map(rule => rule.id)).toEqual(['rule_novel', 'rule_manga']);
    });

    test('決まりを、確認を取ってから消す', async ({ page }) => {
        await openWith(page, { bookshelfAutoAssign: BOTH_RULES });
        await openRules(page);

        await page.locator('.bookshelf-rule-item[data-rule-id="rule_manga"] .delete-rule').click();

        await expect(ruleTexts(page)).toHaveText([/文庫/]);
        expect(dialogMessages[0]).toContain('決まり「レーベルに「コミック」を含む」を削除しますか？');
        expect((await readStoredUserData(page)).bookshelfAutoAssign.rules).toEqual([NOVEL_RULE]);
    });

    test('本棚を消すと、その本棚を行き先にする決まりも消える', async ({ page }) => {
        await openWith(page, { bookshelfAutoAssign: BOTH_RULES });
        await page.locator('#manage-bookshelves').click();

        await page.locator('.delete-bookshelf[data-id="shelf-manga"]').click();
        await page.locator('#open-bookshelf-rules').click();

        await expect(ruleTexts(page)).toHaveText([/文庫/]);
        expect((await readStoredUserData(page)).bookshelfAutoAssign.rules).toEqual([NOVEL_RULE]);
    });

    test('本棚が 1 つもないときは、先に本棚を作るように出す', async ({ page }) => {
        await openWith(page, { bookshelves: [] });

        await openRules(page);

        await expect(page.locator('#bookshelf-rules-no-bookshelves')).toBeVisible();
    });
});

test.describe('いまある本を、まとめて振り分ける', () => {
    test('実行する前に、入れる本と、どの決まりにも当たらない本の冊数とタイトルを確かめられる', async ({ page }) => {
        await openWith(page, { bookshelfAutoAssign: BOTH_RULES });
        await openRules(page);

        await page.locator('#preview-bookshelf-assignment').click();

        const preview = page.locator('#bookshelf-assignment-preview');
        await expect(preview.locator('#assignment-addition-count')).toHaveText('4');
        await expect(preview.locator('#assignment-removal-count')).toHaveText('0');
        await expect(preview.locator('#assignment-excluded-count')).toHaveText('0');
        await expect(preview.locator('#assignment-unmatched-count')).toHaveText('1');
        await expect(preview.locator('.assignment-group[data-kind="addition"] summary')).toHaveText([
            '🎨 漫画 に入れる本（3 冊）', '📖 小説 に入れる本（1 冊）'
        ]);
        // レーベルのない 3 巻は、同じシリーズの 1・2 巻に合わせて入る
        await expect(preview.locator('.assignment-group[data-kind="addition"]').first().locator('li')).toHaveText([
            '冒険 1 (少年コミックス)', '冒険 2 (少年コミックス)', '冒険 3（同じシリーズの本に合わせる）'
        ]);
        await expect(preview.locator('.assignment-group[data-kind="unmatched"] li')).toHaveText(['入門 Python']);
        // 確かめただけでは、本棚は変わらない
        expect(await readShelvedBooks(page)).toEqual({ 'shelf-manga': [], 'shelf-novel': [] });
    });

    test('実行すると、本が本棚に入って保存され、入れた冊数を知らせる。当たらない本は、どこにも入らない', async ({ page }) => {
        await openWith(page, { bookshelfAutoAssign: BOTH_RULES });
        await openRules(page);

        await runBulkAssignment(page);

        expect(dialogMessages).toEqual(['✅ 4 冊を本棚に入れ、0 冊を本棚から外しました']);
        expect(await readShelvedBooks(page)).toEqual({
            'shelf-manga': ['B00000M001', 'B00000M002', 'B00000M003'], 'shelf-novel': ['B00000N001']
        });
    });

    test('「やめる」を押すと、本棚を変えずに、確かめを閉じる', async ({ page }) => {
        await openWith(page, { bookshelfAutoAssign: BOTH_RULES });
        await openRules(page);
        await page.locator('#preview-bookshelf-assignment').click();

        await page.locator('#cancel-bookshelf-assignment').click();

        await expect(page.locator('#bookshelf-assignment-preview')).toBeHidden();
        expect(await readShelvedBooks(page)).toEqual({ 'shelf-manga': [], 'shelf-novel': [] });
    });

    test('振り分け済みなら、入れる本も外す本もないと出し、実行のボタンを出さない', async ({ page }) => {
        await openWith(page, { bookshelfAutoAssign: BOTH_RULES });
        await openRules(page);
        await runBulkAssignment(page);

        await page.locator('#preview-bookshelf-assignment').click();

        await expect(page.locator('.assignment-no-changes')).toBeVisible();
        await expect(page.locator('#apply-bookshelf-assignment')).toHaveCount(0);
    });

    test('ただ 1 つの決まりを消した後も、振り分けで、自動で入れた本を外せる', async ({ page }) => {
        await openWith(page, { bookshelfAutoAssign: { rules: [MANGA_RULE], assignments: {}, exclusions: {} } });
        await openRules(page);
        await runBulkAssignment(page);
        await page.locator('.bookshelf-rule-item[data-rule-id="rule_manga"] .delete-rule').click();
        await expect(ruleTexts(page)).toHaveCount(0);

        await page.locator('#preview-bookshelf-assignment').click();
        await expect(page.locator('#assignment-removal-count')).toHaveText('3');
        await page.locator('#apply-bookshelf-assignment').click();

        await expect(page.locator('#bookshelf-assignment-preview')).toBeHidden();
        expect((await readShelvedBooks(page))['shelf-manga']).toEqual([]);
    });

    test('確かめた後に決まりが変わっていたら、本棚を変えずに、確かめを出し直して知らせる', async ({ page }) => {
        await openWith(page, { bookshelfAutoAssign: BOTH_RULES });
        await openRules(page);
        await page.locator('#preview-bookshelf-assignment').click();
        await expect(page.locator('#assignment-addition-count')).toHaveText('4');
        await slowDownSaving(page);

        await page.locator('.bookshelf-rule-item[data-rule-id="rule_novel"] .delete-rule').click();
        await page.locator('#apply-bookshelf-assignment').click();

        await expect(page.locator('#assignment-addition-count')).toHaveText('3');
        expect(dialogMessages.at(-1)).toContain('確かめた後に、蔵書か決まりが変わりました');
        expect(await readShelvedBooks(page)).toEqual({ 'shelf-manga': [], 'shelf-novel': [] });
    });

    test('決まりも、自動で入れた本もないときは、先に決まりを足すように知らせる', async ({ page }) => {
        await openWith(page, {});
        await openRules(page);

        await page.locator('#preview-bookshelf-assignment').click();

        expect(dialogMessages).toEqual(['先に、決まりを足してください']);
        await expect(page.locator('#bookshelf-assignment-preview')).toBeHidden();
    });

    test('決まりを消しただけでは本棚は変わらず、次の振り分けで、自動で入れた本が外れる', async ({ page }) => {
        await openWith(page, { bookshelfAutoAssign: BOTH_RULES });
        await openRules(page);
        await runBulkAssignment(page);

        await page.locator('.bookshelf-rule-item[data-rule-id="rule_novel"] .delete-rule').click();
        await expect(ruleTexts(page)).toHaveCount(1);
        expect((await readShelvedBooks(page))['shelf-novel']).toEqual(['B00000N001']);
        await page.locator('#preview-bookshelf-assignment').click();

        await expect(page.locator('#assignment-removal-count')).toHaveText('1');
        await expect(page.locator('.assignment-group[data-kind="removal"] summary')).toHaveText('📖 小説 から外す本（1 冊）');
        await page.locator('#apply-bookshelf-assignment').click();
        await expect(page.locator('#bookshelf-assignment-preview')).toBeHidden();
        expect((await readShelvedBooks(page))['shelf-novel']).toEqual([]);
    });
});

test.describe('手で直した結果と、入れた理由', () => {
    test('本の詳細に、どの決まりで本棚に入ったかを出す', async ({ page }) => {
        await openWith(page, { bookshelfAutoAssign: BOTH_RULES });
        await openRules(page);
        await runBulkAssignment(page);

        await openBookDetailForEdit(page, 'B00000M001');
        await expect(page.locator('#modal-body .auto-assign-note'))
            .toHaveText('🧹 「漫画」には、決まりで入りました（いまの決まり: レーベルに「コミック」を含む）');

        await page.locator('#modal-close').click();
        await page.locator('.book-item[data-book-id="B00000M003"] .detail-link').first().click();
        await page.locator('#modal-body .edit-mode-btn').click();
        await expect(page.locator('#modal-body .auto-assign-note'))
            .toHaveText('🧹 「漫画」には、同じシリーズの本に合わせて入りました');
    });

    test('入れた決まりが消されていたら、いまはない決まりで入ったと出す', async ({ page }) => {
        await openWith(page, { bookshelfAutoAssign: BOTH_RULES });
        await openRules(page);
        await runBulkAssignment(page);
        await page.locator('.bookshelf-rule-item[data-rule-id="rule_novel"] .delete-rule').click();
        await expect(ruleTexts(page)).toHaveCount(1);

        await openBookDetailForEdit(page, 'B00000N001');

        await expect(page.locator('#modal-body .auto-assign-note')).toHaveText('🧹 「小説」には、いまはない決まりで入りました');
    });

    test('手で入れた本には、入れた理由を出さない', async ({ page }) => {
        await openWith(page, { bookshelves: [{ ...MANGA_SHELF, books: ['B00000X001'] }, NOVEL_SHELF] });

        await page.locator('.book-item[data-book-id="B00000X001"] .detail-link').first().click();
        await page.locator('#modal-body .edit-mode-btn').click();

        await expect(page.locator('#modal-body .remove-from-bookshelf')).toHaveCount(1);
        await expect(page.locator('#modal-body .auto-assign-note')).toHaveCount(0);
    });

    test('自動で入った本を本棚から手で外すと、次の振り分けで戻らず、その冊数が確かめに出る', async ({ page }) => {
        await openWith(page, { bookshelfAutoAssign: BOTH_RULES });
        await openRules(page);
        await runBulkAssignment(page);
        await openBookDetailForEdit(page, 'B00000M001');

        await page.locator('#modal-body .remove-from-bookshelf[data-bookshelf-id="shelf-manga"]').click();
        await expect(page.locator('#book-modal')).not.toHaveClass(/show/);
        await openRules(page);
        await page.locator('#preview-bookshelf-assignment').click();

        await expect(page.locator('#assignment-excluded-count')).toHaveText('1');
        await expect(page.locator('#assignment-addition-count')).toHaveText('0');
        await expect(page.locator('#apply-bookshelf-assignment')).toHaveCount(0);
        expect((await readShelvedBooks(page))['shelf-manga']).toEqual(['B00000M002', 'B00000M003']);
    });
});

test.describe('本を足したときの振り分け', () => {
    const NEW_MANGA = {
        asin: 'B00000M004', title: '冒険 4 (少年コミックス)', authors: '著者A', acquiredTime: ACQUIRED_TIME + 1,
        readStatus: 'UNREAD', productImage: ''
    };
    const NEW_UNMATCHED = { ...NEW_MANGA, asin: 'B00000X002', title: '実践 Python', authors: '著者C' };

    test('Kindle の自動の取り込みで足した本を、決まりに従って本棚に入れ、入れた冊数を知らせる', async ({ page }) => {
        await page.route('**/data/kindle.json', route => route.fulfill({ json: [NEW_MANGA, NEW_UNMATCHED] }));
        await serveLibraryJson(page, {
            books: BOOKS, bookshelves: [MANGA_SHELF, NOVEL_SHELF], bookOrder: {}, seriesOverrides: {}, settings: {},
            bookshelfAutoAssign: BOTH_RULES
        });

        await page.goto('/');
        await waitForBookshelf(page, BOOK_COUNT + 2);

        await expect(page.locator('#kindle-auto-import-messages li'))
            .toHaveText(['📥 Kindle から新しい本を 2 冊取り込みました（うち 1 冊を本棚に入れました）']);
        // 前からある本は、決まりに当たっていても、取り込みでは本棚に入れない
        expect(await readShelvedBooks(page)).toEqual({ 'shelf-manga': ['B00000M004'], 'shelf-novel': [] });
    });

    test('決まりがなければ、取り込んだ本をどの本棚にも入れず、知らせにも本棚のことを出さない', async ({ page }) => {
        await page.route('**/data/kindle.json', route => route.fulfill({ json: [NEW_MANGA] }));
        await serveLibraryJson(page, {
            books: BOOKS, bookshelves: [MANGA_SHELF, NOVEL_SHELF], bookOrder: {}, seriesOverrides: {}, settings: {}
        });

        await page.goto('/');
        await waitForBookshelf(page, BOOK_COUNT + 1);

        await expect(page.locator('#kindle-auto-import-messages li')).toHaveText(['📥 Kindle から新しい本を 1 冊取り込みました']);
        expect(await readShelvedBooks(page)).toEqual({ 'shelf-manga': [], 'shelf-novel': [] });
    });

    test('手で足した本を、決まりに従って本棚に入れ、結果に出す', async ({ page }) => {
        await openWith(page, { bookshelfAutoAssign: BOTH_RULES });

        await page.locator('#add-book-manually').click();
        await page.locator('#manual-asin').fill('B00000M005');
        await page.locator('#manual-title').fill('別の漫画 (青年コミックス)');
        await page.locator('#manual-authors').fill('著者D');
        await page.locator('#add-manually').click();

        await expect(page.locator('#add-book-results .auto-assign-note'))
            .toHaveText('🧹 「漫画」には、決まりで入りました（いまの決まり: レーベルに「コミック」を含む）');
        expect((await readShelvedBooks(page))['shelf-manga']).toEqual(['B00000M005']);
    });
});

test.describe('Amazon が漫画とした本の決まり（R-決まり-7）', () => {
    /** レーベルのない「冒険 3」を、Amazon が漫画とし、「入門 Python」を、漫画でないとした蔵書 */
    const BOOKS_WITH_AMAZON_VALUES = {
        ...BOOKS,
        B00000M003: { ...BOOKS.B00000M003, mangaOrComic: true },
        B00000X001: { ...BOOKS.B00000X001, mangaOrComic: false }
    };

    test('手がかりに選ぶと、言葉の欄は使えなくなり、言葉なしの決まりとして保存される', async ({ page }) => {
        await openWith(page, { books: BOOKS_WITH_AMAZON_VALUES });
        await openRules(page);

        await page.locator('#bookshelf-rule-clue').selectOption('amazon-manga');
        await expect(page.locator('#bookshelf-rule-keyword')).toBeDisabled();
        await submitRule(page, { clue: 'amazon-manga', bookshelfId: 'shelf-manga' });

        await expect(ruleTexts(page)).toHaveText(['Amazon が漫画とした本 → 🎨 漫画']);
        const { rules } = (await readStoredUserData(page)).bookshelfAutoAssign;
        expect(rules).toEqual([{ id: rules[0].id, bookshelfId: 'shelf-manga', clue: 'amazon-manga' }]);
    });

    test('まとめての振り分けで、レーベルのない漫画が本棚に入り、漫画でない本は入らない。本の詳細に、決まりが出る', async ({ page }) => {
        const amazonRule = { id: 'rule_amazon', bookshelfId: 'shelf-manga', clue: 'amazon-manga' };
        await openWith(page, {
            books: BOOKS_WITH_AMAZON_VALUES, bookshelfAutoAssign: { rules: [amazonRule], assignments: {}, exclusions: {} }
        });
        await openRules(page);

        await runBulkAssignment(page);

        const shelved = await readShelvedBooks(page);
        expect(shelved['shelf-manga']).toContain('B00000M003');
        expect(shelved['shelf-manga']).not.toContain('B00000X001');
        expect(shelved['shelf-novel']).toEqual([]);
        await openBookDetailForEdit(page, 'B00000M003');
        await expect(page.locator('#modal-body')).toContainText('「漫画」には、決まりで入りました（いまの決まり: Amazon が漫画とした本）');
    });
});
