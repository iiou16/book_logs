// @ts-check
// Amazon のエクスポートから取り込んだ、読書のセッションの記録が、カレンダーとサマリーに出ることを確かめる E2E テスト。
// 記録は、テストが、サーバーの読むフォルダ（テストごとの一時フォルダ）に書く。「今日」は、2026-12-31（日本時間）に固定する
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('./app-test');
const { FIXTURE_BOOK_COUNT, FIXTURE_LIBRARY_PATH, serveFixtureData, serveLibraryJson, waitForBookshelf } = require('./fixture-data');
const { MANGA_BOOKSHELF, NOW, SINGLE, VOLUME_1, VOLUME_2, writeReadingLog, writeSessionImport } = require('./reading-log-data');

test.use({ timezoneId: 'Asia/Tokyo' });

/** 蔵書にない本。題名が、取り込んだ記録にあるものと、ないもの */
const BORROWED_WITH_TITLE = 'B0BORROWED1';
const BORROWED_WITHOUT_TITLE = 'B0BORROWED2';
/** 読んだ時間を記録しない頃の端末と、記録する端末 */
const OLD_DEVICE = 'aaaaaaaaaaaa';
const TIMING_DEVICE = 'bbbbbbbbbbbb';

const cell = (page, date) => page.locator(`.cal__cell[data-date="${date}"]`);
const panel = page => page.locator('#calendar-panel');
const panelItem = (page, bookTitle) => panel(page).locator('.daypanel__item', { hasText: bookTitle });
const sessionBadge = item => item.locator('[data-basis="sessions"]');
const summary = page => page.locator('#summary');

/**
 * ページを開き、起動が終わって、履歴を読み終えるまで待つ。
 * @param {import('@playwright/test').Page} page
 * @param {string} url - カレンダーか、サマリーの URL
 */
async function open(page, url) {
    await page.goto(url);
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
    const loaded = new URL(url, 'http://localhost').searchParams.get('view') === 'summary' ? summary(page) : page.locator('#calendar');
    await expect(loaded).toHaveAttribute('data-loaded', 'true');
}

/**
 * 取り込んだ記録を書く。
 *
 * | 日付 | セッション |
 * | --- | --- |
 * | 2022-05-10 | 冒険譚 1 と、蔵書にない本 2 冊（読んだ時間を記録しない頃の端末） |
 * | 2023-03-05 | 単発の本を 25 分読んだ。冒険譚 2 は、読んだ時間の記録がない（開いただけ） |
 * @param {string} directory
 */
function writeImportedSessions(directory) {
    writeSessionImport(directory, {
        captureId: '99999999', fetchedAt: '2026-12-31T02:00:00.000Z', titles: { [BORROWED_WITH_TITLE]: '借りて読んだ本' },
        sessions: [
            { asin: VOLUME_1, day: '2022-05-10', minutes: null, deviceId: OLD_DEVICE },
            { asin: BORROWED_WITH_TITLE, day: '2022-05-10', minutes: null, deviceId: OLD_DEVICE },
            { asin: BORROWED_WITHOUT_TITLE, day: '2022-05-10', minutes: null, deviceId: OLD_DEVICE },
            { asin: SINGLE, day: '2023-03-05', minutes: 25, deviceId: TIMING_DEVICE },
            { asin: VOLUME_2, day: '2023-03-05', minutes: null, deviceId: TIMING_DEVICE }
        ]
    });
}

test.beforeEach(async ({ page, appServer }) => {
    await page.clock.setFixedTime(NOW);
    await serveFixtureData(page);
    const library = JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8'));
    await serveLibraryJson(page, { ...library, bookshelves: [MANGA_BOOKSHELF] });
    await page.route('https://images-na.ssl-images-amazon.com/**', route => route.abort());
    writeReadingLog(appServer.readingLogDirectory);
    writeImportedSessions(appServer.readingLogDirectory);
});

test.describe('カレンダー', () => {
    test('取り込んだ記録の日に、冊数が出る。横のパネルで、取り込んだ記録であることと、読んだ時間の記録がないことが分かる（R-過去-8、R-過去-9）', async ({ page }) => {
        await open(page, '/?view=calendar&month=2022-05');

        await expect(cell(page, '2022-05-10')).toHaveAttribute('data-count', '3');
        await expect(page.locator('#calendar-summary')).toContainText('読んだ日 1 日');
        await cell(page, '2022-05-10').click();

        await expect(sessionBadge(panelItem(page, '冒険譚 1'))).toHaveText('取り込んだ記録（読んだ時間の記録なし）');
        await expect(panelItem(page, '冒険譚 1').locator('.reading-badge--finished')).toHaveCount(0);
    });

    test('蔵書にない本は、取り込んだ記録の題名で出す。題名もなければ、本の ID で出す（R-過去-10）', async ({ page }) => {
        await open(page, '/?view=calendar&month=2022-05');
        await cell(page, '2022-05-10').click();

        await expect(panelItem(page, '借りて読んだ本（蔵書にない本）')).toBeVisible();
        await expect(panelItem(page, '借りて読んだ本（蔵書にない本）').locator('[data-action="open-book"]')).toHaveCount(0);
        await expect(panelItem(page, `蔵書にない本（${BORROWED_WITHOUT_TITLE}）`)).toBeVisible();
    });

    test('読んだ時間のある履歴には、読んだ時間が出る。読んだ時間を記録する端末で、記録のない履歴は、開いただけとして出す（R-過去-6、R-過去-9）', async ({ page }) => {
        await open(page, '/?view=calendar&month=2023-03');

        await expect(cell(page, '2023-03-05')).toHaveAttribute('data-count', '1');
        await expect(cell(page, '2023-03-05').locator('.cal__mark--opened')).toHaveText('開 1');
        await cell(page, '2023-03-05').click();

        await expect(sessionBadge(panelItem(page, '単発の本'))).toHaveText('取り込んだ記録（読んだ時間 25 分）');
        await expect(panelItem(page, '冒険譚 2')).toContainText('開いた（読み進めたかは分からない）');
    });

    test('取り込んだ記録の履歴に、読了を付けられ、取り消せる。読み込み直しても残る（R-過去-7）', async ({ page }) => {
        await open(page, '/?view=calendar&month=2022-05');
        await cell(page, '2022-05-10').click();

        await panelItem(page, '冒険譚 1').getByRole('button', { name: '読了を付ける' }).click();
        await expect(panelItem(page, '冒険譚 1').locator('[data-finished="manual"]')).toBeVisible();
        await panelItem(page, '借りて読んだ本').getByRole('button', { name: '履歴を取り消す' }).click();
        await expect(cell(page, '2022-05-10')).toHaveAttribute('data-count', '2');

        await open(page, '/?view=calendar&month=2022-05');

        await expect(cell(page, '2022-05-10')).toHaveAttribute('data-count', '2');
        await expect(cell(page, '2022-05-10').locator('.cal__mark--finished')).toBeVisible();
    });

    test('取り込んだ記録は、読書中の本に入れない。毎日の控えからの履歴は、変わらずに出る（R-過去-7、R-過去-8）', async ({ page }) => {
        await open(page, '/?view=calendar');

        await expect(page.locator('#reading-now .reading-book__title')).toHaveText(['冒険譚 2', '星の物語', '単発の本']);
        await expect(cell(page, '2026-12-27')).toHaveAttribute('data-count', '3');
        await cell(page, '2026-12-27').click();
        await expect(sessionBadge(panelItem(page, '冒険譚 1'))).toHaveCount(0);
    });

    test('取り込んだ記録だけがあり、毎日の控えがまだなくても、履歴が出る', async ({ page, appServer }) => {
        for (const name of fs.readdirSync(appServer.readingLogDirectory).filter(fileName => !fileName.endsWith('.sessions.json'))) {
            fs.unlinkSync(path.join(appServer.readingLogDirectory, name));
        }

        await open(page, '/?view=calendar&month=2022-05');

        await expect(cell(page, '2022-05-10')).toHaveAttribute('data-count', '3');
        await expect(page.locator('#calendar-status')).toBeHidden();
    });

    test('読めない記録があれば、履歴を出さずに、読めないファイルの名前を知らせる（R-過去-12）', async ({ page, appServer }) => {
        const brokenName = '20261231T023000Z-88888888.sessions.json';
        fs.writeFileSync(path.join(appServer.readingLogDirectory, brokenName), JSON.stringify({ formatVersion: 1, sessions: 'なし' }));

        await open(page, '/?view=calendar&month=2022-05');

        await expect(page.locator('#calendar-status')).toContainText('読書の履歴を組み立てられません');
        await expect(page.locator('#calendar-status')).toContainText(brokenName);
        await expect(page.locator('.cal__count')).toHaveCount(0);
    });
});

test.describe('サマリー', () => {
    test('取り込んだ記録の年を選べ、その年の冊数が出る。本ごとの数と、読了が、いつからの分かを分けて書く（R-過去-8、R-過去-11）', async ({ page }) => {
        await open(page, '/?view=summary');

        await expect(page.locator('#summary-year option:not([disabled])')).toHaveText(['2026年', '2025年', '2024年', '2023年', '2022年']);
        await expect(summary(page).locator('[data-summary-note="session-start"]')).toContainText('2022.5.10 からの分');
        await expect(summary(page).locator('[data-summary-note="tracking-start"]')).toContainText('読んだ位置の取得を始めた 2026.12.26 からの分');
        await expect(summary(page).locator('[data-summary-note="tracking-start"]')).toContainText('読み終えたかが分かりません');

        await page.locator('#summary-year').selectOption('2022');

        await expect(summary(page).locator('[data-summary="total"]')).toHaveText('3');
        await expect(summary(page).locator('[data-summary="read-days"]')).toHaveText('1');
        await expect(summary(page).locator('[data-block="ranking"]')).toContainText('借りて読んだ本（蔵書にない本）');
    });

    test('読書中の本の数は、取り込んだ記録があっても、毎日の控えだけから数える（R-過去-7）', async ({ page }) => {
        await open(page, '/?view=summary');

        await expect(summary(page).locator('[data-summary="in-progress-books"]')).toHaveText('3');
    });
});
