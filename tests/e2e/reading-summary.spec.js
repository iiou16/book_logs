// @ts-check
// 読書のサマリー（期間、概況、推移、ヒートマップ、曜日、内訳、ランキング、カレンダーへの入口）を確かめる E2E テスト。
// 控えは、テストが、サーバーの読むフォルダ（テストごとの一時フォルダ）に書く（tests/e2e/reading-log-data.js）。「今日」は、2026-12-31（日本時間）に固定する
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('./app-test');
const {
    FIXTURE_BOOK_COUNT, FIXTURE_LIBRARY_PATH, serveFixtureData, serveLibraryJson, waitForBookshelf, writeStoredUserData
} = require('./fixture-data');
const {
    MANGA_BOOKSHELF, NOVEL, NOW, OPENED, SINGLE, UNDECIDED, VOLUME_2, writeFollowup, writeReadingLog
} = require('./reading-log-data');

test.use({ timezoneId: 'Asia/Tokyo' });

const summary = page => page.locator('#summary');
const figure = (page, key) => summary(page).locator(`[data-summary="${key}"]`);
const block = (page, name) => summary(page).locator(`[data-block="${name}"]`);
const trendBar = (page, key) => block(page, 'trend').locator(`.trend-chart__col[data-key="${key}"]`);
const heatmapCell = (page, date) => block(page, 'heatmap').locator(`.year-heatmap__cell[data-date="${date}"]`);
const review = (page, kind) => page.locator(`#summary-review [data-review="${kind}"]`);

/**
 * ページを開き、起動が終わるまで待つ。サマリーを開いたときは、履歴を読み終えるまで待つ。
 * @param {import('@playwright/test').Page} page
 * @param {string} url
 */
async function open(page, url) {
    await page.goto(url);
    await waitForBookshelf(page, FIXTURE_BOOK_COUNT);
    if (new URL(url, 'http://localhost').searchParams.get('view') === 'summary') {
        await expect(summary(page)).toHaveAttribute('data-loaded', 'true');
    }
}

/**
 * 2025 年の読んだ日（どの本かは分からない）を持つ、取得の後の記録を足す。毎日の取得を始める前の年に当たる。
 * @param {string} directory
 */
function writeEarlierReadDays(directory) {
    writeFollowup(directory, { captureId: '44444444', fetchedAt: '2026-12-29T15:30:00.000Z', days: ['2025-03-01', '2025-03-02'] });
}

test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(NOW);
    await serveFixtureData(page);
    const library = JSON.parse(fs.readFileSync(FIXTURE_LIBRARY_PATH, 'utf8'));
    await serveLibraryJson(page, { ...library, bookshelves: [MANGA_BOOKSHELF] });
    await page.route('https://images-na.ssl-images-amazon.com/**', route => route.abort());
});

test.describe('概況（R-集計-2、R-読書集計-1〜3）', () => {
    test.beforeEach(async ({ page, appServer }) => {
        writeReadingLog(appServer.readingLogDirectory);
        await open(page, '/?view=summary');
    });

    test('延べの冊数、読んだ本、シリーズ、集計期間が出る。同じ本を 2 日読むと、2 冊に数える', async ({ page }) => {
        // 12/26 に 1 冊、12/27 に 3 冊、12/30 に 2 冊と、日付が決まっていない 1 冊
        await expect(figure(page, 'total')).toHaveText('7');
        await expect(figure(page, 'unique-books')).toHaveText('5');
        await expect(figure(page, 'unique-series')).toHaveText('2');
        await expect(figure(page, 'period')).toHaveText('2026.12.26 〜 2026.12.30');
    });

    test('読んだ日数、読み終えた本、読書中の本が出る。推定の読了を含むことを書く', async ({ page }) => {
        // 読んだ履歴のある 3 日（12/26、12/27、12/30）と、どの本かが分からない読んだ日の 3 日（12/20、12/28、12/29）
        await expect(figure(page, 'read-days')).toHaveText('6');
        await expect(figure(page, 'finished-books')).toHaveText('2');
        await expect(block(page, 'overview')).toContainText('推定の読了 1 件を含みます');
        await expect(figure(page, 'in-progress-books')).toHaveText('3');
        await expect(summary(page).locator('[data-summary-note="estimated"]')).toBeVisible();
    });

    test('本ごとの数が、いつからの分かを書く。「開いた」だけの履歴は、数に入れず、件数を別に出す', async ({ page }) => {
        await expect(summary(page).locator('[data-summary-note="tracking-start"]')).toContainText('2026.12.26 からの分');
        await expect(figure(page, 'opened-only')).toHaveText('1');
        await expect(block(page, 'ranking')).not.toContainText('月の物語');
    });
});

test.describe('期間（R-集計-1）', () => {
    test.beforeEach(async ({ appServer }) => {
        writeReadingLog(appServer.readingLogDirectory);
        writeEarlierReadDays(appServer.readingLogDirectory);
    });

    test('既定は全期間。年を選ぶと、数が変わり、URL に年が入る。読み込み直しても、同じ期間に戻る', async ({ page }) => {
        await open(page, '/?view=summary');
        await expect(page.locator('#summary-all-time')).toHaveAttribute('aria-pressed', 'true');
        await expect(figure(page, 'read-days')).toHaveText('8');
        expect(new URL(page.url()).searchParams.has('year')).toBe(false);

        await page.locator('#summary-year').selectOption('2025');

        await expect(figure(page, 'total')).toHaveText('0');
        await expect(figure(page, 'read-days')).toHaveText('2');
        await expect(page.locator('#summary-all-time')).toHaveAttribute('aria-pressed', 'false');
        expect(new URL(page.url()).searchParams.get('year')).toBe('2025');

        await page.reload();
        await waitForBookshelf(page, FIXTURE_BOOK_COUNT);

        await expect(summary(page)).toHaveAttribute('data-loaded', 'true');
        await expect(page.locator('#summary-year')).toHaveValue('2025');
        await expect(figure(page, 'read-days')).toHaveText('2');
    });

    test('選べる年は、いちばん古い年からいちばん新しい年まで。前の年・次の年は、その範囲で動く', async ({ page }) => {
        await open(page, '/?view=summary');
        await expect(page.locator('#summary-year option:not([disabled])')).toHaveText(['2026年', '2025年']);
        // 全期間のときの基準の年は、ヒートマップの年（記録のあるいちばん新しい年）
        await expect(page.getByRole('button', { name: '次の年' })).toBeDisabled();

        await page.getByRole('button', { name: '前の年' }).click();

        await expect(page.locator('#summary-year')).toHaveValue('2025');
        await expect(page.getByRole('button', { name: '前の年' })).toBeDisabled();

        await page.getByRole('button', { name: '次の年' }).click();

        await expect(page.locator('#summary-year')).toHaveValue('2026');
        await expect(figure(page, 'total')).toHaveText('7');

        await page.locator('#summary-all-time').click();

        await expect(page.locator('#summary-year')).toHaveValue('');
        expect(new URL(page.url()).searchParams.has('year')).toBe(false);
    });

    test('URL の年が読めない値のときは、全期間を開く', async ({ page }) => {
        await open(page, '/?view=summary&year=abcd');

        await expect(page.locator('#summary-all-time')).toHaveAttribute('aria-pressed', 'true');
        await expect(figure(page, 'total')).toHaveText('7');
    });

    test('記録のない年を開くと、記録がないことを出す（R-集計-8）', async ({ page }) => {
        await open(page, '/?view=summary&year=2024');

        await expect(page.locator('#summary-empty')).toHaveText('この期間の読書の記録はありません');
        await expect(page.locator('#summary-content')).toBeHidden();
        await expect(page.locator('#summary-year')).toHaveValue('2024');
    });
});

test.describe('推移（R-集計-3）', () => {
    test.beforeEach(async ({ appServer }) => {
        writeReadingLog(appServer.readingLogDirectory);
    });

    test('全期間は、年別が既定。月別と週別に切り替えられる。日付が決まっていない履歴は、月別と年別にだけ入る', async ({ page }) => {
        await open(page, '/?view=summary');
        await expect(block(page, 'trend').getByRole('button', { name: '年別' })).toHaveAttribute('aria-pressed', 'true');
        await expect(trendBar(page, '2026')).toHaveAttribute('data-count', '7');
        await expect(figure(page, 'trend-scope')).toHaveText('対象: 全期間');

        await block(page, 'trend').getByRole('button', { name: '月別' }).click();

        await expect(trendBar(page, '2026-12')).toHaveAttribute('data-count', '7');
        await expect(trendBar(page, '2026-12')).toContainText('2026年12月 7冊');

        await block(page, 'trend').getByRole('button', { name: '週別' }).click();

        // 月曜始まり。12/26（土）と 12/27（日）は 12/21 の週、12/30（水）は 12/28 の週
        await expect(trendBar(page, '2026-12-21')).toHaveAttribute('data-count', '4');
        await expect(trendBar(page, '2026-12-28')).toHaveAttribute('data-count', '2');
    });

    test('年を選ぶと、月別が既定になり、年別は選べない', async ({ page }) => {
        await open(page, '/?view=summary&year=2026');

        await expect(block(page, 'trend').getByRole('button', { name: '月別' })).toHaveAttribute('aria-pressed', 'true');
        await expect(block(page, 'trend').getByRole('button', { name: '年別' })).toHaveCount(0);
        await expect(figure(page, 'trend-scope')).toHaveText('対象: 2026年');
    });
});

test.describe('ヒートマップと曜日（R-集計-4、R-集計-5、R-読書集計-4、R-読書集計-6）', () => {
    test.beforeEach(async ({ appServer }) => {
        writeReadingLog(appServer.readingLogDirectory);
        writeEarlierReadDays(appServer.readingLogDirectory);
    });

    test('全期間は、記録のあるいちばん新しい年の、日ごとの冊数と濃さを出す。どの本かが分からない読んだ日には、印を出す', async ({ page }) => {
        await open(page, '/?view=summary');

        await expect(figure(page, 'heatmap-year')).toHaveText('2026');
        await expect(heatmapCell(page, '2026-12-27')).toHaveAttribute('data-count', '3');
        await expect(heatmapCell(page, '2026-12-27')).toHaveAttribute('data-level', '4');
        await expect(heatmapCell(page, '2026-12-26')).toHaveAttribute('data-level', '2');
        await expect(heatmapCell(page, '2026-12-20')).toHaveClass(/year-heatmap__cell--marked/);
        // 日付が決まっていない履歴の候補の日は、冊数に入れない
        await expect(heatmapCell(page, '2026-12-28')).toHaveAttribute('data-count', '0');
        await expect(block(page, 'heatmap').locator('.year-heatmap__month')).toHaveCount(12);
    });

    test('毎日の取得を始める前の年も、読書インサイトの読んだ日から、ヒートマップと読んだ日数が出る', async ({ page }) => {
        await open(page, '/?view=summary&year=2025');

        await expect(figure(page, 'heatmap-year')).toHaveText('2025');
        await expect(heatmapCell(page, '2025-03-01')).toHaveClass(/year-heatmap__cell--marked/);
        await expect(block(page, 'heatmap').locator('.year-heatmap__cell--marked')).toHaveCount(2);
        await expect(block(page, 'trend')).toContainText('この期間の、月別のデータはありません');
        await expect(block(page, 'weekday')).toContainText('この期間の、曜日別のデータはありません');
    });

    test('曜日ごとの冊数が、月曜始まりで出る', async ({ page }) => {
        await open(page, '/?view=summary');

        const counts = await block(page, 'weekday').locator('.weekday__col').evaluateAll(
            columns => columns.map(column => `${column.dataset.weekday}${column.dataset.count}`));
        expect(counts).toEqual(['月0', '火0', '水2', '木0', '金0', '土1', '日3']);
        await expect(figure(page, 'weekday-scope')).toHaveText('対象: 2026年');
    });
});

test.describe('内訳とランキング（R-集計-6、R-集計-7、R-読書集計-5）', () => {
    test.beforeEach(async ({ page, appServer }) => {
        writeReadingLog(appServer.readingLogDirectory);
        await open(page, '/?view=summary');
    });

    test('本棚ごとの内訳が出て、どの本棚にも入っていない本の数が、別に出る', async ({ page }) => {
        const rows = block(page, 'breakdown').locator('.summary-bars__row');

        await expect(rows).toHaveCount(2);
        await expect(rows.nth(0)).toContainText('漫画');
        await expect(rows.nth(0)).toHaveAttribute('data-count', '4');
        await expect(rows.nth(1)).toContainText('どの本棚にも入っていない本');
        await expect(rows.nth(1)).toHaveAttribute('data-count', '3');
    });

    test('ランキングは、延べの冊数の多い順。シリーズは、巻をまとめる。同数は、名前の順', async ({ page }) => {
        const rows = block(page, 'ranking').locator('.summary-bars__row');

        await expect(rows.locator('.summary-bars__label')).toHaveText(['冒険譚', '単発の本', '星の物語', '星座の本']);
        await expect(rows.nth(0)).toHaveAttribute('data-count', '4');
        await expect(block(page, 'ranking')).toContainText('集計期間: 2026.12.26 〜 2026.12.30');
    });
});

test.describe('手での直しを重ねた履歴を集計する（R-読書集計-7）', () => {
    test('手で決めた日付、手で付けた読了、手で外した読了、取り消しが、数に反映される', async ({ page, appServer }) => {
        writeReadingLog(appServer.readingLogDirectory);
        await open(page, '/?view=summary');
        const correction = changes => ({ day: null, finished: null, dismissed: false, updatedAt: '2026-12-31T00:00:00.000Z', ...changes });
        await writeStoredUserData(page, { readingCorrections: {
            // 日付が決まっていない履歴を、12/28 に決める
            [`${UNDECIDED}:33333333:44444444`]: correction({ day: '2026-12-28' }),
            // 開いただけの履歴に、読了を付ける
            [`${OPENED}:44444444:55555555`]: correction({ finished: true }),
            // 位置が終わりに達した読了を、外す
            [`${NOVEL}:44444444:55555555`]: correction({ finished: false }),
            // 12/27 の単発の本の履歴を、取り消す
            [`${SINGLE}:22222222:33333333`]: correction({ dismissed: true })
        } });

        await open(page, '/?view=summary');

        // 取り消しで 1 冊減り、読了を付けた「開いた」履歴が 1 冊増える
        await expect(figure(page, 'total')).toHaveText('7');
        await expect(heatmapCell(page, '2026-12-28')).toHaveAttribute('data-count', '1');
        await expect(heatmapCell(page, '2026-12-27')).toHaveAttribute('data-count', '2');
        await expect(heatmapCell(page, '2026-12-30')).toHaveAttribute('data-count', '3');
        // 冒険譚 1（推定）と、月の物語（手で付けた）。星座の本 1 は、手で外した
        await expect(figure(page, 'finished-books')).toHaveText('2');
        await expect(review(page, 'pending')).toHaveCount(0);
        await expect(summary(page).locator('[data-summary-note="opened-only"]')).toHaveCount(0);
        await expect(block(page, 'ranking')).not.toContainText('単発の本');
        await expect(block(page, 'ranking')).toContainText('月の物語');
    });
});

test.describe('カレンダーへの入口（R-読書集計-8、R-読書集計-9）', () => {
    test.beforeEach(async ({ appServer }) => {
        writeReadingLog(appServer.readingLogDirectory);
    });

    test('確かめるものがない期間では、入口の欄を出さない', async ({ page, appServer }) => {
        writeEarlierReadDays(appServer.readingLogDirectory);

        await open(page, '/?view=summary&year=2025');

        await expect(figure(page, 'read-days')).toHaveText('2');
        await expect(page.locator('#summary-review')).toBeHidden();
    });

    test('日付が決まっていない履歴の件数が出て、その月のカレンダーへ移れる', async ({ page }) => {
        await open(page, '/?view=summary');
        await expect(review(page, 'pending').locator('[data-summary="pending-count"]')).toHaveText('1');

        await review(page, 'pending').getByRole('button', { name: '2026年12月（1 件）' }).click();

        await expect(page.locator('#calendar-view')).toBeVisible();
        await expect(page.locator('#calendar-month')).toHaveText('2026年12月');
        await expect(page.locator('#calendar-review button', { hasText: '日付が決まっていない履歴' })).toBeVisible();

        await page.goBack();

        await expect(page.locator('#summary-view')).toBeVisible();
    });

    test('カレンダーで本棚を絞り込んでいても、入口から開くと、絞り込みを外して、数えた履歴を出す', async ({ page }) => {
        await open(page, '/?view=calendar&month=2026-12');
        await page.locator('#calendar-bookshelf').selectOption({ label: '📚 漫画' });
        await expect(page.locator('#calendar-review button', { hasText: '日付が決まっていない履歴' })).toHaveCount(0);
        await page.locator('#view-tabs [data-view="summary"]').click();

        await review(page, 'pending').getByRole('button', { name: '2026年12月（1 件）' }).click();

        await expect(page.locator('#calendar-bookshelf')).toHaveValue('all');
        await expect(page.locator('#calendar-review button', { hasText: '日付が決まっていない履歴' })).toBeVisible();
    });

    test('推定の読了の件数が出て、その月のカレンダーへ移れる', async ({ page }) => {
        // 今月でない月を開いておき、入口が、月を切り替えることを確かめる
        await open(page, '/?view=calendar&month=2026-10');
        await page.getByRole('tab', { name: 'サマリー' }).click();
        await expect(review(page, 'estimated').locator('[data-summary="estimated-count"]')).toHaveText('1');

        await review(page, 'estimated').getByRole('button', { name: '2026年12月（1 件）' }).click();

        await expect(page.locator('#calendar-month')).toHaveText('2026年12月');
        await expect(page.locator('.cal__cell[data-date="2026-12-27"] .cal__mark--finished')).toBeVisible();
    });

    test('当てはまらなくなった直しの件数が出て、カレンダーへ移れる。直す操作は、サマリーにはない', async ({ page }) => {
        await open(page, '/?view=summary');
        await writeStoredUserData(page, { readingCorrections: {
            [`${VOLUME_2}:aaaaaaaa:bbbbbbbb`]: { day: null, finished: true, dismissed: false, updatedAt: '2026-12-06T00:00:00.000Z' }
        } });
        await open(page, '/?view=summary');
        await expect(review(page, 'unmatched').locator('[data-summary="unmatched-count"]')).toHaveText('1');
        await expect(summary(page).locator('select:not(#summary-year), input')).toHaveCount(0);

        await review(page, 'unmatched').getByRole('button', { name: 'カレンダーで確かめる' }).click();

        await expect(page.locator('#calendar-view')).toBeVisible();
        await expect(page.locator('#calendar-review button', { hasText: '当てはまらなくなった直し' })).toBeVisible();
    });
});

test.describe('控えがないとき、読めないとき（R-集計-8）', () => {
    test('1 度も取得していなければ、まだ取得していないことを知らせ、年の移動は押せない', async ({ page }) => {
        await open(page, '/?view=summary');

        await expect(page.locator('#summary-status')).toContainText('読書の記録を、まだ取得していません');
        await expect(page.locator('#summary-content')).toBeHidden();
        await expect(page.locator('#summary-empty')).toBeHidden();
        await expect(page.getByRole('button', { name: '前の年' })).toBeDisabled();
        await expect(page.getByRole('button', { name: '次の年' })).toBeDisabled();
        await expect(page.locator('#summary-year')).toBeDisabled();
    });

    test('読めない控えがあれば、数を出さずに、読めないファイルの名前を知らせる', async ({ page, appServer }) => {
        writeReadingLog(appServer.readingLogDirectory);
        fs.writeFileSync(path.join(appServer.readingLogDirectory, '20261229T153000Z-bbbbbbbb.snapshot.json'), '{');

        await open(page, '/?view=summary');

        await expect(page.locator('#summary-status')).toContainText('読書の履歴を組み立てられません');
        await expect(page.locator('#summary-status')).toContainText('20261229T153000Z-bbbbbbbb.snapshot.json');
        await expect(page.locator('#summary-content')).toBeHidden();
        await expect(page.locator('#summary-empty')).toBeHidden();
    });

    test('蔵書のタブにいる間に控えが増えたら、サマリーに戻ったときに、読み直して出す', async ({ page, appServer }) => {
        await open(page, '/?view=summary');
        await expect(page.locator('#summary-status')).toContainText('読書の記録を、まだ取得していません');
        await page.locator('#view-tabs [data-view="library"]').click();
        writeReadingLog(appServer.readingLogDirectory);

        await page.locator('#view-tabs [data-view="summary"]').click();

        await expect(figure(page, 'total')).toHaveText('7');
        await expect(page.locator('#summary-status')).toBeHidden();
    });
});
