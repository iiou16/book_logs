// @ts-check
// 本・本棚・メモ・星評価・設定を画面から変えたときに、保存されて、開き直しても残るかを確かめる E2E テスト
const { test, expect } = require('@playwright/test');
const {
    FIXTURE_BOOK_COUNT, serveFixtureData, waitForBookshelf, reloadWithConfig
} = require('./fixture-data');

const LIBRARY_KEY = 'bookLog_library';
const USER_DATA_KEY = 'bookLog_userData';
const BOOK_ID = 'B000000006';
const OTHER_BOOK_ID = 'B000000007';
const RENAMED_BOOK_ID = 'B0RENAMED1';

/**
 * ブラウザに保存されているユーザーデータを読む。
 * @param {import('@playwright/test').Page} page
 */
async function readStoredUserData(page) {
    return page.evaluate(key => JSON.parse(localStorage.getItem(key)), USER_DATA_KEY);
}

/**
 * ブラウザに保存されている蔵書の、本の ID を読む。
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<string[]>}
 */
async function readStoredBookIds(page) {
    return page.evaluate(key => JSON.parse(localStorage.getItem(key)).books.map(book => book.bookId), LIBRARY_KEY);
}

/**
 * 本の詳細画面を、編集モードで開く。メモ、星評価、本棚、削除の操作は、編集モードにだけ出る。
 * @param {import('@playwright/test').Page} page
 * @param {string} bookId
 */
async function openBookDetailForEdit(page, bookId) {
    await page.locator(`.book-item[data-book-id="${bookId}"] .detail-link`).first().click();
    await expect(page.locator('#book-modal .book-detail')).toBeVisible();
    await page.locator('#book-modal .edit-mode-btn').click();
    await expect(page.locator('#book-modal .rating-section')).toBeVisible();
}

/**
 * 本棚管理の画面から、本棚を作る。
 * @param {import('@playwright/test').Page} page
 * @param {string} name - 本棚の名前
 * @returns {Promise<string>} 作った本棚の ID
 */
async function createBookshelf(page, name) {
    await page.locator('#manage-bookshelves').click();
    await page.locator('#add-bookshelf').click();
    await page.locator('#bookshelf-name').fill(name);
    await page.locator('#save-bookshelf-form').click();
    await expect(page.locator('#bookshelves-list')).toContainText(name);
    await page.locator('#bookshelf-modal-close').click();
    const { bookshelves } = await readStoredUserData(page);
    return bookshelves.find(bookshelf => bookshelf.name === name).id;
}

/**
 * 詳細画面から、本を本棚に足す。
 * @param {import('@playwright/test').Page} page
 * @param {string} bookId
 * @param {string} bookshelfId
 */
async function addBookToBookshelf(page, bookId, bookshelfId) {
    await openBookDetailForEdit(page, bookId);
    await page.locator(`#bookshelf-select-${bookId}`).selectOption(bookshelfId);
    await page.locator('#book-modal .add-to-bookshelf').click();
    await expect.poll(async () => (await readStoredUserData(page)).bookshelves[0].books).toContain(bookId);
    await page.locator('#modal-close').click();
}

/**
 * ブラウザに保存されているユーザーデータの一部を書き換えてから、開き直す。
 * @param {import('@playwright/test').Page} page
 * @param {Object} changes - 書き換える項目と値
 */
async function reloadWithStoredUserData(page, changes) {
    await page.evaluate(([key, userDataChanges]) => {
        const userData = { ...JSON.parse(localStorage.getItem(key)), ...userDataChanges };
        localStorage.setItem(key, JSON.stringify(userData));
    }, [USER_DATA_KEY, changes]);
    await page.reload();
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
}

test.beforeEach(async ({ page }) => {
    // 操作の確認と完了は confirm と alert で出るので、閉じて進める
    page.on('dialog', dialog => dialog.accept());
    await serveFixtureData(page);
    await page.route('https://images-na.ssl-images-amazon.com/**', route => route.abort());
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
});

test('メモを書いて欄から離れると保存され、開き直しても残る', async ({ page }) => {
    await openBookDetailForEdit(page, BOOK_ID);

    await page.locator('#book-modal .note-textarea').fill('読み終えた');
    await page.locator('#book-modal .note-textarea').blur();

    await expect.poll(async () => (await readStoredUserData(page)).notes[BOOK_ID]).toEqual({ memo: '読み終えた', rating: 0 });
    await page.reload();
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
    expect((await readStoredUserData(page)).notes[BOOK_ID].memo).toBe('読み終えた');
});

test('星を付けると保存され、リセットすると未評価に戻る', async ({ page }) => {
    await openBookDetailForEdit(page, BOOK_ID);

    const cardStars = page.locator(`.book-item[data-book-id="${BOOK_ID}"] .book-rating .stars`);

    await page.locator('#book-modal .star-rating .star[data-rating="4"]').click();
    await expect.poll(async () => (await readStoredUserData(page)).notes[BOOK_ID].rating).toBe(4);
    await expect(cardStars).toHaveText('⭐⭐⭐⭐');
    await page.locator('#book-modal .rating-reset').click();

    await expect.poll(async () => (await readStoredUserData(page)).notes[BOOK_ID].rating).toBe(0);
    await expect(cardStars).toHaveCount(0);
});

test('本棚を作り、名前を変え、消せる', async ({ page }) => {
    const bookshelfId = await createBookshelf(page, '積読');
    await expect(page.locator(`#bookshelf-selector option[value="${bookshelfId}"]`)).toHaveText(/積読/);

    await page.locator('#manage-bookshelves').click();
    await page.locator(`.edit-bookshelf[data-id="${bookshelfId}"]`).click();
    await page.locator('#bookshelf-name').fill('読了');
    await page.locator('#save-bookshelf-form').click();
    await expect.poll(async () => (await readStoredUserData(page)).bookshelves.map(bookshelf => bookshelf.name)).toEqual(['読了']);

    await page.locator(`.delete-bookshelf[data-id="${bookshelfId}"]`).click();
    await expect.poll(async () => (await readStoredUserData(page)).bookshelves).toEqual([]);
    await expect(page.locator(`#bookshelf-selector option[value="${bookshelfId}"]`)).toHaveCount(0);
});

test('本を本棚に足すと、その本棚に切り替えたときにその本だけが出て、外すと出なくなる', async ({ page }) => {
    const bookshelfId = await createBookshelf(page, '積読');

    await addBookToBookshelf(page, BOOK_ID, bookshelfId);
    await page.locator('#bookshelf-selector').selectOption(bookshelfId);
    await expect(page.locator('.book-item')).toHaveCount(1);

    await openBookDetailForEdit(page, BOOK_ID);
    await page.locator('#book-modal .remove-from-bookshelf').click();
    await expect.poll(async () => (await readStoredUserData(page)).bookshelves[0].books).toEqual([]);
    await expect(page.locator('.book-item')).toHaveCount(0);
});

test('本を消すと、蔵書・メモ・本棚・並び順・シリーズ設定のすべてから消える', async ({ page }) => {
    const bookshelfId = await createBookshelf(page, '積読');
    await addBookToBookshelf(page, BOOK_ID, bookshelfId);
    await reloadWithStoredUserData(page, {
        notes: { [BOOK_ID]: { memo: 'メモ', rating: 3 } },
        bookOrder: { all: [OTHER_BOOK_ID, BOOK_ID] },
        seriesOverrides: { [BOOK_ID]: { excluded: true } }
    });

    await openBookDetailForEdit(page, BOOK_ID);
    await page.locator('#book-modal .delete-btn').click();
    await expect(page.locator(`.book-item[data-book-id="${BOOK_ID}"]`)).toHaveCount(0);

    expect(await readStoredBookIds(page)).not.toContain(BOOK_ID);
    const userData = await readStoredUserData(page);
    expect(userData.notes).toEqual({});
    expect(userData.bookshelves[0].books).toEqual([]);
    expect(userData.bookOrder).toEqual({ all: [OTHER_BOOK_ID] });
    expect(userData.seriesOverrides).toEqual({});
});

test('オリジナル商品コードを変えると、メモ・本棚・並び順・シリーズ設定が新しいコードに付け替わる', async ({ page }) => {
    const bookshelfId = await createBookshelf(page, '積読');
    await addBookToBookshelf(page, BOOK_ID, bookshelfId);
    await reloadWithStoredUserData(page, {
        notes: { [BOOK_ID]: { memo: 'メモ', rating: 3 } },
        bookOrder: { all: [OTHER_BOOK_ID, BOOK_ID] },
        seriesOverrides: { [BOOK_ID]: { excluded: true } }
    });

    await openBookDetailForEdit(page, BOOK_ID);
    await page.locator('#book-modal .edit-original-asin').fill(RENAMED_BOOK_ID);
    await page.locator('#book-modal .save-book-changes').click();
    await expect(page.locator(`.book-item[data-book-id="${RENAMED_BOOK_ID}"]`).first()).toBeVisible();

    expect(await readStoredBookIds(page)).toContain(RENAMED_BOOK_ID);
    expect(await readStoredBookIds(page)).not.toContain(BOOK_ID);
    const userData = await readStoredUserData(page);
    expect(userData.notes).toEqual({ [RENAMED_BOOK_ID]: { memo: 'メモ', rating: 3 } });
    expect(userData.bookshelves[0].books).toEqual([RENAMED_BOOK_ID]);
    expect(userData.bookOrder).toEqual({ all: [OTHER_BOOK_ID, RENAMED_BOOK_ID] });
    expect(userData.seriesOverrides).toEqual({ [RENAMED_BOOK_ID]: { excluded: true } });
});

test('本をドラッグして別の本の前に動かすと、その並び順が保存される', async ({ page }) => {
    await page.locator('#series-grouping').uncheck();
    const dragged = page.locator('.book-item[data-book-id="B000000007"]');
    const target = page.locator('.book-item[data-book-id="B000000001"]');

    await dragged.dragTo(target);

    await expect.poll(async () => (await readStoredUserData(page)).bookOrder.all?.slice(0, 2))
        .toEqual(['B000000007', 'B000000001']);
    await expect(page.locator('.book-item').first()).toHaveAttribute('data-book-id', 'B000000007');
});

test('本棚をドラッグして別の本棚の位置に動かすと、その順が保存される', async ({ page }) => {
    await createBookshelf(page, '棚 1');
    await createBookshelf(page, '棚 2');
    await page.locator('#manage-bookshelves').click();
    const items = page.locator('#bookshelves-list .bookshelf-item');

    await items.nth(1).dragTo(items.nth(0));

    await expect.poll(async () => (await readStoredUserData(page)).bookshelves.map(bookshelf => bookshelf.name))
        .toEqual(['棚 2', '棚 1']);
    await expect(items.first()).toContainText('棚 2');
});

test('シリーズの全巻を本棚に足し、全巻を外せる', async ({ page }) => {
    await createBookshelf(page, '積読');
    await page.locator('.series-item .series-cover-link').first().click();
    await page.locator('#series-bookshelf-select').selectOption({ index: 1 });

    await page.locator('#add-series-to-bookshelf').click();
    await expect.poll(async () => (await readStoredUserData(page)).bookshelves[0].books.length).toBeGreaterThan(1);

    await page.locator('#series-bookshelf-select').selectOption({ index: 1 });
    await page.locator('#remove-series-from-bookshelf').click();
    await expect.poll(async () => (await readStoredUserData(page)).bookshelves[0].books).toEqual([]);
});

test('公開する本棚の共有ページを作ると、作ったページの情報が本棚に保存される', async ({ page }) => {
    await page.locator('#manage-bookshelves').click();
    await page.locator('#add-bookshelf').click();
    await page.locator('#bookshelf-name').fill('公開棚');
    await page.locator('#bookshelf-is-public').check();
    await page.locator('#save-bookshelf-form').click();
    const downloadPromise = page.waitForEvent('download');

    await page.locator('#bookshelves-list .share-bookshelf').click();
    await downloadPromise;

    await expect.poll(async () => (await readStoredUserData(page)).bookshelves[0].staticPageInfo?.filename)
        .toMatch(/^bookshelf_\d+\.html$/);
});

test('本棚の一覧の表紙の表示を切り替えると保存される', async ({ page }) => {
    await createBookshelf(page, '積読');
    await page.reload();
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

    await page.locator('#toggle-bookshelf-display').click();

    await expect.poll(async () => (await readStoredUserData(page)).settings.showImagesInOverview).toBe(false);
});

test('表紙の大きさ・1 ページの冊数・シリーズのまとめを変えると保存される', async ({ page }) => {
    await page.locator('#cover-size').selectOption('large');
    await page.locator('#books-per-page').selectOption('25');
    await page.locator('#series-grouping').uncheck();

    await expect.poll(async () => {
        const { coverSize, booksPerPage, enableSeriesGrouping } = (await readStoredUserData(page)).settings;
        return { coverSize, booksPerPage, enableSeriesGrouping };
    }).toEqual({ coverSize: 'large', booksPerPage: 25, enableSeriesGrouping: false });
    await expect(page.locator('#bookshelf')).toHaveClass(/size-large/);
});

test('「全て表示」を選ぶと、蔵書のすべての本が 1 ページに出る', async ({ page }) => {
    await page.locator('#series-grouping').uncheck();

    await page.locator('#books-per-page').selectOption('all');

    await expect(page.locator('.book-item')).toHaveCount(FIXTURE_BOOK_COUNT);
    await expect.poll(async () => (await readStoredUserData(page)).settings.booksPerPage).toBe('all');
});

test('蔵書をクリアすると、本・本棚・メモは消え、表示の設定は残る', async ({ page }) => {
    await createBookshelf(page, '積読');
    await page.locator('#cover-size').selectOption('large');
    await openBookDetailForEdit(page, BOOK_ID);
    await page.locator('#book-modal .star-rating .star[data-rating="4"]').click();
    await page.locator('#modal-close').click();

    await page.locator('#clear-library').click();
    await waitForBookshelf(page, 0);

    await expect(page.locator('#bookshelf .book-item')).toHaveCount(0);
    expect(await readStoredBookIds(page)).toEqual([]);
    const userData = await readStoredUserData(page);
    expect({ bookshelves: userData.bookshelves, notes: userData.notes, bookOrder: userData.bookOrder }).toEqual({
        bookshelves: [], notes: {}, bookOrder: {}
    });
    expect(userData.settings.coverSize).toBe('large');
});

test('商品コードを入れて本を手で足すと、蔵書に入って保存される', async ({ page }) => {
    await page.locator('#add-book-manually').click();
    await page.locator('#manual-asin').fill('B0NEWBOOK1');
    await page.locator('#manual-title').fill('足した本');
    await page.locator('#manual-authors').fill('著者Z');

    await page.locator('#add-manually').click();

    await waitForBookshelf(page, FIXTURE_BOOK_COUNT + 1);
    await expect(page.locator('#add-book-results')).toContainText('タイトル: 足した本');
    await expect(page.locator('#add-book-results')).toContainText('商品コード: B0NEWBOOK1');
    expect(await readStoredBookIds(page)).toContain('B0NEWBOOK1');
});

test('Google Play Books の本を足すと、蔵書に入って保存される', async ({ page }) => {
    await page.locator('#add-book-manually').click();
    await page.locator('#tab-google').click();
    await page.locator('#google-volume-id').fill('-DFzEAAAQBAJ');
    await page.locator('#google-title').fill('Google の本');

    await page.locator('#add-from-google').click();

    await waitForBookshelf(page, FIXTURE_BOOK_COUNT + 1);
    expect(await readStoredBookIds(page)).toContain('-DFzEAAAQBAJ');
});

test('操作を反映できなかったら、その理由を知らせる', async ({ page }) => {
    const messages = [];
    page.removeAllListeners('dialog');
    page.on('dialog', dialog => {
        messages.push(dialog.message());
        return dialog.accept();
    });

    // 選択欄にない大きさを選ばせて、設定として受け付けられない値を保存させる
    await page.locator('#cover-size').evaluate(select => select.add(new Option('特大', 'huge')));
    await page.locator('#cover-size').selectOption('huge');

    await expect.poll(() => messages).toHaveLength(1);
    expect(messages[0]).toContain('操作を反映できませんでした');
    expect(messages[0]).toContain('coverSize');
});

test('ページ送りのボタンを押すと、そのページの本を表示する', async ({ page }) => {
    await reloadWithConfig(page, { enableSeriesGrouping: false, booksPerPage: 4 }, FIXTURE_BOOK_COUNT);
    const firstPageBookIds = await page.locator('#bookshelf .book-item').evaluateAll(
        cards => cards.map(card => card.dataset.bookId)
    );

    await page.locator('#pagination button', { hasText: '次へ' }).click();

    await expect(page.locator('#pagination .current-page')).toHaveText('2');
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(4);
    await expect(page.locator(`#bookshelf .book-item[data-book-id="${firstPageBookIds[0]}"]`)).toHaveCount(0);
    await page.locator('#pagination button', { hasText: /^3$/ }).click();
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(FIXTURE_BOOK_COUNT - 8);
    await page.locator('#pagination button', { hasText: '前へ' }).click();
    await expect(page.locator('#pagination .current-page')).toHaveText('2');
});

test('共有ページを作った後の画面で、URL をコピーして閉じられる', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.locator('#manage-bookshelves').click();
    await page.locator('#add-bookshelf').click();
    await page.locator('#bookshelf-name').fill('公開棚');
    await page.locator('#bookshelf-is-public').check();
    await page.locator('#save-bookshelf-form').click();
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#bookshelves-list .share-bookshelf').click();
    await downloadPromise;
    const pageUrl = await page.locator('#share-results .generation-info a').getAttribute('href');

    await page.locator('#share-results .copy-static-page-url').click();
    await page.locator('#share-results .close-static-share').click();

    expect(pageUrl).toMatch(/\/static\/bookshelf_\d+\.html$/);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(pageUrl);
    await expect(page.locator('#static-share-modal')).not.toHaveClass(/show/);
});

test('共有ページを作れなかったら理由を表示し、再試行を押すと作る前の画面に戻る', async ({ page }) => {
    await page.locator('#manage-bookshelves').click();
    await page.locator('#add-bookshelf').click();
    await page.locator('#bookshelf-name').fill('公開棚');
    await page.locator('#bookshelf-is-public').check();
    await page.locator('#save-bookshelf-form').click();
    await page.route('**/templates/bookshelf-template.html', route => route.fulfill({ body: '<b>{{UNKNOWN_NAME}}</b>' }));

    await page.locator('#bookshelves-list .share-bookshelf').click();

    await expect(page.locator('#share-results .error-message'))
        .toContainText('エラー: 共有ページのテンプレートに、知らない置き換え箇所があります: {{UNKNOWN_NAME}}');
    await page.locator('#share-results .retry-static-share').click();
    await expect(page.locator('#share-generation-form')).toBeVisible();
    await expect(page.locator('#share-results')).toBeHidden();
});

test('シリーズをまとめているときは、まとめた後の数でページを数え、空のページを作らない', async ({ page }) => {
    // テスト用の蔵書 11 冊は、3 つのシリーズ（7 冊）とそれ以外の 4 冊で、まとめると 7 つになる
    await reloadWithConfig(page, { booksPerPage: 4 }, FIXTURE_BOOK_COUNT);

    await expect(page.locator('#bookshelf .book-item')).toHaveCount(4);
    await expect(page.locator('#pagination button[data-page]', { hasText: /^\d+$/ })).toHaveText(['1', '2']);
    await page.locator('#pagination button', { hasText: '次へ' }).click();
    await expect(page.locator('#bookshelf .book-item')).toHaveCount(3);
    await expect(page.locator('#pagination .next-page')).toBeDisabled();
});
