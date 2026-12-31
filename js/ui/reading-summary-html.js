/**
 * 読書のサマリーの、本のアプリに固有の HTML（概況に出す数、数え方の断り書き、確かめるものへの入口）と、まとまりの並べ方。
 */
import { formatMonthLabel, monthOfDate } from '../domain/calendar-grid.js';
import { formatPeriodDate, formatTrackingPeriod } from '../domain/summary-period.js';
import { formatBookshelfLabel } from './bookshelf-label.js';
import { html } from './html.js';
import { renderTrendSection, renderWeekdayTendency, renderYearHeatmap } from './summary-chart-html.js';
import { renderBreakdown, renderOverview, renderRanking } from './summary-list-html.js';

const UNIT = '冊';
const UNSHELVED_KEY = 'unshelved';
const UNKNOWN_READ_DAY_LABEL = '読んだ日（どの本かは分からない）';

/**
 * @param {readonly {month: string, count: number}[]} months
 * @returns {number} 件数の合計
 */
function sumCounts(months) {
    return months.reduce((sum, { count }) => sum + count, 0);
}

/**
 * @param {import('../usecases/reading-summary.js').ReadingSummary} reading
 * @returns {import('./summary-list-html.js').OverviewContent}
 */
function describeOverview({ summary, figures }) {
    const { overview } = summary;
    const estimatedCount = sumCounts(figures.estimatedMonths);
    return {
        feature: {
            key: 'total', label: '延べの冊数', value: overview.totalCount, unit: UNIT,
            note: '1 冊を、ある日に読んだ数です。同じ本を 3 日かけて読むと、3 冊に数えます'
        },
        metrics: [
            { key: 'unique-books', label: '読んだ本', value: overview.uniqueItems, unit: UNIT, note: null },
            { key: 'unique-series', label: 'シリーズ', value: overview.uniqueSeries, unit: 'シリーズ', note: null },
            { key: 'read-days', label: '読んだ日数', value: figures.readDayCount, unit: '日', note: null },
            {
                key: 'finished-books', label: '読み終えた本', value: figures.finishedBookCount, unit: UNIT,
                note: estimatedCount === 0 ? null : `推定の読了 ${estimatedCount} 件を含みます`
            },
            { key: 'in-progress-books', label: '読書中の本', value: figures.inProgressBookCount, unit: UNIT, note: 'いまの冊数です' }
        ],
        period: formatTrackingPeriod(overview.trackingPeriodStart, overview.trackingPeriodEnd)
    };
}

/**
 * 数え方の断り書きを組み立てる。
 * @param {import('../usecases/reading-summary.js').ReadingSummary} reading
 * @returns {import('./html.js').SafeHtml}
 */
function renderCountingNotes({ figures, trackingStartDay, sessionStartDay }) {
    const notes = [];
    const insightNote = '読んだ日数と、ヒートマップの「・」の印は、読書インサイトの読んだ日から出すので、それより前の分も入ります。'
        + '「・」の日は、読んだことは分かりますが、どの本かは分かりません';
    // 取り込んだ記録が、位置の取得を始めた日より後の分だけなら、本ごとの数は、位置の取得を始めた日からの分である
    if (sessionStartDay !== null && (trackingStartDay === null || sessionStartDay < trackingStartDay)) {
        notes.push(html`<li data-summary-note="session-start">本ごとの数（冊数、推移、内訳、ランキング）は、取り込んだ読書の記録のいちばん古い
            <strong>${formatPeriodDate(sessionStartDay)}</strong> からの分です。${insightNote}</li>`);
        notes.push(html`<li data-summary-note="tracking-start">読み終えた本と、読書中の本は、${trackingStartDay === null
            ? '読んだ位置の取得を始めてからの分です'
            : html`読んだ位置の取得を始めた <strong>${formatPeriodDate(trackingStartDay)}</strong> からの分です`}。
            取り込んだ読書の記録には、位置がないので、読み終えたかが分かりません（手で付けた読了は、数えます）</li>`);
    } else if (trackingStartDay !== null) {
        notes.push(html`<li data-summary-note="tracking-start">本ごとの数（冊数、読了、推移、内訳、ランキング）は、読んだ位置の取得を始めた
            <strong>${formatPeriodDate(trackingStartDay)}</strong> からの分です。${insightNote}</li>`);
    }
    if (figures.openedOnlyCount > 0) {
        notes.push(html`<li data-summary-note="opened-only">「開いた」だけで、読み進めたかが分からない履歴
            <strong data-summary="opened-only">${figures.openedOnlyCount}</strong> 件は、数に入れていません</li>`);
    }
    if (figures.estimatedMonths.length > 0) {
        notes.push(html`<li data-summary-note="estimated">漫画の読了は、位置が止まったことからの推定です。途中でやめた本も、読み終えた本に入ることがあります</li>`);
    }
    if (figures.pendingMonths.length > 0) {
        notes.push(html`<li data-summary-note="pending">日付が決まっていない履歴は、候補のいちばん後の日の月と年に入れ、ヒートマップと曜日別には入れていません</li>`);
    }
    return html`<ul class="summary-notes">${notes}</ul>`;
}

/**
 * @param {string} label
 * @param {readonly {month: string, count: number}[]} months - 件数のある月
 * @param {string} kind - 入口の種類。data-review に持たせる
 * @returns {import('./html.js').SafeHtml|null} 件数と、月ごとの、カレンダーを開くボタン。件数がなければ null
 */
function renderReviewMonthsOrNull(label, months, kind) {
    if (months.length === 0) {
        return null;
    }
    return html`<div class="summary-review__item" data-review="${kind}">
        <span>${label} <strong data-summary="${kind}-count">${sumCounts(months)}</strong> 件</span>
        ${months.map(({ month, count }) => html`<button type="button" class="btn btn-small" data-action="open-calendar" data-month="${month}">
            ${formatMonthLabel(monthOfDate(`${month}-01`))}（${count} 件）</button>`)}
    </div>`;
}

/**
 * 確かめるもの（日付が決まっていない履歴、推定の読了、当てはまらなくなった直し）の件数と、カレンダーへの入口を組み立てる。
 * 直す操作そのものは、カレンダーにある。ボタンは、data-action="open-calendar" と、data-month に開く月（YYYY-MM。月を決めないものは空）を持つ。
 * @param {import('../domain/reading-summary.js').ReadingFigures} figures
 * @returns {import('./html.js').SafeHtml}
 */
function renderReview(figures) {
    // 出すものがないときに、要素を空にする（空白だけでも残すと、CSS の :empty で隠せない）
    const items = [
        renderReviewMonthsOrNull('❓ 日付が決まっていない履歴', figures.pendingMonths, 'pending'),
        renderReviewMonthsOrNull('≈ 推定の読了', figures.estimatedMonths, 'estimated'),
        figures.unmatchedCount === 0 ? null : html`<div class="summary-review__item" data-review="unmatched">
            <span>⚠️ 当てはまらなくなった直し <strong data-summary="unmatched-count">${figures.unmatchedCount}</strong> 件</span>
            <button type="button" class="btn btn-small" data-action="open-calendar" data-month="">カレンダーで確かめる</button>
        </div>`
    ].filter(item => item !== null);
    return html`${items}`;
}

/**
 * @param {import('../domain/summary-stats.js').Summary['categoryBreakdown']} breakdown
 * @param {readonly import('../domain/user-data.js').Bookshelf[]} bookshelves
 * @returns {{key: string, label: string, count: number}[]} 本棚ごとの行と、どの本棚にも入っていない本の行（件数があるときだけ、末尾に足す）
 */
function describeBreakdownRows(breakdown, bookshelves) {
    const rows = breakdown.items.map(({ categoryId, count }) => ({
        key: categoryId, label: formatBookshelfLabel(bookshelves.find(bookshelf => bookshelf.id === categoryId)), count
    }));
    if (breakdown.uncategorizedCount > 0) {
        rows.push({ key: UNSHELVED_KEY, label: 'どの本棚にも入っていない本', count: breakdown.uncategorizedCount });
    }
    return rows;
}

/**
 * サマリーの、まとまりの全体（概況、断り書き、推移、ヒートマップ、曜日、内訳、ランキング）を組み立てる。
 * @param {import('../usecases/reading-summary.js').ReadingSummary} reading
 * @param {{year: number|null, granularity: string|null, bookshelves: readonly import('../domain/user-data.js').Bookshelf[]}} view -
 *     選んでいる年（全期間なら null）、利用者が選んだ推移のまとめ方（選んでいなければ null）、本棚
 * @returns {import('./html.js').SafeHtml}
 */
function renderReadingSummary(reading, { year, granularity, bookshelves }) {
    const { summary, figures, heatmapYear } = reading;
    const period = formatTrackingPeriod(summary.overview.trackingPeriodStart, summary.overview.trackingPeriodEnd);
    return html`${renderOverview(describeOverview(reading))}
        ${renderCountingNotes(reading)}
        ${renderTrendSection({ title: '読んだ冊数の推移', unit: UNIT, trend: summary.trend, year, granularity })}
        ${renderYearHeatmap({
            year: heatmapYear, daily: summary.trend.daily, unit: UNIT,
            markedDays: new Set(figures.unknownReadDays), markLabel: UNKNOWN_READ_DAY_LABEL
        })}
        ${renderWeekdayTendency(summary.trend.daily, UNIT, heatmapYear)}
        ${renderBreakdown({
            title: '本棚ごとの内訳', unit: UNIT, rows: describeBreakdownRows(summary.categoryBreakdown, bookshelves),
            note: '※ 複数の本棚に入っている本は、それぞれの本棚で数えています（合計は、延べの冊数と一致しません）'
        })}
        ${renderRanking({
            name: 'ranking', title: 'よく読んだ本', unit: UNIT, items: summary.ranking.items,
            notes: [`集計期間: ${period ?? '—'}`, '※ 延べの冊数の多い順です。シリーズは、巻をまとめて数えています']
        })}`;
}

export { describeBreakdownRows, renderReadingSummary, renderReview };
