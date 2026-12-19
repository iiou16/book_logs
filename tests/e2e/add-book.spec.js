// @ts-check
// 本を手で足す画面（商品コード、Google Play Books）を、画面から操作して確かめる E2E テスト
const { test, expect } = require('@playwright/test');
const { FIXTURE_BOOK_COUNT, serveFixtureData, waitForBookshelf } = require('./fixture-data');

const NEW_ASIN = 'B0NEWBOOK1';
const EXISTING_ASIN = 'B000000001';
const VOLUME_ID = '-DFzEAAAQBAJ';
const GOOGLE_VOLUME = {
    volumeInfo: {
        title: '見つかった本', authors: ['著者X', '著者Y'],
        imageLinks: { thumbnail: 'https://books.example/thumbnail.jpg', large: 'https://books.example/large.jpg' }
    }
};

/** @type {string[]} テストの中で出た通知の文面 */
let dialogMessages;

test.beforeEach(async ({ page }) => {
    dialogMessages = [];
    page.on('dialog', async dialog => {
        dialogMessages.push(dialog.message());
        await dialog.accept();
    });
    await serveFixtureData(page);
    await page.route('https://images-na.ssl-images-amazon.com/**', route => route.abort());
    await page.route('https://books.example/**', route => route.abort());
    // 答えを差し込んでいない問い合わせが、実際の Google Books に出ていかないようにする。後から登録した差し込みが先に使われる
    await page.route('https://www.googleapis.com/**', route => route.abort());
    await page.goto('/');
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
    await page.locator('#add-book-manually').click();
});

/**
 * Google Books の検索（商品コードから探す問い合わせ）に、決まった答えを返させる。
 * @param {import('@playwright/test').Page} page
 * @param {{isbn: Object[], keyword: Object[]}} results - ISBN としての検索と、語としての検索で返す本
 */
async function serveGoogleBooksSearch(page, results) {
    await page.route(/^https:\/\/www\.googleapis\.com\/books\/v1\/volumes\?/, route => {
        const query = new URL(route.request().url()).searchParams.get('q');
        return route.fulfill({ json: { items: query.startsWith('isbn:') ? results.isbn : results.keyword } });
    });
}

/**
 * 蔵書にある本を、動いているアプリから読む。
 * @param {import('@playwright/test').Page} page
 * @param {string} bookId
 * @returns {Promise<Object|undefined>}
 */
async function readBook(page, bookId) {
    return page.evaluate(id => window.bookshelf.session.books.find(book => book.bookId === id), bookId);
}

/**
 * これ以降の、ブラウザへの保存を失敗させる。
 * @param {import('@playwright/test').Page} page
 */
async function failStorageWrites(page) {
    await page.evaluate(() => {
        Storage.prototype.setItem = () => {
            throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        };
    });
}

/**
 * Google Books の、ボリューム ID の本の問い合わせを、答えを返すように言われるまで待たせる。
 * @param {import('@playwright/test').Page} page
 * @param {string} volumeId
 * @returns {Promise<{respond: function(): Promise<void>}>} respond を呼ぶと、GOOGLE_VOLUME を答えとして返す
 */
async function holdGoogleVolumeResponse(page, volumeId) {
    /** @type {function(): void} */
    let release;
    const released = new Promise(resolve => {
        release = resolve;
    });
    const responded = page.waitForResponse(`https://www.googleapis.com/books/v1/volumes/${volumeId}`);
    await page.route(`https://www.googleapis.com/books/v1/volumes/${volumeId}`, async route => {
        await released;
        await route.fulfill({ json: GOOGLE_VOLUME });
    });
    return {
        respond: async () => {
            release();
            await responded;
        }
    };
}

test.describe('商品コードで足す', () => {
    test('商品コードが空のまま自動取得を押すと、入れるように欄の下に出す', async ({ page }) => {
        await page.locator('#fetch-book-info').click();

        await expect(page.locator('#asin-status')).toHaveText('商品コード（ASIN/ISBN-10）を入力してください');
        await expect(page.locator('#asin-status')).toHaveClass(/error/);
    });

    test('商品コードの形が違うまま自動取得を押すと、形が違うことを欄の下に出す', async ({ page }) => {
        await page.locator('#manual-asin').fill('short');

        await page.locator('#fetch-book-info').click();

        await expect(page.locator('#asin-status')).toHaveText('有効なフォーマットではありません（例: B012345678 または 4798121967）');
    });

    test('自動取得で ISBN として見つかると、タイトルと著者を欄に入れる', async ({ page }) => {
        await serveGoogleBooksSearch(page, { isbn: [GOOGLE_VOLUME], keyword: [] });
        await page.locator('#manual-asin').fill(NEW_ASIN);

        await page.locator('#fetch-book-info').click();

        await expect(page.locator('#asin-status')).toHaveText('✅ 自動取得成功: 見つかった本');
        await expect(page.locator('#manual-title')).toHaveValue('見つかった本');
        await expect(page.locator('#manual-authors')).toHaveValue('著者X, 著者Y');
        await expect(page.locator('#fetch-book-info')).toBeEnabled();
    });

    test('自動取得で ISBN として見つからなくても、語として見つかれば、タイトルと著者を欄に入れる', async ({ page }) => {
        await serveGoogleBooksSearch(page, { isbn: [], keyword: [GOOGLE_VOLUME] });
        await page.locator('#manual-asin').fill(NEW_ASIN);

        await page.locator('#fetch-book-info').click();

        await expect(page.locator('#manual-title')).toHaveValue('見つかった本');
    });

    test('自動取得で見つからないと、手で入れるように欄の下に出す', async ({ page }) => {
        await serveGoogleBooksSearch(page, { isbn: [], keyword: [] });
        await page.locator('#manual-asin').fill(NEW_ASIN);

        await page.locator('#fetch-book-info').click();

        await expect(page.locator('#asin-status')).toHaveText('❌ 情報取得できませんでした。手動で入力してください。');
        await expect(page.locator('#manual-title')).toHaveValue('');
    });

    test('自動取得の通信に失敗すると、手で入れるように欄の下に出す', async ({ page }) => {
        await page.route('https://www.googleapis.com/**', route => route.abort());
        await page.locator('#manual-asin').fill(NEW_ASIN);

        await page.locator('#fetch-book-info').click();

        await expect(page.locator('#asin-status')).toHaveClass(/error/);
        await expect(page.locator('#asin-status')).toHaveText('❌ 取得に失敗しました。手動で入力してください。');
        await expect(page.locator('#fetch-book-info')).toBeEnabled();
    });

    for (const [name, fields, message] of [
        ['商品コード', { title: '足す本' }, '📝 商品コード（ASIN/ISBN-10）を入力してください'],
        ['タイトル', { asin: NEW_ASIN }, '📝 タイトルを入力してください']
    ]) {
        test(`${name}が空のまま足そうとすると、入れるように知らせて、足さない`, async ({ page }) => {
            await page.locator('#manual-asin').fill(fields.asin ?? '');
            await page.locator('#manual-title').fill(fields.title ?? '');

            await page.locator('#add-manually').click();

            await expect.poll(() => dialogMessages).toEqual([message]);
            expect(await page.evaluate(() => window.bookshelf.session.books.length)).toBe(FIXTURE_BOOK_COUNT);
        });
    }

    test('蔵書にある商品コードで足そうとすると、すでにあることを知らせて、足さない', async ({ page }) => {
        await page.locator('#manual-asin').fill(EXISTING_ASIN);
        await page.locator('#manual-title').fill('重なる本');

        await page.locator('#add-manually').click();

        await expect.poll(() => dialogMessages).toHaveLength(1);
        expect(dialogMessages[0]).toContain('❌ 追加に失敗しました: ');
        expect(dialogMessages[0]).toContain('この本は既に蔵書に追加されています');
        expect((await readBook(page, EXISTING_ASIN)).title).toBe('冒険譚 1');
    });

    test('足した本を保存できなかったら、保存できなかったことを知らせて、足したとは出さない', async ({ page }) => {
        await page.locator('#manual-asin').fill(NEW_ASIN);
        await page.locator('#manual-title').fill('保存できない本');
        await failStorageWrites(page);

        await page.locator('#add-manually').click();

        await expect.poll(() => dialogMessages).toHaveLength(1);
        expect(dialogMessages[0]).toContain('保存できませんでした');
        await expect(page.locator('#add-book-results')).toBeHidden();
        expect(await readBook(page, NEW_ASIN)).toBeUndefined();
    });

    test('自動取得で見つかった本にタイトルも著者もないと、欄を空にして、手で入れるように欄の下に出す', async ({ page }) => {
        await serveGoogleBooksSearch(page, { isbn: [{ volumeInfo: {} }], keyword: [] });
        await page.locator('#manual-asin').fill(NEW_ASIN);
        await page.locator('#manual-title').fill('前に入れたタイトル');

        await page.locator('#fetch-book-info').click();

        await expect(page.locator('#asin-status')).toHaveText('❌ 情報取得できませんでした。手動で入力してください。');
        await expect(page.locator('#manual-title')).toHaveValue('');
        await expect(page.locator('#manual-authors')).toHaveValue('');
    });

    test('自動取得の答えを待つ間に画面を閉じると、届いた答えを欄に入れない', async ({ page }) => {
        /** @type {function(): void} */
        let release;
        const released = new Promise(resolve => {
            release = resolve;
        });
        await page.route(/^https:\/\/www\.googleapis\.com\/books\/v1\/volumes\?/, async route => {
            await released;
            await route.fulfill({ json: { items: [GOOGLE_VOLUME] } });
        });
        await page.locator('#manual-asin').fill(NEW_ASIN);
        await page.locator('#fetch-book-info').click();
        await expect(page.locator('#fetch-book-info')).toBeDisabled();
        await page.locator('#add-book-modal-close').click();

        release();

        await expect(page.locator('#fetch-book-info')).toBeEnabled();
        await page.locator('#add-book-manually').click();
        await expect(page.locator('#manual-title')).toHaveValue('');
        await expect(page.locator('#asin-status')).toBeHidden();
    });

    test('足した本は、手で足した本として、商品コードから作った表紙の URL を持つ', async ({ page }) => {
        await page.locator('#manual-asin').fill(NEW_ASIN);
        await page.locator('#manual-title').fill('足した本');
        await page.locator('#manual-authors').fill('著者Z');

        await page.locator('#add-manually').click();

        await waitForBookshelf(page, FIXTURE_BOOK_COUNT + 1);
        expect(await readBook(page, NEW_ASIN)).toMatchObject({
            bookId: NEW_ASIN, title: '足した本', authors: '著者Z', readStatus: 'UNKNOWN', source: 'manual_add',
            productImage: `https://images-na.ssl-images-amazon.com/images/P/${NEW_ASIN}.01.L.jpg`
        });
    });

    test('著者を空のまま足すと、著者を「著者未設定」にする', async ({ page }) => {
        await page.locator('#manual-asin').fill(NEW_ASIN);
        await page.locator('#manual-title').fill('足した本');

        await page.locator('#add-manually').click();

        await expect(page.locator('#add-book-results')).toContainText('著者: 著者未設定');
        expect((await readBook(page, NEW_ASIN)).authors).toBe('著者未設定');
    });

    test('足した後に画面を閉じて開き直すと、入力欄と結果を空に戻している', async ({ page }) => {
        await page.locator('#manual-asin').fill(NEW_ASIN);
        await page.locator('#manual-title').fill('足した本');
        await page.locator('#add-manually').click();
        await expect(page.locator('#add-book-results')).toBeVisible();

        await page.locator('#add-book-modal-close').click();
        await page.locator('#add-book-manually').click();

        await expect(page.locator('#manual-asin')).toHaveValue('');
        await expect(page.locator('#manual-title')).toHaveValue('');
        await expect(page.locator('#add-book-results')).toBeHidden();
    });
});

test.describe('Google Play Books の本を足す', () => {
    test.beforeEach(async ({ page }) => {
        await page.locator('#tab-google').click();
    });

    test('タブを切り替えると、Google Play Books の欄だけを出す', async ({ page }) => {
        await expect(page.locator('#google-form')).toBeVisible();
        await expect(page.locator('#amazon-form')).toBeHidden();
        await expect(page.locator('#tab-google')).toHaveClass(/active/);
        await expect(page.locator('#tab-amazon')).not.toHaveClass(/active/);
    });

    test('タブを戻すと、商品コードの欄だけを出す', async ({ page }) => {
        await page.locator('#tab-amazon').click();

        await expect(page.locator('#amazon-form')).toBeVisible();
        await expect(page.locator('#google-form')).toBeHidden();
    });

    test('ボリューム ID が空のまま自動取得を押すと、入れるように欄の下に出す', async ({ page }) => {
        await page.locator('#fetch-google-book-info').click();

        await expect(page.locator('#google-status')).toHaveText('ボリュームIDを入力してください');
        await expect(page.locator('#google-status')).toHaveClass(/error/);
    });

    test('ボリューム ID に URL を入れて自動取得を押すと、形が違うことを欄の下に出す', async ({ page }) => {
        await page.locator('#google-volume-id').fill('https://books.google.co.jp/books?id=abc');

        await page.locator('#fetch-google-book-info').click();

        await expect(page.locator('#google-status')).toHaveText('無効な形式です。ボリュームIDのみを入力してください（例: -DFzEAAAQBAJ）');
    });

    test('自動取得で見つかると、タイトルと著者を欄に入れる', async ({ page }) => {
        await page.route(`https://www.googleapis.com/books/v1/volumes/${VOLUME_ID}`, route =>
            route.fulfill({ json: GOOGLE_VOLUME }));
        await page.locator('#google-volume-id').fill(VOLUME_ID);

        await page.locator('#fetch-google-book-info').click();

        await expect(page.locator('#google-status')).toHaveText('書籍情報を取得しました');
        await expect(page.locator('#google-title')).toHaveValue('見つかった本');
        await expect(page.locator('#google-authors')).toHaveValue('著者X, 著者Y');
    });

    test('自動取得でサーバーが失敗を返すと、手で入れるように欄の下に出す', async ({ page }) => {
        await page.route('https://www.googleapis.com/**', route => route.fulfill({ status: 404, json: {} }));
        await page.locator('#google-volume-id').fill(VOLUME_ID);

        await page.locator('#fetch-google-book-info').click();

        await expect(page.locator('#google-status')).toHaveText('自動取得に失敗しました。手動で入力してください。');
        await expect(page.locator('#google-status')).toHaveClass(/error/);
    });

    test('自動取得した本を足すと、取得した表紙の URL を持つ Google Play Books の本として足す', async ({ page }) => {
        await page.route(`https://www.googleapis.com/books/v1/volumes/${VOLUME_ID}`, route =>
            route.fulfill({ json: GOOGLE_VOLUME }));
        await page.locator('#google-volume-id').fill(VOLUME_ID);
        await page.locator('#fetch-google-book-info').click();
        await expect(page.locator('#google-title')).toHaveValue('見つかった本');

        await page.locator('#add-from-google').click();

        await waitForBookshelf(page, FIXTURE_BOOK_COUNT + 1);
        expect(await readBook(page, VOLUME_ID)).toMatchObject({
            bookId: VOLUME_ID, title: '見つかった本', authors: '著者X, 著者Y', source: 'google_books',
            readStatus: 'UNKNOWN', productImage: 'https://books.example/large.jpg'
        });
    });

    test('蔵書にあるボリューム ID で自動取得を押すと、すでにあることを欄の下に出して、問い合わせない', async ({ page }) => {
        let requestCount = 0;
        await page.route('https://www.googleapis.com/**', route => {
            requestCount += 1;
            return route.fulfill({ json: GOOGLE_VOLUME });
        });
        await page.locator('#google-volume-id').fill(VOLUME_ID);
        await page.locator('#google-title').fill('Google の本');
        await page.locator('#add-from-google').click();
        await waitForBookshelf(page, FIXTURE_BOOK_COUNT + 1);
        await page.locator('#google-volume-id').fill(VOLUME_ID);

        await page.locator('#fetch-google-book-info').click();

        await expect(page.locator('#google-status')).toHaveText('この本は既に蔵書に追加されています');
        expect(requestCount).toBe(0);
    });

    test('自動取得した後にボリューム ID を変えて足すと、前の本の表紙は使わない', async ({ page }) => {
        await page.route(`https://www.googleapis.com/books/v1/volumes/${VOLUME_ID}`, route =>
            route.fulfill({ json: GOOGLE_VOLUME }));
        await page.locator('#google-volume-id').fill(VOLUME_ID);
        await page.locator('#fetch-google-book-info').click();
        await expect(page.locator('#google-title')).toHaveValue('見つかった本');

        await page.locator('#google-volume-id').fill('otherVolume1');
        await page.locator('#add-from-google').click();

        await waitForBookshelf(page, FIXTURE_BOOK_COUNT + 1);
        expect((await readBook(page, 'otherVolume1')).productImage).toBeNull();
    });

    test('蔵書にあるボリューム ID で足そうとすると、すでにあることを知らせて、入力欄を残す', async ({ page }) => {
        await page.locator('#google-volume-id').fill(VOLUME_ID);
        await page.locator('#google-title').fill('Google の本');
        await page.locator('#add-from-google').click();
        await waitForBookshelf(page, FIXTURE_BOOK_COUNT + 1);
        await page.locator('#google-volume-id').fill(VOLUME_ID);
        await page.locator('#google-title').fill('同じ ID の本');

        await page.locator('#add-from-google').click();

        await expect.poll(() => dialogMessages).toHaveLength(1);
        expect(dialogMessages[0]).toMatch(/^追加に失敗しました: .*この本は既に蔵書に追加されています/);
        await expect(page.locator('#google-title')).toHaveValue('同じ ID の本');
    });

    test('自動取得で見つかった本にタイトルも著者もないと、欄を空にして、タイトルを手で入れるように欄の下に出す', async ({ page }) => {
        await page.route(`https://www.googleapis.com/books/v1/volumes/${VOLUME_ID}`, route =>
            route.fulfill({ json: { volumeInfo: {} } }));
        await page.locator('#google-volume-id').fill(VOLUME_ID);
        await page.locator('#google-title').fill('前に入れたタイトル');

        await page.locator('#fetch-google-book-info').click();

        await expect(page.locator('#google-status')).toHaveText('タイトルを取得できませんでした。手動で入力してください。');
        await expect(page.locator('#google-title')).toHaveValue('');
        await expect(page.locator('#google-authors')).toHaveValue('');
    });

    test('自動取得の答えを待つ間にボリューム ID を書き換えると、届いた答えを欄に入れない', async ({ page }) => {
        const held = await holdGoogleVolumeResponse(page, VOLUME_ID);
        await page.locator('#google-volume-id').fill(VOLUME_ID);
        await page.locator('#fetch-google-book-info').click();
        await expect(page.locator('#google-status')).toHaveText('書籍情報を取得中...');
        await page.locator('#google-volume-id').fill('otherVolume1');

        await held.respond();

        await expect(page.locator('#google-status')).toBeHidden();
        await expect(page.locator('#google-title')).toHaveValue('');
    });

    test('足すと、結果を出して、入力欄を空に戻す', async ({ page }) => {
        await page.locator('#google-volume-id').fill(VOLUME_ID);
        await page.locator('#google-title').fill('Google の本');

        await page.locator('#add-from-google').click();

        await expect(page.locator('#add-book-results')).toContainText('タイトル: Google の本');
        await expect(page.locator('#add-book-results')).toContainText('著者: 著者未設定');
        await expect(page.locator('#google-volume-id')).toHaveValue('');
        await expect(page.locator('#google-title')).toHaveValue('');
    });

    for (const [name, fields, message] of [
        ['ボリューム ID が空', { title: '本' }, 'ボリュームIDを入力してください'],
        ['ボリューム ID の形が違う', { volumeId: 'a b', title: '本' }, '無効な形式です。ボリュームIDのみを入力してください（例: -DFzEAAAQBAJ）'],
        ['タイトルが空', { volumeId: VOLUME_ID }, 'タイトルを入力してください']
    ]) {
        test(`${name}のまま足そうとすると、知らせて、足さない`, async ({ page }) => {
            await page.locator('#google-volume-id').fill(fields.volumeId ?? '');
            await page.locator('#google-title').fill(fields.title ?? '');

            await page.locator('#add-from-google').click();

            await expect.poll(() => dialogMessages).toEqual([message]);
            expect(await page.evaluate(() => window.bookshelf.session.books.length)).toBe(FIXTURE_BOOK_COUNT);
        });
    }
});
