// @ts-check
// Kindle のファイルから本を選んで取り込む画面を、ブラウザで実際に操作して確かめる E2E テスト
const { test, expect } = require('@playwright/test');
const { FIXTURE_BOOK_COUNT, serveFixtureData, waitForBookshelf } = require('./fixture-data');

/*
 * 取り込みを確かめる 1 回目と 2 回目のファイルの中身。テスト用の蔵書（bookId が B で始まる）と
 * bookId が重ならないようにして、どの本も「既にインポート済み」としてチェックできなくならないようにする。
 * 1 回目と 2 回目で別の本にして、2 回目に読んだファイルの本が取り込まれることを見分ける。
 */
const FIRST_FILE_BOOKS = [
    { bookId: 'K000000001', title: '取り込み物語 1', authors: '著者K', acquiredTime: 1700000000000, readStatus: 'UNKNOWN', productImage: '' }
];
const SECOND_FILE_BOOKS = [
    { bookId: 'K000000002', title: '取り込み物語 2', authors: '著者K', acquiredTime: 1700000000000, readStatus: 'UNKNOWN', productImage: '' },
    { bookId: 'K000000003', title: '取り込み物語 3', authors: '著者K', acquiredTime: 1700000000000, readStatus: 'UNKNOWN', productImage: '' }
];
/*
 * 蔵書に無い本 1 冊と、テスト用の蔵書と同じ bookId の「冒険譚 1」1 冊が入ったファイル。
 * 「冒険譚 1」は「既にインポート済み」と判定され、選べなくなる。
 */
const NEW_AND_EXISTING_FILE_BOOKS = [
    { bookId: 'K000000004', title: '取り込み物語 4', authors: '著者K', acquiredTime: 1700000000000, readStatus: 'UNKNOWN', productImage: '' },
    { bookId: 'B000000001', title: '冒険譚 1', authors: '著者A', acquiredTime: 1700000000000, readStatus: 'READ', productImage: '' }
];
/*
 * bookId の代わりに asin を持つ古い形式のファイル。asin がテスト用の蔵書の「冒険譚 1」の bookId と同じなので、
 * 取り込み処理と同じく「既にインポート済み」と判定されるはずの本。
 */
const LEGACY_ASIN_FILE_BOOKS = [
    { asin: 'B000000001', title: '冒険譚 1', authors: '著者A', acquiredTime: 1700000000000, readStatus: 'READ', productImage: '' }
];

/**
 * 「Kindleインポート」からファイルを選んで読み込み、本を選ぶ画面を出す。
 * @param {import('@playwright/test').Page} page
 * @param {object[]} books - 読み込ませる Kindle 形式の本の配列
 */
async function openBookSelection(page, books) {
    await page.locator('#import-kindle').click();
    await page.locator('#kindle-file-input').setInputFiles({
        name: 'kindle.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(books))
    });
    await page.locator('#import-from-file').click();
    await expect(page.locator('#book-selection')).toBeVisible();
}

/**
 * 1 回目のファイルで本を選ぶ画面を開き、キャンセルしてから取り込み画面も閉じる。
 * 画面を開き直したときに操作の処理が重ねて登録されていないかを確かめるため、2 回目を開く前に呼ぶ。
 * @param {import('@playwright/test').Page} page
 */
async function openAndCloseBookSelection(page) {
    await openBookSelection(page, FIRST_FILE_BOOKS);
    await page.locator('#cancel-import').click();
    await page.locator('#import-modal-close').click();
    await expect(page.locator('#import-modal')).toBeHidden();
}

/**
 * 1 回目のファイルの本を選んで取り込み、取り込み画面を閉じる。
 * 取り込みを終えた後に取り込み画面を開き直したときの状態を確かめるため、開き直す前に呼ぶ。
 * @param {import('@playwright/test').Page} page
 */
async function importFirstFileAndCloseModal(page) {
    await openBookSelection(page, FIRST_FILE_BOOKS);
    await page.locator('#select-all-books').click();
    await page.locator('#import-selected-books').click();
    await expect(page.locator('#book-selection')).toBeHidden();
    await page.locator('#import-modal-close').click();
    await expect(page.locator('#import-modal')).toBeHidden();
}

/**
 * 呼ばれた回数を数えるメソッド。window.bookshelf から辿るパスで表す。
 * @typedef {'importView.importSelectedBooks' | 'importView.cancelImport' | 'importView.updateSelectedCount'} CountedMethodPath
 */

/**
 * 本棚の指定したメソッドが呼ばれた回数を数え始める。呼び出しそのものは元のメソッドに任せる。
 * 数えた回数は readCallCount で読む。
 * @param {import('@playwright/test').Page} page
 * @param {CountedMethodPath} methodPath
 */
async function countCalls(page, methodPath) {
    await page.evaluate(path => {
        const names = path.split('.');
        const methodName = names.pop();
        const owner = names.reduce((object, name) => object[name], window.bookshelf);
        const originalMethod = owner[methodName].bind(owner);
        window.callCounts = { ...window.callCounts, [path]: 0 };
        owner[methodName] = (...args) => {
            window.callCounts[path]++;
            return originalMethod(...args);
        };
    }, methodPath);
}

/**
 * countCalls で数え始めてから、メソッドが呼ばれた回数を返す。
 * @param {import('@playwright/test').Page} page
 * @param {CountedMethodPath} methodPath - countCalls に渡したもの
 */
async function readCallCount(page, methodPath) {
    return page.evaluate(path => window.callCounts[path], methodPath);
}

test.beforeEach(async ({ page }) => {
    await serveFixtureData(page);
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
});

test('再読み込みせずに選択画面を開き直しても、「選択した本をインポート」1 回で取り込みは 1 回だけ走る', async ({ page }) => {
    await openAndCloseBookSelection(page);
    await openBookSelection(page, SECOND_FILE_BOOKS);
    await countCalls(page, 'importView.importSelectedBooks');

    await page.locator('#select-all-books').click();
    await page.locator('#import-selected-books').click();

    await expect(page.locator('#book-selection')).toBeHidden();
    expect(await readCallCount(page, 'importView.importSelectedBooks')).toBe(1);
});

test('再読み込みせずに選択画面を開き直してから取り込むと、2 回目に読んだファイルの本が取り込まれる', async ({ page }) => {
    await openAndCloseBookSelection(page);
    await openBookSelection(page, SECOND_FILE_BOOKS);

    await page.locator('#select-all-books').click();
    await page.locator('#import-selected-books').click();

    await expect(page.locator('#book-selection')).toBeHidden();
    const importedBookIds = await page.evaluate(() =>
        window.bookshelf.books.map(book => book.bookId).filter(bookId => bookId.startsWith('K')).sort());
    expect(importedBookIds).toEqual(['K000000002', 'K000000003']);
});

test('再読み込みせずに選択画面を開き直しても、「全て選択」1 回で処理は 1 回だけ走る', async ({ page }) => {
    await openAndCloseBookSelection(page);
    await openBookSelection(page, SECOND_FILE_BOOKS);
    await countCalls(page, 'importView.updateSelectedCount');

    await page.locator('#select-all-books').click();

    await expect(page.locator('#selected-count')).toHaveText('2');
    expect(await readCallCount(page, 'importView.updateSelectedCount')).toBe(1);
});

test('再読み込みせずに選択画面を開き直しても、「全て解除」1 回で処理は 1 回だけ走る', async ({ page }) => {
    await openAndCloseBookSelection(page);
    await openBookSelection(page, SECOND_FILE_BOOKS);
    await page.locator('#select-all-books').click();
    await countCalls(page, 'importView.updateSelectedCount');

    await page.locator('#deselect-all-books').click();

    await expect(page.locator('#selected-count')).toHaveText('0');
    expect(await readCallCount(page, 'importView.updateSelectedCount')).toBe(1);
});

test('再読み込みせずに選択画面を開き直しても、「キャンセル」1 回でキャンセルは 1 回だけ走る', async ({ page }) => {
    await openAndCloseBookSelection(page);
    await openBookSelection(page, SECOND_FILE_BOOKS);
    await countCalls(page, 'importView.cancelImport');

    await page.locator('#cancel-import').click();

    await expect(page.locator('#book-selection')).toBeHidden();
    expect(await readCallCount(page, 'importView.cancelImport')).toBe(1);
});

test('本を取り込んだ後に再読み込みせずに取り込み画面を開き直すと、ファイルを選ぶ欄から始まる',async ({ page }) => {
    await importFirstFileAndCloseModal(page);

    await page.locator('#import-kindle').click();

    await expect(page.locator('.import-options')).toBeVisible();
    await expect(page.locator('#book-selection')).toBeHidden();
});

test('本を取り込んだ後に再読み込みせずに別のファイルを選ぶと、続けてそのファイルの本を取り込める', async ({ page }) => {
    await importFirstFileAndCloseModal(page);
    await openBookSelection(page, SECOND_FILE_BOOKS);

    await page.locator('#select-all-books').click();
    await page.locator('#import-selected-books').click();

    await expect(page.locator('#book-selection')).toBeHidden();
    const importedBookIds = await page.evaluate(() =>
        window.bookshelf.books.map(book => book.bookId).filter(bookId => bookId.startsWith('K')).sort());
    expect(importedBookIds).toEqual(['K000000001', 'K000000002', 'K000000003']);
});

test('本を選ぶ画面のまま取り込み画面を閉じて開き直すと、ファイルを選ぶ欄から始まる', async ({ page }) => {
    await openBookSelection(page, FIRST_FILE_BOOKS);
    await page.locator('#import-modal-close').click();
    await expect(page.locator('#import-modal')).toBeHidden();

    await page.locator('#import-kindle').click();

    await expect(page.locator('.import-options')).toBeVisible();
    await expect(page.locator('#book-selection')).toBeHidden();
});

test('蔵書より冊数が少なく、蔵書に無い本だけのファイルを選ぶと、新規にその冊数、インポート済みに 0 冊が出る', async ({ page }) => {
    await openBookSelection(page, FIRST_FILE_BOOKS);

    await expect(page.locator('#book-list-stats'))
        .toHaveText('📊 総数: 1冊 | 新規: 1冊 | インポート済み: 0冊 | 表示中: 1冊');
});

test('蔵書にある本を含むファイルを選ぶと、インポート済みにファイルの本のうち登録済みの冊数が出る', async ({ page }) => {
    await openBookSelection(page, NEW_AND_EXISTING_FILE_BOOKS);

    await expect(page.locator('#book-list-stats'))
        .toHaveText('📊 総数: 2冊 | 新規: 1冊 | インポート済み: 1冊 | 表示中: 1冊');
});

test('「インポート済みの本を非表示にする」を外しても、新規とインポート済みの冊数は変わらず表示中だけが変わる', async ({ page }) => {
    await openBookSelection(page, NEW_AND_EXISTING_FILE_BOOKS);
    await expect(page.locator('#book-list-stats'))
        .toHaveText('📊 総数: 2冊 | 新規: 1冊 | インポート済み: 1冊 | 表示中: 1冊');

    await page.locator('#hide-existing-books').uncheck();

    await expect(page.locator('#book-list-stats'))
        .toHaveText('📊 総数: 2冊 | 新規: 1冊 | インポート済み: 1冊 | 表示中: 2冊');
});

test('bookId の代わりに asin を持つ古い形式の本も、蔵書にあればインポート済みに数える', async ({ page }) => {
    await openBookSelection(page, LEGACY_ASIN_FILE_BOOKS);

    await expect(page.locator('#book-list-stats'))
        .toHaveText('📊 総数: 1冊 | 新規: 0冊 | インポート済み: 1冊 | 表示中: 0冊');
});

test('bookId の代わりに asin を持つ古い形式の本も、蔵書にあれば選べないようにする', async ({ page }) => {
    await openBookSelection(page, LEGACY_ASIN_FILE_BOOKS);

    await page.locator('#hide-existing-books').uncheck();

    await expect(page.locator('#book-list input[type="checkbox"]')).toBeDisabled();
});

/**
 * 通知の文面を集め始める。
 * @param {import('@playwright/test').Page} page
 * @returns {string[]} 出た通知の文面が、出た順に入っていく配列
 */
function collectDialogMessages(page) {
    const messages = [];
    page.on('dialog', async dialog => {
        messages.push(dialog.message());
        await dialog.accept();
    });
    return messages;
}

test('ファイルを選ばずに「ファイルをインポート」を押すと、ファイルを選ぶように知らせる', async ({ page }) => {
    const messages = collectDialogMessages(page);
    await page.locator('#import-kindle').click();

    await page.locator('#import-from-file').click();

    await expect.poll(() => messages).toEqual(['📁 ファイルを選択してください']);
    await expect(page.locator('#book-selection')).toBeHidden();
});

test('JSON でないファイルを選ぶと、読み込みに失敗したことを知らせて、本を選ぶ画面を出さない', async ({ page }) => {
    const messages = collectDialogMessages(page);
    await page.locator('#import-kindle').click();
    await page.locator('#kindle-file-input').setInputFiles({
        name: 'kindle.json', mimeType: 'application/json', buffer: Buffer.from('これは JSON ではない')
    });

    await page.locator('#import-from-file').click();

    await expect.poll(() => messages).toHaveLength(1);
    expect(messages[0]).toContain('❌ ファイルの読み込みに失敗しました');
    await expect(page.locator('#book-selection')).toBeHidden();
});

test('選んだ本を取り込むと、Kindle から取り込んだ本として蔵書に入り、結果に冊数を出す', async ({ page }) => {
    await openBookSelection(page, SECOND_FILE_BOOKS);
    await page.locator('#book-list input[type="checkbox"]').first().check();

    await page.locator('#import-selected-books').click();

    await expect(page.locator('#import-results .stat-value')).toHaveText(['1', '1', '0']);
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT + 1);
    const importedBook = await page.evaluate(() =>
        window.bookshelf.session.books.find(book => book.bookId === 'K000000002'));
    expect(importedBook).toMatchObject({ title: '取り込み物語 2', authors: '著者K', source: 'kindle_import' });
});

for (const [name, content, reason] of [
    ['本の配列でない', { books: [] }, '本の配列ではありません'],
    ['ID のない本がある', [FIRST_FILE_BOOKS[0], { title: 'ID のない本' }], '2 件目を本として読めません']
]) {
    test(`${name}ファイルを選ぶと、読めない理由を知らせて、本を選ぶ画面を出さない`, async ({ page }) => {
        const messages = collectDialogMessages(page);
        await page.locator('#import-kindle').click();
        await page.locator('#kindle-file-input').setInputFiles({
            name: 'kindle.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(content))
        });

        await page.locator('#import-from-file').click();

        await expect.poll(() => messages).toHaveLength(1);
        expect(messages[0]).toContain(`❌ ファイルの読み込みに失敗しました: ${reason}`);
        await expect(page.locator('#book-selection')).toBeHidden();
    });
}

test('インポート済みの本を隠したまま、後ろにある新しい本を選んで取り込むと、選んだ本が蔵書に入る', async ({ page }) => {
    const [newBook, existingBook] = NEW_AND_EXISTING_FILE_BOOKS;
    await openBookSelection(page, [existingBook, newBook]);
    await expect(page.locator('#book-list .book-selection-item')).toHaveCount(1);
    await page.locator('#book-list input[type="checkbox"]').check();

    await page.locator('#import-selected-books').click();

    await waitForBookshelf(page, FIXTURE_BOOK_COUNT + 1);
    const titles = await page.evaluate(() => window.bookshelf.session.books.map(book => book.title));
    expect(titles).toContain(newBook.title);
});

test('取り込んだ本を保存できなかったら、保存できなかったことを知らせて、取り込んだとは出さない', async ({ page }) => {
    const messages = collectDialogMessages(page);
    await openBookSelection(page, FIRST_FILE_BOOKS);
    await page.locator('#select-all-books').click();
    await page.evaluate(() => {
        Storage.prototype.setItem = () => {
            throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        };
    });

    await page.locator('#import-selected-books').click();

    await expect.poll(() => messages).toHaveLength(1);
    expect(messages[0]).toContain('保存できませんでした');
    await expect(page.locator('#import-results')).toBeHidden();
    await expect(page.locator('#import-selected-books')).toBeEnabled();
});
