// @ts-check
// 購入日から出す、買った本のカレンダーとサマリーを確かめる E2E テスト。
// 買った本は、蔵書の本の購入日から出す。読書の控えは、使うテストだけが書く。「今日」は、2026-12-31（日本時間）に固定する
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('./app-test');
const { FIXTURE_BOOK_COUNT, FIXTURE_LIBRARY_PATH, serveFixtureData, serveLibraryJson, waitForBookshelf } = require('./fixture-data');
const { MANGA_BOOKSHELF, NOW, OPENED, SINGLE, UNDECIDED, VOLUME_1, VOLUME_2, writeReadingLog } = require('./reading-log-data');

test.use({ timezoneId: 'Asia/Tokyo' });

/**
 * 蔵書の本のうち、購入日と読書の状態を変える本。ほかの 6 冊は、テスト用データのまま（2023-11-15 に買った、読了の本）。
 *
 * | 本 | 買った日（日本時間） | 読書の状態 |
 * | --- | --- | --- |
 * | 冒険譚 1 | 2026-12-26（土） | 読了 |
 * | 冒険譚 2 | 2026-12-26（土） | 不明 |
 * | 単発の本 | 2026-12-27（日） | 不明 |
 * | 星の物語（共著） | 2026-12-01（火）の 0 時ちょうど。UTC では、前の日の 11-30 | 不明 |
 * | 月の物語 | 購入日を持たない | 不明 |
 */
const PURCHASE_CHANGES = {
    [VOLUME_1]: { acquiredTime: Date.parse('2026-12-26T03:00:00.000Z') },
    [VOLUME_2]: { acquiredTime: Date.parse('2026-12-26T04:00:00.000Z'), readStatus: 'UNKNOWN' },
    [SINGLE]: { acquiredTime: Date.parse('2026-12-27T03:00:00.000Z'), readStatus: 'UNKNOWN' },
    [UNDECIDED]: { acquiredTime: Date.parse('2026-11-30T15:00:00.000Z'), readStatus: 'UNKNOWN', authors: '著者B, 著者D' },
    [OPENED]: { acquiredTime: undefined, readStatus: 'UNKNOWN' }
};

const calendar = page => page.locator('#calendar-view');
const cell = (page, date) => page.locator(`.cal__cell[data-date="${date}"]`);
const panel = page => page.locator('#calendar-panel');
const summary = page => page.locator('#summary');
const figure = (page, key) => summary(page).locator(`[data-summary="${key}"]`);
const block = (page, name) => summary(page).locator(`[data-block="${name}"]`);
const subjectButton = (page, view, subject) => page.locator(`#${view}-subject [data-subject="${subject}"]`);

/**
 * ページを開き、起動が終わるまで待つ。カレンダーかサマリーを開いたときは、控えを読み終えるまで待つ。
 * @param {import('@playwright/test').Page} page
 * @param {string} url
 */
async function open(page, url) {
    await page.goto(url);
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
    const view = new URL(url, 'http://localhost').searchParams.get('view');
    if (view === 'calendar' || view === 'summary') {
        await expect(page.locator(`#${view}`)).toHaveAttribute('data-loaded', 'true');
    }
}

test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(NOW);
    await serveFixtureData(page);
    const library = JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8'));
    const books = Object.fromEntries(Object.entries(library.books).map(([bookId, book]) => [bookId, { ...book, ...PURCHASE_CHANGES[bookId] }]));
    await serveLibraryJson(page, { ...library, books, bookshelves: [MANGA_BOOKSHELF] });
    await page.route('https://images-na.ssl-images-amazon.com/**', route => route.abort());
});

test.describe('出す記録の種類の切り替え（R-購入-3）', () => {
    test('既定は読んだ本。買った本を選ぶと、URL に入り、読み込み直しても、同じ表示に戻る', async ({ page }) => {
        await open(page, '/?view=calendar&month=2026-12');
        await expect(subjectButton(page, 'calendar', 'read')).toHaveAttribute('aria-pressed', 'true');
        await expect(cell(page, '2026-12-26')).toHaveAttribute('data-count', '0');

        await subjectButton(page, 'calendar', 'bought').click();

        await expect(cell(page, '2026-12-26')).toHaveAttribute('data-count', '2');
        expect(new URL(page.url()).searchParams.get('records')).toBe('bought');

        await page.reload();
        await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

        await expect(subjectButton(page, 'calendar', 'bought')).toHaveAttribute('aria-pressed', 'true');
        await expect(cell(page, '2026-12-26')).toHaveAttribute('data-count', '2');

        await subjectButton(page, 'calendar', 'read').click();

        await expect(cell(page, '2026-12-26')).toHaveAttribute('data-count', '0');
        expect(new URL(page.url()).searchParams.has('records')).toBe(false);
    });

    test('サマリーで選んだ種類は、カレンダーに移っても、同じになる', async ({ page }) => {
        await open(page, '/?view=summary');

        await subjectButton(page, 'summary', 'bought').click();
        await expect(figure(page, 'total')).toHaveText('10');
        await page.getByRole('tab', { name: 'カレンダー' }).click();

        await expect(subjectButton(page, 'calendar', 'bought')).toHaveAttribute('aria-pressed', 'true');
        await expect(cell(page, '2026-12-26')).toHaveAttribute('data-count', '2');
    });

    test('パネルを開いたまま種類を変えると、パネルは閉じる', async ({ page }) => {
        await open(page, '/?view=calendar&month=2026-12');
        await cell(page, '2026-12-26').click();
        await expect(panel(page)).toBeVisible();

        await subjectButton(page, 'calendar', 'bought').click();

        await expect(panel(page)).toBeHidden();
    });
});

test.describe('買った本のカレンダー（R-購入-1、R-購入-2、R-購入-4、R-購入暦-1〜5）', () => {
    test.beforeEach(async ({ page }) => {
        await open(page, '/?view=calendar&records=bought&month=2026-12');
    });

    test('読書の記録が 1 つもなくても、マスの件数と濃さが、その日に買った冊数になる。控えがないことは、知らせない', async ({ page }) => {
        await expect(cell(page, '2026-12-26')).toHaveAttribute('data-count', '2');
        await expect(cell(page, '2026-12-26')).toHaveAttribute('data-level', '4');
        await expect(cell(page, '2026-12-27')).toHaveAttribute('data-count', '1');
        await expect(cell(page, '2026-12-27')).toHaveAttribute('data-level', '2');
        await expect(cell(page, '2026-12-26')).toHaveAttribute('aria-label', '2026-12-26 買った本 2冊');
        await expect(cell(page, '2026-12-28')).toHaveAttribute('data-count', '0');
        await expect(page.locator('#calendar-status')).toBeHidden();
        await expect(page.locator('#calendar-empty')).toBeHidden();
    });

    test('購入日は、ブラウザの時間帯での日付になる。日本時間の 0 時ちょうどに買った本は、その日に入る', async ({ page }) => {
        await expect(cell(page, '2026-12-01')).toHaveAttribute('data-count', '1');

        await page.getByRole('button', { name: '前の月' }).click();

        await expect(page.locator('#calendar-month')).toHaveText('2026年11月');
        await expect(cell(page, '2026-11-30')).toHaveAttribute('data-count', '0');
        await expect(page.locator('#calendar-empty')).toBeVisible();
    });

    test('月の見出しに、その月に買った冊数を出す。購入日を持たない本は、どの月にも数えない', async ({ page }) => {
        await expect(calendar(page).locator('[data-summary="bought-books"]')).toHaveText('4');
        await expect(page.locator('#calendar-summary')).toBeHidden();

        await page.goto('/?view=calendar&records=bought&month=2023-11');
        await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

        await expect(calendar(page).locator('[data-summary="bought-books"]')).toHaveText('6');
        await expect(cell(page, '2023-11-15')).toHaveAttribute('data-count', '6');
    });

    test('日にマウスを載せると、その日に買った本のカードが出る。買っていない日は、出ない', async ({ page }) => {
        const card = page.locator('#calendar-hovercard');

        await cell(page, '2026-12-26').hover();

        await expect(card).toBeVisible();
        await expect(card.locator('.cal__hovercard-title')).toContainText('に買った本');
        await expect(card.locator('.reading-book__title')).toHaveText(['冒険譚 1', '冒険譚 2']);

        await cell(page, '2026-12-28').hover();

        await expect(card).toBeHidden();
    });

    test('日を押すと、横のパネルに、その日に買った本が並ぶ。本を押すと、本の詳細が開く。直す操作は、ない', async ({ page }) => {
        await cell(page, '2026-12-26').click();

        await expect(panel(page).locator('.daypanel__title')).toContainText('に買った本');
        await expect(panel(page).locator('.daypanel__item .reading-book__title')).toHaveText(['冒険譚 1', '冒険譚 2']);
        await expect(panel(page).locator('.daypanel__controls')).toHaveCount(0);

        await panel(page).locator('.daypanel__item', { hasText: '冒険譚 2' }).locator('[data-action="open-book"]').click();

        await expect(page.locator('#book-modal')).toHaveClass(/show/);
        await expect(page.locator('#modal-body')).toContainText('冒険譚 2');
    });

    test('買っていない日のパネルは、買った本がないことを出す', async ({ page }) => {
        await cell(page, '2026-12-28').click();

        await expect(panel(page).locator('.daypanel__empty')).toHaveText('この日に買った本はありません');
    });

    test('本棚で絞り込むと、マスの件数、内訳のカード、横のパネル、月の見出しが、そろって変わる', async ({ page }) => {
        await page.locator('#calendar-bookshelf').selectOption(MANGA_BOOKSHELF.id);

        await expect(cell(page, '2026-12-26')).toHaveAttribute('data-count', '2');
        await expect(cell(page, '2026-12-27')).toHaveAttribute('data-count', '0');
        await expect(cell(page, '2026-12-01')).toHaveAttribute('data-count', '0');
        await expect(calendar(page).locator('[data-summary="bought-books"]')).toHaveText('2');

        await page.locator('#calendar-bookshelf').selectOption('unshelved');

        await expect(cell(page, '2026-12-26')).toHaveAttribute('data-count', '0');
        await expect(cell(page, '2026-12-27')).toHaveAttribute('data-count', '1');
        await expect(calendar(page).locator('[data-summary="bought-books"]')).toHaveText('2');
        await cell(page, '2026-12-27').hover();
        await expect(page.locator('#calendar-hovercard .reading-book__title')).toHaveText(['単発の本']);
        await cell(page, '2026-12-27').click();
        await expect(panel(page).locator('.daypanel__item .reading-book__title')).toHaveText(['単発の本']);
    });
});

test.describe('買った本のカレンダーと、読書の控え（R-購入-4、R-購入暦-2、R-購入暦-3、R-購入暦-5）', () => {
    test('読んだ本を出しているときも、日の一覧に、その日に買った本を足し、月の見出しに、買った冊数を出す', async ({ page, appServer }) => {
        writeReadingLog(appServer.readingLogDirectory);
        await open(page, '/?view=calendar&month=2026-12');
        // マスの件数は、読んだ冊数のまま（12/26 は、冒険譚 1 を読んだ）
        await expect(cell(page, '2026-12-26')).toHaveAttribute('data-count', '1');
        await expect(calendar(page).locator('[data-summary="bought-books"]')).toHaveText('4');
        await expect(page.locator('#calendar-summary')).toBeVisible();

        await cell(page, '2026-12-26').click();

        await expect(panel(page).locator('.daypanel__title')).toContainText('の読書');
        await expect(panel(page).locator('.daypanel__heading', { hasText: 'この日に買った本' })).toBeVisible();
        await expect(panel(page).locator('[data-purchased-book-id] .reading-book__title')).toHaveText(['冒険譚 1', '冒険譚 2']);
        await expect(panel(page).locator('[data-entry-id]')).toHaveCount(1);
    });

    test('読んだ記録のない日でも、買った本があれば、記録がないことに添えて、買った本を出す', async ({ page, appServer }) => {
        writeReadingLog(appServer.readingLogDirectory);
        await open(page, '/?view=calendar&month=2026-12');

        await cell(page, '2026-12-01').click();

        await expect(panel(page).locator('.daypanel__empty')).toHaveText('この日の記録はありません');
        await expect(panel(page).locator('[data-purchased-book-id] .reading-book__title')).toHaveText(['星の物語']);
    });

    test('読んだ本を出しているときも、本棚で絞り込むと、日の一覧に添える買った本と、月の見出しの買った冊数が、そろって変わる', async ({ page, appServer }) => {
        writeReadingLog(appServer.readingLogDirectory);
        await open(page, '/?view=calendar&month=2026-12');

        await page.locator('#calendar-bookshelf').selectOption(MANGA_BOOKSHELF.id);

        await expect(calendar(page).locator('[data-summary="bought-books"]')).toHaveText('2');
        await cell(page, '2026-12-26').click();
        await expect(panel(page).locator('[data-purchased-book-id] .reading-book__title')).toHaveText(['冒険譚 1', '冒険譚 2']);
        // 単発の本は、どの本棚にも入っていない
        await cell(page, '2026-12-27').click();
        await expect(panel(page).locator('.daypanel__title')).toContainText('の読書');
        await expect(panel(page).locator('[data-purchased-book-id]')).toHaveCount(0);
    });

    test('買った本を出しているときは、読書の印、読書中の本、確かめるものを出さない', async ({ page, appServer }) => {
        writeReadingLog(appServer.readingLogDirectory);
        await open(page, '/?view=calendar&month=2026-12');
        await expect(page.locator('#reading-now')).toBeVisible();
        await expect(page.locator('#calendar-review button').first()).toBeVisible();

        await subjectButton(page, 'calendar', 'bought').click();

        await expect(page.locator('#reading-now')).toBeHidden();
        await expect(page.locator('#calendar-review')).toBeHidden();
        await expect(calendar(page).locator('.cal__mark')).toHaveCount(0);
        // 12/30 は、読んだ本はあるが、買った本はない
        await expect(cell(page, '2026-12-30')).toHaveAttribute('data-count', '0');
    });

    test('確かめるものの一覧を開いたまま、サマリーの側で買った本に変えると、カレンダーに戻ったときに、一覧は閉じている', async ({ page, appServer }) => {
        writeReadingLog(appServer.readingLogDirectory);
        await open(page, '/?view=calendar&month=2026-12');
        await page.locator('#calendar-review button', { hasText: '日付が決まっていない履歴' }).click();
        await expect(panel(page)).toBeVisible();

        await page.getByRole('tab', { name: 'サマリー' }).click();
        await subjectButton(page, 'summary', 'bought').click();
        await page.getByRole('tab', { name: 'カレンダー' }).click();

        await expect(subjectButton(page, 'calendar', 'bought')).toHaveAttribute('aria-pressed', 'true');
        await expect(panel(page)).toBeHidden();
    });

    test('読めない控えがあっても、買った本のカレンダーは出る', async ({ page, appServer }) => {
        fs.mkdirSync(appServer.readingLogDirectory, { recursive: true });
        fs.writeFileSync(path.join(appServer.readingLogDirectory, '20261229T153000Z-bbbbbbbb.snapshot.json'), '{');

        await open(page, '/?view=calendar&records=bought&month=2026-12');

        await expect(page.locator('#calendar-status')).toBeHidden();
        await expect(cell(page, '2026-12-26')).toHaveAttribute('data-count', '2');
        await cell(page, '2026-12-26').click();
        await expect(panel(page).locator('.daypanel__item .reading-book__title')).toHaveText(['冒険譚 1', '冒険譚 2']);

        await subjectButton(page, 'calendar', 'read').click();

        await expect(page.locator('#calendar-status')).toContainText('読書の履歴を組み立てられません');
        await expect(calendar(page).locator('[data-summary="bought-books"]')).toHaveText('4');
        // 読書の履歴を出せない日の一覧にも、買った本は添える
        await cell(page, '2026-12-26').click();
        await expect(panel(page).locator('.daypanel__title')).toContainText('の読書');
        await expect(panel(page).locator('[data-purchased-book-id] .reading-book__title')).toHaveText(['冒険譚 1', '冒険譚 2']);
    });
});

test.describe('買った本のサマリー（R-購入-1、R-購入-2、R-購入-4、R-購入集計-1〜6）', () => {
    test.describe('読書の記録が 1 つもないとき', () => {
        test.beforeEach(async ({ page }) => {
            await open(page, '/?view=summary&records=bought');
        });

        test('概況に、買った冊数、シリーズ、著者、最初〜最後の購入日、購入日の分からない本の冊数が出る', async ({ page }) => {
            await expect(figure(page, 'total')).toHaveText('10');
            await expect(block(page, 'overview')).toContainText('買った冊数');
            // 冒険譚（1、2）、四季物語（手動の設定でまとめた、春の章と夏の章）、星座の本（1〜3）
            await expect(figure(page, 'unique-series')).toHaveText('3');
            // 著者A、著者B、著者C、著者D。購入日のない「月の物語」の著者は、数えない（著者B は、星の物語で数える）
            await expect(figure(page, 'unique-authors')).toHaveText('4');
            await expect(figure(page, 'period')).toHaveText('2023.11.15 〜 2026.12.27');
            await expect(figure(page, 'undated-books')).toHaveText('1');
            await expect(page.locator('#summary-status')).toBeHidden();
            await expect(page.locator('#summary-review')).toBeEmpty();
        });

        test('推移、年間ヒートマップ、曜日が、買った冊数で出る。日付は、ブラウザの時間帯で数える', async ({ page }) => {
            await expect(block(page, 'trend')).toContainText('買った冊数の推移');
            await expect(block(page, 'trend').locator('.trend-chart__col[data-key="2023"]')).toHaveAttribute('data-count', '6');
            await expect(block(page, 'trend').locator('.trend-chart__col[data-key="2024"]')).toHaveAttribute('data-count', '0');
            await expect(block(page, 'trend').locator('.trend-chart__col[data-key="2026"]')).toHaveAttribute('data-count', '4');
            await expect(figure(page, 'heatmap-year')).toHaveText('2026');
            const heatmapCell = date => block(page, 'heatmap').locator(`.year-heatmap__cell[data-date="${date}"]`);
            await expect(heatmapCell('2026-12-26')).toHaveAttribute('data-count', '2');
            await expect(heatmapCell('2026-12-01')).toHaveAttribute('data-count', '1');
            await expect(heatmapCell('2026-11-30')).toHaveAttribute('data-count', '0');
            await expect(block(page, 'heatmap').locator('.year-heatmap__cell--marked')).toHaveCount(0);
            const weekday = label => block(page, 'weekday').locator(`[data-weekday="${label}"]`);
            await expect(weekday('火')).toHaveAttribute('data-count', '1');
            await expect(weekday('土')).toHaveAttribute('data-count', '2');
            await expect(weekday('日')).toHaveAttribute('data-count', '1');
            await expect(weekday('月')).toHaveAttribute('data-count', '0');
        });

        test('本棚ごとの内訳と、シリーズ・本ごと、著者ごとのランキングが出る', async ({ page }) => {
            const breakdownRow = key => block(page, 'breakdown').locator(`[data-category="${key}"]`);
            await expect(breakdownRow(MANGA_BOOKSHELF.id)).toHaveAttribute('data-count', '2');
            await expect(breakdownRow('unshelved')).toHaveAttribute('data-count', '8');

            const rankingRows = block(page, 'ranking').locator('.summary-bars__row');
            await expect(block(page, 'ranking')).toContainText('よく買ったシリーズ・本');
            // シリーズは、巻をまとめて数える。同数は、名前の順
            await expect(rankingRows.locator('.summary-bars__label'))
                .toHaveText(['星座の本', '冒険譚', '四季物語', '冒険譚 完結編', '単発の本', '星の物語']);
            await expect(rankingRows.nth(0)).toHaveAttribute('data-count', '3');
            await expect(rankingRows.nth(1)).toHaveAttribute('data-count', '2');
            await expect(rankingRows.nth(3)).toHaveAttribute('data-count', '1');

            // 共著の「星の物語」は、著者B と 著者D の、それぞれで数える
            const authorRows = block(page, 'author-ranking').locator('.summary-bars__row');
            await expect(authorRows.locator('.summary-bars__label')).toHaveText(['著者A', '著者C', '著者B', '著者D']);
            await expect(authorRows.nth(0)).toHaveAttribute('data-count', '6');
            await expect(authorRows.nth(1)).toHaveAttribute('data-count', '3');
            await expect(authorRows.nth(2)).toHaveAttribute('data-count', '1');
            await expect(authorRows.nth(3)).toHaveAttribute('data-count', '1');
        });

        test('積読に、買ったまま読んでいない本の冊数と、買った年ごとの、読んだ本の割合が出る', async ({ page }) => {
            // 読書の状態が読了でない、冒険譚 2、単発の本、星の物語
            await expect(figure(page, 'unread-books')).toHaveText('3');
            const yearRows = block(page, 'backlog').locator('.summary-bars__row');
            await expect(yearRows).toHaveCount(2);
            await expect(yearRows.nth(0)).toHaveAttribute('data-year', '2023');
            await expect(yearRows.nth(0)).toContainText('6 / 6冊（100%）');
            await expect(yearRows.nth(1)).toHaveAttribute('data-year', '2026');
            await expect(yearRows.nth(1)).toContainText('1 / 4冊（25%）');
        });

        test('読んだ位置の控えが 1 つもないときは、積読に、Kindle の読書の状態だけで数えていることを断る', async ({ page }) => {
            await expect(block(page, 'backlog').locator('[data-summary-note="backlog-caveat"]'))
                .toContainText('まだ取得していないので、Kindle の読書の状態だけで数えています');
        });

        test('年を選ぶと、その年に買った本だけを数える。買った本のない年は、そのことを出す', async ({ page }) => {
            await page.locator('#summary-year').selectOption('2023');

            await expect(figure(page, 'total')).toHaveText('6');
            await expect(figure(page, 'unread-books')).toHaveText('0');
            await expect(figure(page, 'undated-books')).toHaveText('1');
            expect(new URL(page.url()).searchParams.get('year')).toBe('2023');

            await page.locator('#summary-year').selectOption('2024');

            await expect(page.locator('#summary-empty')).toHaveText('この期間に買った本はありません（購入日の分からない本が 1 冊あります）');
            await expect(page.locator('#summary-content')).toBeHidden();
        });

        test('読んだ本に戻すと、読書のサマリーに戻る', async ({ page }) => {
            await subjectButton(page, 'summary', 'read').click();

            await expect(page.locator('#summary-status')).toContainText('読書の記録を、まだ取得していません');
            await expect(page.locator('#summary-content')).toBeHidden();
            await expect(page.locator('#summary-empty')).toBeHidden();
        });
    });

    test('読んだ本から買った本に切り替えると、読書の記録をまだ取得していないことの知らせを消す', async ({ page }) => {
        await open(page, '/?view=summary');
        await expect(page.locator('#summary-status')).toContainText('まだ取得していません');

        await subjectButton(page, 'summary', 'bought').click();

        await expect(figure(page, 'total')).toHaveText('10');
        await expect(page.locator('#summary-status')).toBeHidden();
    });

    test('読んだ本から買った本に切り替えると、読書の、確かめるものへの入口を消す', async ({ page, appServer }) => {
        writeReadingLog(appServer.readingLogDirectory);
        await open(page, '/?view=summary');
        await expect(page.locator('#summary-review')).not.toBeEmpty();

        await subjectButton(page, 'summary', 'bought').click();

        await expect(figure(page, 'total')).toHaveText('10');
        await expect(page.locator('#summary-review')).toBeEmpty();
    });

    test('読書の記録のある本は、Kindle の読書の状態が読了でなくても、積読から外れる', async ({ page, appServer }) => {
        writeReadingLog(appServer.readingLogDirectory);

        await open(page, '/?view=summary&records=bought');

        // 冒険譚 2、単発の本、星の物語は、どれも、読んだ履歴がある
        await expect(figure(page, 'unread-books')).toHaveText('0');
        await expect(block(page, 'backlog').locator('.summary-bars__row[data-year="2026"]')).toContainText('4 / 4冊（100%）');
        await expect(block(page, 'backlog').locator('[data-summary-note="backlog-caveat"]')).toHaveCount(0);
        await expect(figure(page, 'total')).toHaveText('10');
        // 読書の、確かめるものへの入口は、出さない
        await expect(page.locator('#summary-review')).toBeEmpty();
    });

    test('読めない控えがあっても、買った本の集計は出す。積読だけは、数えられない理由を出す', async ({ page, appServer }) => {
        fs.mkdirSync(appServer.readingLogDirectory, { recursive: true });
        fs.writeFileSync(path.join(appServer.readingLogDirectory, '20261229T153000Z-bbbbbbbb.snapshot.json'), '{');

        await open(page, '/?view=summary&records=bought');

        await expect(figure(page, 'total')).toHaveText('10');
        await expect(page.locator('#summary-status')).toBeHidden();
        await expect(block(page, 'backlog')).toContainText('読書の履歴を組み立てられません');
        await expect(block(page, 'backlog')).toContainText('20261229T153000Z-bbbbbbbb.snapshot.json');
        await expect(figure(page, 'unread-books')).toHaveCount(0);
    });
});
