// @ts-check
// 起動時に、定期的に取得した Kindle の本の一覧（data/kindle.json）から新しい本を取り込むことを確かめる E2E テスト
const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const {
    FIXTURE_BOOK_COUNT, FIXTURE_LIBRARY_PATH, serveFixtureData, serveLibraryJson, waitForBookshelf, readAppData
} = require('./fixture-data');

const LIBRARY_KEY = 'bookLog_library';
const USER_DATA_KEY = 'bookLog_userData';
const KNOWN_KINDLE_BOOK_IDS_KEY = 'bookLog_knownKindleBookIds';
const FAILED_STATUS = JSON.stringify({
    attemptedAt: '2026-12-24T04:00:00.000Z', succeeded: false, bookCount: null,
    errorMessage: 'Amazon にサインインしていないか、サインインの期限が切れています。'
});

/** 蔵書にある Kindle の本にする「冒険譚 1」と、その購入日。一覧の本が新しいかを、この購入日と比べて決める */
const LIBRARY_KINDLE_BOOK_ID = 'B000000001';
const LIBRARY_KINDLE_ACQUIRED_TIME = 1700000000000;

/* 取得スクリプトが書き出す形（本の ID は asin）の、一覧の本 */
const LIBRARY_KINDLE_BOOK = {
    asin: LIBRARY_KINDLE_BOOK_ID, title: '冒険譚 1', authors: '著者A', acquiredTime: LIBRARY_KINDLE_ACQUIRED_TIME,
    readStatus: 'READ', productImage: ''
};
/** 蔵書の Kindle の本より後に買った本 */
const NEW_BOOK = {
    asin: 'K000000001', title: '新しく買った本', authors: '著者K', acquiredTime: LIBRARY_KINDLE_ACQUIRED_TIME + 1,
    readStatus: 'UNREAD', productImage: ''
};
/** 蔵書の Kindle の本より前に買ったのに、蔵書にない本（取り込まなかったか、消した本） */
const OLDER_BOOK = {
    asin: 'K000000002', title: '前に買った本', authors: '著者K', acquiredTime: LIBRARY_KINDLE_ACQUIRED_TIME - 1,
    readStatus: 'UNREAD', productImage: ''
};
/** 2 回目の取得で一覧に増える本。購入日は、蔵書の Kindle の本より前 */
const LATER_LISTED_BOOK = {
    asin: 'K000000003', title: '後から一覧に出た本', authors: '著者K', acquiredTime: LIBRARY_KINDLE_ACQUIRED_TIME - 2,
    readStatus: 'UNREAD', productImage: ''
};

const MEMO = '取り込みの前に書いたメモ';
const BOOKSHELF = {
    id: 'shelf1', name: '取り込みの前に作った本棚', emoji: '📚', description: '', isPublic: false,
    books: [LIBRARY_KINDLE_BOOK_ID], createdAt: '2026-11-01T00:00:00.000Z'
};

/** @type {string[]} テストの中で出た、通知と確認の文面 */
let dialogMessages;

test.beforeEach(async ({ page }) => {
    dialogMessages = [];
    page.on('dialog', async dialog => {
        dialogMessages.push(dialog.message());
        await dialog.accept();
    });
    await serveFixtureData(page);
    await page.route('https://images-na.ssl-images-amazon.com/**', route => route.abort());

    // 「冒険譚 1」を Kindle から取り込んだ本にし、メモと本棚を付けた蔵書ファイルを返す
    const library = JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8'));
    library.books[LIBRARY_KINDLE_BOOK_ID].source = 'kindle_import';
    library.books[LIBRARY_KINDLE_BOOK_ID].memo = MEMO;
    library.bookshelves = [BOOKSHELF];
    await serveLibraryJson(page, library);
});

const notice = page => page.locator('#kindle-auto-import-notice');

/**
 * data/kindle.json として、指定した本の一覧を返すようにする。serveFixtureData より後に呼ぶ。
 * @param {import('@playwright/test').Page} page
 * @param {Object[]} books
 */
async function serveKindleJson(page, books) {
    await page.route('**/data/kindle.json', route => route.fulfill({ json: books }));
}

/**
 * data/kindle-fetch-status.json として、指定した本文を返すようにする。serveFixtureData より後に呼ぶ。
 * @param {import('@playwright/test').Page} page
 * @param {string} body
 */
async function serveFetchStatus(page, body) {
    await page.route('**/data/kindle-fetch-status.json', route => route.fulfill({ body, contentType: 'application/json' }));
}

/**
 * 取得が成功した記録の本文を作る。
 * @param {number} bookCount - 取得した冊数
 */
function createSucceededStatus(bookCount) {
    return JSON.stringify({ attemptedAt: '2026-12-24T04:00:00.000Z', succeeded: true, bookCount, errorMessage: null });
}

/**
 * 指定した操作でページを開き（または開き直し）、自動の取り込みが終わるまで待つ。
 * 知らせが出ないことを確かめるテストが、取り込みの途中で確かめてしまわないように、終わった印を待つ。
 * @param {import('@playwright/test').Page} page
 * @param {function(): Promise<unknown>} navigate - ページを開く操作
 * @param {number} expectedBookCount - 自動の取り込みを終えた後の冊数
 */
async function openAndWaitForAutoImport(page, navigate, expectedBookCount) {
    await navigate();
    await expect(notice(page)).toHaveAttribute('data-auto-import', 'done');
    await waitForBookshelf(page, expectedBookCount);
}

/**
 * 一覧のカードから本の詳細を開き、編集モードにして、本を消す。
 * @param {import('@playwright/test').Page} page
 * @param {string} bookId
 * @param {number} expectedBookCount - 消した後の冊数
 */
async function deleteBook(page, bookId, expectedBookCount) {
    await page.locator(`.book-item[data-book-id="${bookId}"] .detail-link`).first().click();
    await page.locator('#book-modal .book-detail .edit-mode-btn').click();
    await page.locator('#book-modal .book-detail .delete-btn').click();
    await waitForBookshelf(page, expectedBookCount);
}

test('初めての自動の取り込みでは、蔵書の Kindle の本より後に買った本だけを足し、足した冊数を知らせる', async ({ page }) => {
    await serveKindleJson(page, [NEW_BOOK, LIBRARY_KINDLE_BOOK, OLDER_BOOK]);

    await openAndWaitForAutoImport(page, () => page.goto('/'), FIXTURE_BOOK_COUNT + 1);

    await expect(page.locator(`.book-item[data-book-id="${NEW_BOOK.asin}"]`)).toHaveCount(1);
    await expect(page.locator(`.book-item[data-book-id="${OLDER_BOOK.asin}"]`)).toHaveCount(0);
    await expect(notice(page)).toContainText('Kindle から新しい本を 1 冊取り込みました');
    const { books } = await readAppData(page);
    expect(books[NEW_BOOK.asin]).toMatchObject({ title: '新しく買った本', source: 'kindle_import', readStatus: 'UNREAD' });
    expect(dialogMessages).toEqual([]);
});

test('自動で取り込んでも、前からある本のメモと本棚は変わらない', async ({ page }) => {
    await serveKindleJson(page, [NEW_BOOK, LIBRARY_KINDLE_BOOK]);

    await openAndWaitForAutoImport(page, () => page.goto('/'), FIXTURE_BOOK_COUNT + 1);

    const { notes, bookshelves } = await readAppData(page);
    expect(notes).toEqual({ [LIBRARY_KINDLE_BOOK_ID]: { memo: MEMO } });
    expect(bookshelves).toEqual([BOOKSHELF]);
});

test('自動で取り込んだ本を消すと、開き直しても戻らず、知らせも出ない', async ({ page }) => {
    await serveKindleJson(page, [NEW_BOOK, LIBRARY_KINDLE_BOOK]);
    await openAndWaitForAutoImport(page, () => page.goto('/'), FIXTURE_BOOK_COUNT + 1);
    await deleteBook(page, NEW_BOOK.asin, FIXTURE_BOOK_COUNT);

    await openAndWaitForAutoImport(page, () => page.reload(), FIXTURE_BOOK_COUNT);

    await expect(page.locator(`.book-item[data-book-id="${NEW_BOOK.asin}"]`)).toHaveCount(0);
    await expect(notice(page)).toBeHidden();
});

test('2 回目からは、前の一覧になかった本を、購入日が古くても足す。初回に足さなかった本は足さない', async ({ page }) => {
    await serveKindleJson(page, [NEW_BOOK, LIBRARY_KINDLE_BOOK, OLDER_BOOK]);
    await openAndWaitForAutoImport(page, () => page.goto('/'), FIXTURE_BOOK_COUNT + 1);
    await serveKindleJson(page, [NEW_BOOK, LIBRARY_KINDLE_BOOK, OLDER_BOOK, LATER_LISTED_BOOK]);

    await openAndWaitForAutoImport(page, () => page.reload(), FIXTURE_BOOK_COUNT + 2);

    await expect(page.locator(`.book-item[data-book-id="${LATER_LISTED_BOOK.asin}"]`)).toHaveCount(1);
    await expect(page.locator(`.book-item[data-book-id="${OLDER_BOOK.asin}"]`)).toHaveCount(0);
    const knownBookIds = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), KNOWN_KINDLE_BOOK_IDS_KEY);
    expect(knownBookIds.sort()).toEqual([NEW_BOOK.asin, LIBRARY_KINDLE_BOOK_ID, OLDER_BOOK.asin, LATER_LISTED_BOOK.asin].sort());
});

test('足す本がなければ、開いただけでは蔵書もユーザーデータもブラウザに保存せず、蔵書ファイルを読み続ける', async ({ page }) => {
    await serveKindleJson(page, [LIBRARY_KINDLE_BOOK, OLDER_BOOK]);
    await openAndWaitForAutoImport(page, () => page.goto('/'), FIXTURE_BOOK_COUNT);
    const stored = await page.evaluate(keys => keys.map(key => localStorage.getItem(key)), [LIBRARY_KEY, USER_DATA_KEY]);
    // 蔵書ファイルのメモを、ほかのブラウザで書き換えて書き出したものに置き換える
    const library = JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8'));
    library.books[LIBRARY_KINDLE_BOOK_ID].source = 'kindle_import';
    library.books[LIBRARY_KINDLE_BOOK_ID].memo = 'ほかのブラウザで書き換えたメモ';
    await serveLibraryJson(page, library);

    await openAndWaitForAutoImport(page, () => page.reload(), FIXTURE_BOOK_COUNT);

    expect(stored).toEqual([null, null]);
    const { notes } = await readAppData(page);
    expect(notes[LIBRARY_KINDLE_BOOK_ID]).toEqual({ memo: 'ほかのブラウザで書き換えたメモ' });
});

test('最後の取得が失敗していれば、日時と理由を知らせる。知らせは閉じられる', async ({ page }) => {
    await serveFetchStatus(page, FAILED_STATUS);

    await openAndWaitForAutoImport(page, () => page.goto('/'), FIXTURE_BOOK_COUNT);

    await expect(notice(page)).toContainText('Kindle の本の一覧を取得できませんでした');
    await expect(notice(page)).toContainText('サインインの期限が切れています');
    await expect(notice(page)).toContainText('2026');
    await page.locator('#kindle-auto-import-notice-close').click();
    await expect(notice(page)).toBeHidden();
});

test('最後の取得が成功していて、新しい本もなければ、知らせを出さない', async ({ page }) => {
    await serveKindleJson(page, [LIBRARY_KINDLE_BOOK]);
    await serveFetchStatus(page, createSucceededStatus(1));

    await openAndWaitForAutoImport(page, () => page.goto('/'), FIXTURE_BOOK_COUNT);

    await expect(notice(page)).toBeHidden();
});

test('新しい本を取り込み、最後の取得も失敗していれば、取り込んだ冊数と取得の失敗の両方を知らせる', async ({ page }) => {
    await serveKindleJson(page, [NEW_BOOK, LIBRARY_KINDLE_BOOK]);
    await serveFetchStatus(page, FAILED_STATUS);

    await openAndWaitForAutoImport(page, () => page.goto('/'), FIXTURE_BOOK_COUNT + 1);

    await expect(notice(page).locator('li')).toHaveText([
        /Kindle から新しい本を 1 冊取り込みました/, /Kindle の本の一覧を取得できませんでした/
    ]);
});

test('取得が成功した記録があるのに一覧が置かれていなければ、アプリから一覧を読めないことを知らせる', async ({ page }) => {
    await serveFetchStatus(page, createSucceededStatus(3));

    await openAndWaitForAutoImport(page, () => page.goto('/'), FIXTURE_BOOK_COUNT);

    await expect(notice(page)).toContainText('data/kindle.json を読めない');
    await expect(notice(page)).toContainText('BOOKSHELF_DATA_DIR');
});

test('取得が成功した記録の冊数と、読んだ一覧の冊数が違えば、古い一覧を読んでいる可能性を知らせる', async ({ page }) => {
    await serveKindleJson(page, [LIBRARY_KINDLE_BOOK]);
    await serveFetchStatus(page, createSucceededStatus(3));

    await openAndWaitForAutoImport(page, () => page.goto('/'), FIXTURE_BOOK_COUNT);

    await expect(notice(page)).toContainText('取得した一覧は 3 冊ですが、アプリが読んだ data/kindle.json は 1 冊です');
});

test('取り込んだ本を保存できなくても、蔵書は表示したまま、取得の失敗と、取り込みの失敗を知らせる', async ({ page }) => {
    await serveKindleJson(page, [NEW_BOOK, LIBRARY_KINDLE_BOOK]);
    await serveFetchStatus(page, FAILED_STATUS);
    await page.addInitScript(() => {
        Storage.prototype.setItem = () => {
            throw new DOMException('容量の上限です', 'QuotaExceededError');
        };
    });

    await openAndWaitForAutoImport(page, () => page.goto('/'), FIXTURE_BOOK_COUNT);

    await expect(notice(page)).toContainText('Kindle の本の一覧を取得できませんでした');
    await expect(notice(page)).toContainText('Kindle の本の自動の取り込みに失敗しました');
    await expect(page.locator(`.book-item[data-book-id="${NEW_BOOK.asin}"]`)).toHaveCount(0);
    await expect.poll(() => dialogMessages).toEqual([expect.stringContaining('保存できませんでした')]);
});

test('一覧を本の配列として読めなければ、蔵書は表示したまま、取り込んでいないことと理由を知らせる', async ({ page }) => {
    await page.route('**/data/kindle.json', route => route.fulfill({ body: '{"壊れた": ', contentType: 'application/json' }));

    await openAndWaitForAutoImport(page, () => page.goto('/'), FIXTURE_BOOK_COUNT);

    await expect(notice(page)).toContainText('自動の取り込みをしていません');
    await expect(notice(page)).toContainText('JSON として読めません');
    await expect(page.locator('.book-item')).not.toHaveCount(0);
});

test('取得の記録を読めなければ、読めなかったことを知らせる', async ({ page }) => {
    await serveFetchStatus(page, '{"succeeded": "たぶん"}');

    await openAndWaitForAutoImport(page, () => page.goto('/'), FIXTURE_BOOK_COUNT);

    await expect(notice(page)).toContainText('取得した結果の記録を読めません');
});

test('一覧も取得の記録も置かれていなければ、何も取り込まず、知らせも出さない', async ({ page }) => {
    await openAndWaitForAutoImport(page, () => page.goto('/'), FIXTURE_BOOK_COUNT);

    await expect(notice(page)).toBeHidden();
    expect(await page.evaluate(() => ({ ...localStorage }))).toEqual({});
});
