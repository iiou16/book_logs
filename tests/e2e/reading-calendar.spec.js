// @ts-check
// 画面を切り替えるタブと、読書のカレンダー、履歴を直す操作を確かめる E2E テスト。
// 控えは、テストが、サーバーの読むフォルダ（テストごとの一時フォルダ）に書く。「今日」は、2026-12-31（日本時間）に固定する
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('./app-test');
const {
    FIXTURE_BOOK_COUNT, FIXTURE_LIBRARY_PATH, failLibrarySaves, readStoredUserData, serveFixtureData, serveLibraryJson,
    waitForBookshelf, writeStoredUserData, SAVE_FAILURE_MESSAGE
} = require('./fixture-data');

test.use({ timezoneId: 'Asia/Tokyo' });

const NOW = new Date('2026-12-31T03:00:00.000Z');
/** 同じシリーズ（冒険譚）の 1 巻と 2 巻。テスト用の本棚「漫画」に入れる */
const VOLUME_1 = 'B000000001';
const VOLUME_2 = 'B000000002';
const SINGLE = 'B000000006';
/** 日付が決まらない履歴になる本（星の物語） */
const UNDECIDED = 'B000000007';
/** 開いただけの履歴になる本（月の物語） */
const OPENED = 'B000000008';
/** 終わりの位置がある本（星座の本 1） */
const NOVEL = 'B000000011';
const MANGA_BOOKSHELF = {
    id: 'bookshelf_1', name: '漫画', emoji: '📚', description: '', isPublic: false, books: [VOLUME_1, VOLUME_2],
    createdAt: '2026-12-01T00:00:00.000Z'
};
/** 日付が決まらない履歴の ID（本、期間の始まりの控え、今回の控え） */
const UNDECIDED_ENTRY_ID = `${UNDECIDED}:33333333:44444444`;

const calendar = page => page.locator('#calendar-view');
const cell = (page, date) => page.locator(`.cal__cell[data-date="${date}"]`);
const panel = page => page.locator('#calendar-panel');
const panelItem = (page, bookTitle) => panel(page).locator('.daypanel__item', { hasText: bookTitle });
const reviewButton = (page, label) => page.locator('#calendar-review button', { hasText: label });

/**
 * 控えを、サーバーの読むフォルダに書く。
 * @param {string} directory
 * @param {{captureId: string, fetchedAt: string, books: Object<string, number|{position: number, endPosition: number}>}} capture -
 *     books は、「最近の順」に並べた、asin から位置。終わりの位置を持つ本（漫画でない本）は、位置と終わりの位置を渡す
 */
function writeSnapshot(directory, { captureId, fetchedAt, books }) {
    fs.mkdirSync(directory, { recursive: true });
    const stamp = fetchedAt.replace(/[-:]|\.\d+/g, '');
    fs.writeFileSync(path.join(directory, `${stamp}-${captureId}.snapshot.json`), JSON.stringify({
        formatVersion: 1, captureId, fetchedAt, positionsReadAt: fetchedAt, listOrder: Object.keys(books),
        books: Object.entries(books).map(([asin, value]) => (typeof value === 'number'
            ? { asin, isManga: true, position: value, endPosition: null }
            : { asin, isManga: false, ...value }))
    }));
}

/**
 * 取得の後の記録（読書インサイトの読んだ日）を、サーバーの読むフォルダに書く。
 * @param {string} directory
 * @param {{captureId: string, fetchedAt: string, days: string[]}} followup
 */
function writeFollowup(directory, { captureId, fetchedAt, days }) {
    const stamp = fetchedAt.replace(/[-:]|\.\d+/g, '');
    fs.writeFileSync(path.join(directory, `${stamp}-${captureId}.followup.json`), JSON.stringify({
        formatVersion: 1, captureId, fetchedAt, orderAfterFetch: null, daysRead: { fetchedAt, since: null, days }
    }));
}

/**
 * 5 回分の控えを書く。どれも、日本時間の 0 時 30 分に取得したもので、前の日の分として数えられる。
 *
 * | 日付 | 履歴 |
 * | --- | --- |
 * | 12/20 | 読んだ日（どの本かは分からない） |
 * | 12/26（土） | 冒険譚 1 を読んだ |
 * | 12/27（日） | 冒険譚 1（先の巻へ進んだので、読了の推定）、冒険譚 2、単発の本を読んだ |
 * | 12/28〜12/29 | 星の物語を読んだ（取得が 1 回抜けたので、日付が決まらない） |
 * | 12/30 | 冒険譚 2、星座の本 1（終わりに達した）を読んだ。月の物語を開いた |
 * @param {string} directory
 */
function writeReadingLog(directory) {
    const novel = position => ({ position, endPosition: 1000 });
    writeSnapshot(directory, { captureId: '11111111', fetchedAt: '2026-12-25T15:30:00.000Z',
        books: { [VOLUME_1]: 10, [VOLUME_2]: 10, [SINGLE]: 10, [UNDECIDED]: 10, [NOVEL]: novel(100) } });
    writeSnapshot(directory, { captureId: '22222222', fetchedAt: '2026-12-26T15:30:00.000Z',
        books: { [VOLUME_1]: 50, [VOLUME_2]: 10, [SINGLE]: 10, [UNDECIDED]: 10, [NOVEL]: novel(100) } });
    writeSnapshot(directory, { captureId: '33333333', fetchedAt: '2026-12-27T15:30:00.000Z',
        books: { [VOLUME_1]: 90, [VOLUME_2]: 40, [SINGLE]: 30, [UNDECIDED]: 10, [NOVEL]: novel(100) } });
    writeSnapshot(directory, { captureId: '44444444', fetchedAt: '2026-12-29T15:30:00.000Z',
        books: { [UNDECIDED]: 60, [VOLUME_1]: 90, [VOLUME_2]: 40, [SINGLE]: 30, [NOVEL]: novel(100) } });
    writeSnapshot(directory, { captureId: '55555555', fetchedAt: '2026-12-30T15:30:00.000Z',
        books: { [OPENED]: 30, [VOLUME_2]: 80, [NOVEL]: novel(990), [UNDECIDED]: 60, [VOLUME_1]: 90, [SINGLE]: 30 } });
    writeFollowup(directory, { captureId: '55555555', fetchedAt: '2026-12-30T15:30:00.000Z',
        days: ['2026-12-20', '2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30'] });
}

/**
 * ページを開き、起動が終わるまで待つ。カレンダーを開いたときは、控えを読み終えるまで待つ。
 * @param {import('@playwright/test').Page} page
 * @param {string} url
 */
async function open(page, url) {
    await page.goto(url);
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
    if (new URL(url, 'http://localhost').searchParams.get('view') === 'calendar') {
        await expect(page.locator('#calendar')).toHaveAttribute('data-loaded', 'true');
    }
}

test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(NOW);
    await serveFixtureData(page);
    const library = JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8'));
    await serveLibraryJson(page, { ...library, bookshelves: [MANGA_BOOKSHELF] });
    await page.route('https://images-na.ssl-images-amazon.com/**', route => route.abort());
});

test.describe('画面の切り替え（R-暦-1）', () => {
    test('起動したときは蔵書を開く。タブで切り替えると、蔵書のサイドバーと本棚の選択は、蔵書のときだけ出る', async ({ page }) => {
        await open(page, '/');
        await expect(page.locator('.sidebar')).toBeVisible();
        await expect(calendar(page)).toBeHidden();

        await page.getByRole('tab', { name: 'カレンダー' }).click();

        await expect(calendar(page)).toBeVisible();
        await expect(page.locator('.sidebar')).toBeHidden();
        await expect(page.locator('#bookshelf-selector')).toBeHidden();
        await expect(page.getByRole('tab', { name: 'カレンダー' })).toHaveAttribute('aria-selected', 'true');
        expect(new URL(page.url()).searchParams.get('view')).toBe('calendar');

        await page.getByRole('tab', { name: '蔵書' }).click();

        await expect(page.locator('.sidebar')).toBeVisible();
        await expect(page.locator('#bookshelf-selector')).toBeVisible();
        await expect(calendar(page)).toBeHidden();
        expect(new URL(page.url()).searchParams.has('view')).toBe(false);
    });

    test('読み込み直しても、同じ画面と同じ月に戻る', async ({ page }) => {
        await open(page, '/?view=calendar');
        await page.getByRole('button', { name: '前の月' }).click();
        await expect(page.locator('#calendar-month')).toHaveText('2026年11月');

        await page.reload();
        await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

        await expect(calendar(page)).toBeVisible();
        await expect(page.locator('#calendar-month')).toHaveText('2026年11月');
    });

    test('サマリーのタブは、まだ画面がないことを出す。ブラウザの「戻る」で、前の画面に戻る', async ({ page }) => {
        await open(page, '/?view=calendar');

        await page.getByRole('tab', { name: 'サマリー' }).click();

        await expect(page.locator('#summary-view')).toContainText('サマリーの画面は、まだありません');
        await expect(calendar(page)).toBeHidden();

        await page.goBack();

        await expect(calendar(page)).toBeVisible();
    });

    test('知らない画面の名前のときは、蔵書を開く', async ({ page }) => {
        await open(page, '/?view=settings');

        await expect(page.locator('.sidebar')).toBeVisible();
        await expect(page.getByRole('tab', { name: '蔵書' })).toHaveAttribute('aria-selected', 'true');
    });
});

test.describe('月の移動（R-暦-2、R-暦-5、R-暦-7）', () => {
    test('今月を開き、今日のマスに印が付く。前の月・次の月・今月で動き、年をまたげる', async ({ page }) => {
        await open(page, '/?view=calendar');
        await expect(page.locator('#calendar-month')).toHaveText('2026年12月');
        await expect(cell(page, '2026-12-31')).toHaveClass(/cal__cell--today/);
        await expect(page.locator('.cal__cell--today')).toHaveCount(1);

        await page.getByRole('button', { name: '次の月' }).click();

        await expect(page.locator('#calendar-month')).toHaveText('2027年1月');
        expect(new URL(page.url()).searchParams.get('month')).toBe('2027-01');
        await expect(page.locator('.cal__cell--today')).toHaveCount(0);

        await page.getByRole('button', { name: '前の月' }).click();
        await page.getByRole('button', { name: '前の月' }).click();
        await expect(page.locator('#calendar-month')).toHaveText('2026年11月');

        await page.getByRole('button', { name: '今月' }).click();

        await expect(page.locator('#calendar-month')).toHaveText('2026年12月');
    });

    for (const month of ['abc', '2026-13', '0000-05']) {
        test(`URL の月が読めない値（${month}）のときは、今月を開く`, async ({ page }) => {
            await open(page, `/?view=calendar&month=${month}`);

            await expect(page.locator('#calendar-month')).toHaveText('2026年12月');
        });
    }

    test('格子は月曜始まりで、前後の月にはみ出すマスは、空のマスになる（R-暦-3）', async ({ page }) => {
        await open(page, '/?view=calendar');

        await expect(page.locator('.cal__weekday')).toHaveText(['月', '火', '水', '木', '金', '土', '日']);
        // 2026 年 12 月は、火曜に始まり、木曜に終わる
        await expect(page.locator('.cal__week').first().locator('.cal__cell--out')).toHaveCount(1);
        await expect(page.locator('.cal__week').last().locator('.cal__cell--out')).toHaveCount(3);
        await expect(page.locator('.cal__cell[data-date]')).toHaveCount(31);
    });
});

test.describe('マスと、月の見出し', () => {
    test.beforeEach(async ({ page, appServer }) => {
        writeReadingLog(appServer.readingLogDirectory);
        await open(page, '/?view=calendar');
    });

    test('読んだ日のマスに、冊数と、その月の最大に対する濃さが出る（R-暦-6、R-読書暦-1）', async ({ page }) => {
        await expect(cell(page, '2026-12-26')).toHaveAttribute('data-count', '1');
        await expect(cell(page, '2026-12-26')).toHaveAttribute('data-level', '2');
        await expect(cell(page, '2026-12-27')).toHaveAttribute('data-count', '3');
        await expect(cell(page, '2026-12-27')).toHaveAttribute('data-level', '4');
        await expect(cell(page, '2026-12-27').locator('.cal__count')).toHaveText('3');
        await expect(cell(page, '2026-12-30')).toHaveAttribute('data-level', '3');
        await expect(cell(page, '2026-12-01')).toHaveAttribute('data-count', '0');
        await expect(cell(page, '2026-12-01').locator('.cal__count')).toHaveCount(0);
    });

    test('開いただけの履歴と、日付が決まっていない履歴は、冊数と濃さに入れず、別の印で出す（R-読書暦-4、R-読書暦-7）', async ({ page }) => {
        await expect(cell(page, '2026-12-30')).toHaveAttribute('data-count', '2');
        await expect(cell(page, '2026-12-30').locator('.cal__mark--opened')).toHaveText('開 1');
        for (const date of ['2026-12-28', '2026-12-29']) {
            await expect(cell(page, date)).toHaveAttribute('data-count', '0');
            await expect(cell(page, date)).toHaveAttribute('data-level', '0');
            await expect(cell(page, date).locator('.cal__mark--pending')).toHaveText('？1');
        }
        await expect(page.locator('.cal__mark--pending')).toHaveCount(2);
    });

    test('どの本かが分からない読んだ日と、読み終えた本のある日に、印が出る（R-読書暦-5、R-読書暦-6）', async ({ page }) => {
        await expect(cell(page, '2026-12-20').locator('.cal__mark--read-day')).toBeVisible();
        // 日付が決まっていない履歴の候補の日も、読んだ日ではあるが、どの本かは決まっていない
        await expect(cell(page, '2026-12-28').locator('.cal__mark--read-day')).toBeVisible();
        await expect(cell(page, '2026-12-29').locator('.cal__mark--read-day')).toBeVisible();
        await expect(page.locator('.cal__mark--read-day')).toHaveCount(3);
        await expect(cell(page, '2026-12-27').locator('.cal__mark--finished')).toBeVisible();
        await expect(cell(page, '2026-12-30').locator('.cal__mark--finished')).toBeVisible();
        await expect(page.locator('.cal__mark--finished')).toHaveCount(2);
    });

    test('月の見出しに、読んだ日数、読んだ冊数、読み終えた冊数が出る（R-読書暦-9）', async ({ page }) => {
        // 読んだ履歴のある 3 日（12/26、12/27、12/30）と、どの本かが分からない読んだ日の 3 日（12/20、12/28、12/29）
        await expect(page.locator('[data-summary="read-days"]')).toHaveText('6');
        await expect(page.locator('[data-summary="read-books"]')).toHaveText('4');
        await expect(page.locator('[data-summary="finished-books"]')).toHaveText('2');
    });

    test('記録のない月は、格子をそのまま出し、記録がないことを添える（R-暦-10）', async ({ page }) => {
        await expect(page.locator('#calendar-empty')).toBeHidden();

        await page.getByRole('button', { name: '前の月' }).click();

        await expect(page.locator('#calendar-empty')).toHaveText('この月の記録はありません');
        await expect(page.locator('.cal__cell[data-date]')).toHaveCount(30);
    });

    test('読んでいる途中の本を、新しい順に、カレンダーの上に並べる。押すと、本の詳細が開く（R-読書暦-8）', async ({ page }) => {
        await expect(page.locator('#reading-now-list .reading-book__title')).toHaveText(['冒険譚 2', '星の物語', '単発の本']);

        await page.locator('#reading-now-list button', { hasText: '星の物語' }).click();

        await expect(page.locator('#book-modal')).toHaveClass(/show/);
        await expect(page.locator('#modal-body')).toContainText('星の物語');
    });
});

test.describe('内訳のカードと、横のパネル', () => {
    test.beforeEach(async ({ page, appServer }) => {
        writeReadingLog(appServer.readingLogDirectory);
        await open(page, '/?view=calendar');
    });

    test('日にマウスを載せると、その日の本の内訳が出る。右端のマスでも、枠からはみ出さない。件数が 0 の日は出さない（R-暦-8）', async ({ page }) => {
        const card = page.locator('#calendar-hovercard');
        await expect(card).toBeHidden();

        // 12/27 は日曜で、右端のマスにある
        await cell(page, '2026-12-27').hover();

        await expect(card).toBeVisible();
        await expect(card).toContainText('12月27日(日)');
        await expect(card.locator('.reading-book__title')).toHaveText(['冒険譚 1', '冒険譚 2', '単発の本']);
        await expect(card.locator('.reading-book__series').first()).toHaveText('冒険譚');
        await expect(card.locator('[data-finished="estimated"]')).toHaveCount(1);
        const cardBox = await card.boundingBox();
        const calendarBox = await page.locator('#calendar').boundingBox();
        expect(cardBox.x + cardBox.width).toBeLessThanOrEqual(calendarBox.x + calendarBox.width + 1);
        await expect(card.locator('button, select, a')).toHaveCount(0);

        await cell(page, '2026-12-28').hover();

        await expect(card).toBeHidden();
    });

    test('内訳のカードは、開いただけの本を、読んだ本と分けて出す（R-読書暦-7）', async ({ page }) => {
        await cell(page, '2026-12-30').hover();

        const card = page.locator('#calendar-hovercard');
        await expect(card.locator('.cal__hovercard-list').first().locator('.reading-book__title')).toHaveText(['冒険譚 2', '星座の本 1']);
        await expect(card.locator('.cal__hovercard-note')).toHaveText('開いた（読み進めたかは分からない）');
        await expect(card.locator('.cal__hovercard-list').last().locator('.reading-book__title')).toHaveText(['月の物語']);
    });

    test('日を押すと、横のパネルに、その日の本が、読了の印を見分けられる形で出る。選んだ日に枠が付き、閉じられる（R-暦-7、R-暦-9、R-読書暦-2、R-読書暦-6）', async ({ page }) => {
        await expect(panel(page)).toBeHidden();

        await cell(page, '2026-12-30').click();

        await expect(panel(page)).toBeVisible();
        await expect(panel(page).locator('.daypanel__title')).toHaveText('12月30日(水)の読書');
        await expect(cell(page, '2026-12-30')).toHaveClass(/cal__cell--selected/);
        await expect(cell(page, '2026-12-30')).toHaveAttribute('aria-pressed', 'true');
        await expect(panelItem(page, '星座の本 1').locator('[data-finished="reached-end"]')).toHaveText('✔ 読了');
        await expect(panelItem(page, '冒険譚 2').locator('.reading-badge--finished')).toHaveCount(0);
        await expect(panelItem(page, '月の物語')).toContainText('開いた（読み進めたかは分からない）');

        await cell(page, '2026-12-27').click();

        await expect(panelItem(page, '冒険譚 1').locator('[data-finished="estimated"]')).toHaveText('≈ 読了（推定）');
        await expect(page.locator('.cal__cell--selected')).toHaveCount(1);

        await panel(page).getByRole('button', { name: '閉じる' }).click();

        await expect(panel(page)).toBeHidden();
        await expect(page.locator('.cal__cell--selected')).toHaveCount(0);
    });

    test('パネルは、Esc キーでも閉じられる。月を動かすと、選んだ日は外れる', async ({ page }) => {
        await cell(page, '2026-12-27').click();
        await page.keyboard.press('Escape');
        await expect(panel(page)).toBeHidden();

        await cell(page, '2026-12-27').click();
        await page.getByRole('button', { name: '前の月' }).click();

        await expect(panel(page)).toBeHidden();
    });

    test('パネルの本を押すと、本の詳細が開く（R-読書暦-2）', async ({ page }) => {
        await cell(page, '2026-12-27').click();

        await panelItem(page, '単発の本').locator('[data-action="open-book"]').click();

        await expect(page.locator('#book-modal')).toHaveClass(/show/);
        await expect(page.locator('#modal-body')).toContainText('単発の本');
    });

    test('本棚で絞り込むと、マスの件数、内訳のカード、横のパネル、月の見出しが、そろって変わる（R-暦-11、R-読書暦-3）', async ({ page }) => {
        await cell(page, '2026-12-27').click();
        await expect(panel(page).locator('.daypanel__item')).toHaveCount(3);

        await page.locator('#calendar-bookshelf').selectOption({ label: '📚 漫画' });

        await expect(cell(page, '2026-12-27')).toHaveAttribute('data-count', '2');
        await expect(panel(page).locator('.reading-book__title')).toHaveText(['冒険譚 1', '冒険譚 2']);
        await cell(page, '2026-12-27').hover();
        await expect(page.locator('#calendar-hovercard .reading-book__title')).toHaveText(['冒険譚 1', '冒険譚 2']);
        await expect(page.locator('[data-summary="read-books"]')).toHaveText('2');
        // 日付が決まっていない本も、どの本かが分からない読んだ日も、この本棚のものではない
        await expect(page.locator('.cal__mark--pending')).toHaveCount(0);
        await expect(page.locator('.cal__mark--read-day')).toHaveCount(0);

        await page.locator('#calendar-bookshelf').selectOption({ label: 'どの本棚にも入っていない本' });

        await expect(cell(page, '2026-12-27')).toHaveAttribute('data-count', '1');
        await expect(cell(page, '2026-12-27')).toHaveAttribute('data-level', '4');
        await expect(panel(page).locator('.reading-book__title')).toHaveText(['単発の本']);
        await expect(cell(page, '2026-12-26')).toHaveAttribute('data-count', '0');
    });
});

test.describe('履歴を直す操作', () => {
    test.beforeEach(async ({ page, appServer }) => {
        writeReadingLog(appServer.readingLogDirectory);
        await open(page, '/?view=calendar');
    });

    test('日付が決まっていない履歴の件数から一覧を開き、期間の中の 1 日に決められる。読み込み直しても残る（R-直し画面-1、R-直し画面-5、R-直し画面-6）', async ({ page }) => {
        await reviewButton(page, '日付が決まっていない履歴').click();
        await expect(reviewButton(page, '日付が決まっていない履歴')).toHaveText(/1 件/);
        const daySelect = panelItem(page, '星の物語').locator('select');
        // 期間の外の日付は、選ぶ欄に出さない
        await expect(daySelect.locator('option')).toHaveText(['決めない（決まりでは決まらない）', '12月28日(月)', '12月29日(火)']);

        await daySelect.selectOption('2026-12-29');

        await expect(cell(page, '2026-12-29')).toHaveAttribute('data-count', '1');
        await expect(page.locator('.cal__mark--pending')).toHaveCount(0);
        await expect(reviewButton(page, '日付が決まっていない履歴')).toHaveCount(0);
        await expect(panel(page)).toContainText('この月に、日付が決まっていない履歴はありません');
        expect((await readStoredUserData(page)).readingCorrections[UNDECIDED_ENTRY_ID].day).toBe('2026-12-29');

        await page.reload();
        await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
        await cell(page, '2026-12-29').click();

        await expect(panelItem(page, '星の物語').locator('[data-manual="day"]')).toHaveText('✎ 手で決めた日付');
        await expect(panelItem(page, '星の物語').locator('select')).toHaveValue('2026-12-29');
    });

    test('手で決めた日付は、別の日に変えられ、決まりに戻せる（R-直し画面-1）', async ({ page }) => {
        await cell(page, '2026-12-28').click();
        await panelItem(page, '星の物語').locator('select').selectOption('2026-12-28');
        await expect(cell(page, '2026-12-28')).toHaveAttribute('data-count', '1');

        await panelItem(page, '星の物語').locator('select').selectOption({ label: '決まりに戻す' });

        await expect(cell(page, '2026-12-28')).toHaveAttribute('data-count', '0');
        await expect(page.locator('.cal__mark--pending')).toHaveCount(2);
    });

    test('読了を付けられ、外せる。手で付けた読了は、決まりの読了と見分けられる（R-直し画面-2、R-直し画面-5）', async ({ page }) => {
        await cell(page, '2026-12-30').click();
        await expect(page.locator('[data-summary="finished-books"]')).toHaveText('2');

        await panelItem(page, '冒険譚 2').getByRole('button', { name: '読了を付ける' }).click();

        await expect(panelItem(page, '冒険譚 2').locator('[data-finished="manual"]')).toHaveText('✎ 読了（手で付けた）');
        await expect(page.locator('[data-summary="finished-books"]')).toHaveText('3');

        await panelItem(page, '星座の本 1').getByRole('button', { name: '読了を外す' }).click();

        await expect(panelItem(page, '星座の本 1').locator('.reading-badge--finished')).toHaveCount(0);
        await expect(page.locator('[data-summary="finished-books"]')).toHaveText('2');
    });

    test('開いただけの履歴に読了を付けると、読んだ本として数える（R-直し画面-2）', async ({ page }) => {
        await cell(page, '2026-12-30').click();

        await panelItem(page, '月の物語').getByRole('button', { name: '読了を付ける' }).click();

        await expect(cell(page, '2026-12-30')).toHaveAttribute('data-count', '3');
        await expect(cell(page, '2026-12-30').locator('.cal__mark--opened')).toHaveCount(0);
    });

    test('履歴を取り消すと、件数から外れ、取り消した履歴の一覧から戻せる（R-直し画面-3）', async ({ page }) => {
        await cell(page, '2026-12-27').click();

        await panelItem(page, '単発の本').getByRole('button', { name: '履歴を取り消す' }).click();

        await expect(cell(page, '2026-12-27')).toHaveAttribute('data-count', '2');
        await expect(panelItem(page, '単発の本')).toHaveCount(0);

        await reviewButton(page, '取り消した履歴').click();
        await expect(panelItem(page, '単発の本')).toContainText('取り消した履歴');
        await panelItem(page, '単発の本').getByRole('button', { name: '取り消しを戻す' }).click();

        await expect(cell(page, '2026-12-27')).toHaveAttribute('data-count', '3');
        await expect(reviewButton(page, '取り消した履歴')).toHaveCount(0);
    });

    test('直しを消すと、決まりで組み立てた結果に戻る（R-直し画面-4）', async ({ page }) => {
        await cell(page, '2026-12-27').click();
        await expect(panelItem(page, '冒険譚 1').getByRole('button', { name: '直しを消す' })).toHaveCount(0);
        await panelItem(page, '冒険譚 1').getByRole('button', { name: '読了を外す' }).click();
        await expect(panelItem(page, '冒険譚 1').locator('.reading-badge--finished')).toHaveCount(0);

        await panelItem(page, '冒険譚 1').getByRole('button', { name: '直しを消す' }).click();

        await expect(panelItem(page, '冒険譚 1').locator('[data-finished="estimated"]')).toBeVisible();
        expect((await readStoredUserData(page)).readingCorrections).toEqual({});
    });

    test('当てはまらなくなった直しを、一覧で知らせ、消せる（R-直し画面-7）', async ({ page }) => {
        const staleEntryId = `${SINGLE}:aaaaaaaa:bbbbbbbb`;
        await writeStoredUserData(page, { readingCorrections: {
            [staleEntryId]: { day: '2026-12-05', finished: true, dismissed: false, updatedAt: '2026-12-06T00:00:00.000Z' }
        } });
        await page.reload();
        await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

        await reviewButton(page, '当てはまらなくなった直し').click();

        await expect(panelItem(page, '単発の本')).toContainText('日付を 12月5日(土) に決めた、読了を付けた');
        await expect(panelItem(page, '単発の本')).toContainText('履歴に重ねていません');

        await panelItem(page, '単発の本').getByRole('button', { name: 'この直しを消す' }).click();

        await expect(reviewButton(page, '当てはまらなくなった直し')).toHaveCount(0);
        expect((await readStoredUserData(page)).readingCorrections).toEqual({});
    });

    test('保存を断られたら、理由をパネルに出し、画面の値は変えない（R-直し画面-8）', async ({ page }) => {
        await cell(page, '2026-12-30').click();
        await failLibrarySaves(page);

        await panelItem(page, '冒険譚 2').getByRole('button', { name: '読了を付ける' }).click();

        await expect(panel(page).locator('.daypanel__error')).toContainText('直しを保存できませんでした');
        await expect(panel(page).locator('.daypanel__error')).toContainText(SAVE_FAILURE_MESSAGE);
        await expect(panelItem(page, '冒険譚 2').locator('.reading-badge--finished')).toHaveCount(0);
        await expect(page.locator('[data-summary="finished-books"]')).toHaveText('2');
    });

    test('保存の結果を待つ間にパネルを閉じていたら、断られた理由を、ダイアログで知らせる（R-直し画面-8）', async ({ page }) => {
        let releaseSave;
        const saveHeld = new Promise(resolve => { releaseSave = resolve; });
        await page.route('**/api/library', async route => {
            if (route.request().method() !== 'PUT') {
                return route.fallback();
            }
            await saveHeld;
            return route.fulfill({ status: 500, json: { error: { code: 'database_error', message: SAVE_FAILURE_MESSAGE } } });
        });
        await cell(page, '2026-12-30').click();
        await panelItem(page, '冒険譚 2').getByRole('button', { name: '読了を付ける' }).click();
        await panel(page).locator('[data-action="close-panel"]').click();
        await expect(panel(page)).toBeHidden();
        const dialogShown = page.waitForEvent('dialog');

        releaseSave();

        const dialog = await dialogShown;
        expect(dialog.message()).toContain('直しを保存できませんでした');
        expect(dialog.message()).toContain(SAVE_FAILURE_MESSAGE);
        await dialog.accept();
    });

    test('直した後も、キーボードの操作の起点がパネルに残り、Esc キーで閉じられる（R-暦-9）', async ({ page }) => {
        await cell(page, '2026-12-30').click();
        await panelItem(page, '冒険譚 2').getByRole('button', { name: '読了を付ける' }).click();
        await expect(panelItem(page, '冒険譚 2').locator('.reading-badge--finished')).toHaveCount(1);

        await page.keyboard.press('Escape');

        await expect(panel(page)).toBeHidden();
    });

    test('ブラウザの「戻る」で月が変わったら、前の月の日のパネルを閉じる（R-暦-9）', async ({ page }) => {
        await page.locator('#view-tabs [data-view="library"]').click();
        await page.locator('#view-tabs [data-view="calendar"]').click();
        await page.locator('#calendar-prev').click();
        await cell(page, '2026-11-10').click();
        await expect(panel(page)).toBeVisible();

        await page.goBack();
        await page.goBack();

        await expect(page.locator('#calendar-month')).toHaveText('2026年12月');
        await expect(panel(page)).toBeHidden();
    });

    test('履歴を一から足す操作は、ない。記録のない日のパネルには、閉じるボタンだけがある（R-直し画面-9）', async ({ page }) => {
        await cell(page, '2026-12-01').click();

        await expect(panel(page)).toContainText('この日の記録はありません');
        await expect(panel(page).locator('button, select, input')).toHaveCount(1);

        await cell(page, '2026-12-20').click();

        await expect(panel(page)).toContainText('どの本を読んだかは、分かりません');
        await expect(panel(page).locator('button, select, input')).toHaveCount(1);
    });
});

test.describe('決まりで決まった日付を直す', () => {
    test('読んだ日との突き合わせで決まった日付も、期間の中の別の日に変えられる（R-直し画面-1、R-直し画面-5）', async ({ page, appServer }) => {
        // 取得が 1 回抜けて、期間が 12/21〜12/22 にかかるが、読んだ日が 12/22 だけなので、12/22 に決まる
        const directory = appServer.readingLogDirectory;
        writeSnapshot(directory, { captureId: '11111111', fetchedAt: '2026-12-20T15:30:00.000Z', books: { [SINGLE]: 10 } });
        writeSnapshot(directory, { captureId: '22222222', fetchedAt: '2026-12-22T15:30:00.000Z', books: { [SINGLE]: 50 } });
        writeSnapshot(directory, { captureId: '33333333', fetchedAt: '2026-12-23T15:30:00.000Z', books: { [SINGLE]: 50 } });
        writeFollowup(directory, { captureId: '33333333', fetchedAt: '2026-12-23T15:30:00.000Z', days: ['2026-12-22'] });
        await open(page, '/?view=calendar');
        await expect(cell(page, '2026-12-22')).toHaveAttribute('data-count', '1');
        await cell(page, '2026-12-22').click();
        const daySelect = panelItem(page, '単発の本').locator('select');
        await expect(daySelect.locator('option')).toHaveText(['決まりどおり（12月22日(火)）', '12月21日(月)', '12月22日(火)']);
        await expect(panelItem(page, '単発の本').locator('[data-manual="day"]')).toHaveCount(0);

        await daySelect.selectOption('2026-12-21');

        await expect(cell(page, '2026-12-21')).toHaveAttribute('data-count', '1');
        await expect(cell(page, '2026-12-22')).toHaveAttribute('data-count', '0');
        await cell(page, '2026-12-21').click();
        await expect(panelItem(page, '単発の本').locator('[data-manual="day"]')).toHaveText('✎ 手で決めた日付');
    });
});

test.describe('控えがないとき、読めないとき', () => {
    test('1 度も取得していなければ、格子を出したうえで、まだ取得していないことを知らせる', async ({ page }) => {
        await open(page, '/?view=calendar');

        await expect(page.locator('#calendar-status')).toContainText('読書の記録を、まだ取得していません');
        await expect(page.locator('.cal__cell[data-date]')).toHaveCount(31);
        await expect(page.locator('#reading-now')).toBeHidden();
    });

    test('控えがなくても、保存してある直しを、当てはまらなくなった直しとして見て、消せる（R-直し画面-7）', async ({ page }) => {
        await open(page, '/?view=calendar');
        await writeStoredUserData(page, { readingCorrections: {
            [`${SINGLE}:aaaaaaaa:bbbbbbbb`]: { day: null, finished: true, dismissed: false, updatedAt: '2026-12-06T00:00:00.000Z' }
        } });
        await open(page, '/?view=calendar');
        await expect(page.locator('#calendar-status')).toContainText('読書の記録を、まだ取得していません');

        await reviewButton(page, '当てはまらなくなった直し').click();
        await panelItem(page, '単発の本').getByRole('button', { name: 'この直しを消す' }).click();

        await expect(reviewButton(page, '当てはまらなくなった直し')).toHaveCount(0);
    });

    test('読めない控えがあれば、履歴を出さずに、読めないファイルの名前を知らせる', async ({ page, appServer }) => {
        writeReadingLog(appServer.readingLogDirectory);
        fs.writeFileSync(path.join(appServer.readingLogDirectory, '20261229T153000Z-bbbbbbbb.snapshot.json'), '{');

        await open(page, '/?view=calendar');

        await expect(page.locator('#calendar-status')).toContainText('読書の履歴を組み立てられません');
        await expect(page.locator('#calendar-status')).toContainText('20261229T153000Z-bbbbbbbb.snapshot.json');
        await expect(page.locator('.cal__count')).toHaveCount(0);
        await expect(page.locator('#calendar-empty')).toBeHidden();
        await expect(page.locator('#calendar-summary')).toBeHidden();
        await cell(page, '2026-12-27').click();
        await expect(panel(page).locator('.daypanel__empty')).toContainText('読書の履歴を組み立てられません');
    });

    test('蔵書のタブにいる間に控えが増えたら、カレンダーに戻ったときに、読み直して出す', async ({ page, appServer }) => {
        await open(page, '/?view=calendar');
        await expect(page.locator('#calendar-status')).toContainText('読書の記録を、まだ取得していません');
        await page.locator('#view-tabs [data-view="library"]').click();
        writeReadingLog(appServer.readingLogDirectory);

        await page.locator('#view-tabs [data-view="calendar"]').click();

        await expect(cell(page, '2026-12-27')).toHaveAttribute('data-count', '3');
        await expect(page.locator('#calendar-status')).toBeHidden();
    });

    test('蔵書にない本の履歴も、件数に入れ、本の ID で出す。詳細は開けない', async ({ page, appServer }) => {
        const unknownAsin = 'B099999999';
        const directory = appServer.readingLogDirectory;
        writeSnapshot(directory, { captureId: '11111111', fetchedAt: '2026-12-20T15:30:00.000Z', books: { [unknownAsin]: 10 } });
        writeSnapshot(directory, { captureId: '22222222', fetchedAt: '2026-12-21T15:30:00.000Z', books: { [unknownAsin]: 50 } });
        writeFollowup(directory, { captureId: '22222222', fetchedAt: '2026-12-21T15:30:00.000Z', days: ['2026-12-21'] });

        await open(page, '/?view=calendar');
        await expect(cell(page, '2026-12-21')).toHaveAttribute('data-count', '1');
        await cell(page, '2026-12-21').click();

        const item = panelItem(page, `蔵書にない本（${unknownAsin}）`);
        await expect(item).toBeVisible();
        await expect(item.locator('[data-action="open-book"]')).toHaveCount(0);
    });
});

test.describe('「今日」の決め方（R-暦-4）', () => {
    test('「今日」と今月は、世界標準時ではなく、この PC の時刻での日付で決まる', async ({ page }) => {
        // 日本時間では 2027-01-01 の 1 時。世界標準時では、まだ 2026-12-31
        await page.clock.setFixedTime(new Date('2026-12-31T16:00:00.000Z'));

        await open(page, '/?view=calendar');

        await expect(page.locator('#calendar-month')).toHaveText('2027年1月');
        await expect(cell(page, '2027-01-01')).toHaveClass(/cal__cell--today/);
    });
});
