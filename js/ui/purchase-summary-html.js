/**
 * 購入のサマリーの、本のアプリに固有の HTML（概況に出す数、数え方の断り書き、積読）と、まとまりの並べ方。
 */
import { barLengthPercent } from '../domain/summary-chart.js';
import { MAX_YEAR, MIN_YEAR } from '../domain/summary-params.js';
import { formatTrackingPeriod } from '../domain/summary-period.js';
import { html } from './html.js';
import { describeBreakdownRows } from './reading-summary-html.js';
import { renderBlockEmpty, renderTrendSection, renderWeekdayTendency, renderYearHeatmap } from './summary-chart-html.js';
import { renderBreakdown, renderOverview, renderRanking } from './summary-list-html.js';

const UNIT = '冊';

/**
 * @param {import('../usecases/purchase-summary.js').PurchaseSummary} purchase
 * @returns {import('./summary-list-html.js').OverviewContent}
 */
function describeOverview({ summary, authorCount, undatedBookCount }) {
    const { overview } = summary;
    return {
        feature: { key: 'total', label: '買った冊数', value: overview.totalCount, unit: UNIT, note: null },
        metrics: [
            { key: 'unique-series', label: 'シリーズ', value: overview.uniqueSeries, unit: 'シリーズ', note: null },
            { key: 'unique-authors', label: '著者', value: authorCount, unit: '人', note: null },
            {
                key: 'undated-books', label: '購入日の分からない本', value: undatedBookCount, unit: UNIT,
                note: undatedBookCount === 0 ? null
                    : `購入日がないか、年が ${MIN_YEAR}〜${MAX_YEAR} 年の外の本です（本の詳細で直せます）。期間に関わらない冊数で、集計には入れていません`
            }
        ],
        period: formatTrackingPeriod(overview.trackingPeriodStart, overview.trackingPeriodEnd)
    };
}

/**
 * @param {import('../domain/purchase-summary.js').BacklogYear} backlogYear
 * @returns {import('./html.js').SafeHtml} 買った年 1 つの行。棒の長さは、その年に買った本のうち、読んだ本の割合
 */
function renderBacklogYear({ year, boughtCount, readCount }) {
    const readPercent = barLengthPercent(readCount, boughtCount);
    return html`<li class="summary-bars__row" data-year="${year}" data-bought="${boughtCount}" data-read="${readCount}">
        <span class="summary-bars__label">${year}年に買った本</span>
        <span class="summary-bars__bar-area" aria-hidden="true">
            <span class="summary-bars__bar" style="width: ${readPercent}%"></span>
        </span>
        <span class="summary-bars__count">${readCount} / ${boughtCount}${UNIT}（${Math.round(readPercent)}%）</span>
    </li>`;
}

/**
 * 積読のまとまりを組み立てる。
 * @param {import('../domain/purchase-summary.js').Backlog|null} backlog - 積読の数。読書の履歴を読めていなければ null
 * @param {{unavailableReason: string|null, caveat: string|null}} notice - unavailableReason は、読書の履歴を読めていない理由
 *     （backlog が null のときに出す）。caveat は、数えた数に添える断り（添えないなら null）
 * @returns {import('./html.js').SafeHtml}
 */
function renderBacklog(backlog, { unavailableReason, caveat }) {
    return html`<section class="summary-block" data-block="backlog" aria-label="積読">
        <h2 class="summary-block__heading">積読</h2>
        <p class="summary-block__note">読んだ本は、読書の記録があるか、Kindle の読書の状態が「読了」の本です（「開いた」だけで、読み進めたかが分からない記録は、数えません）。読書の記録は、読んだ位置の取得を始めた日からの分と、取り込んだ過去の読書の記録の分しかないので、
            そのどちらにもない本は、Kindle の読書の状態だけで決まります（Kindle の読書の状態は、実際と合わないことがあります）</p>
        ${backlog === null ? renderBlockEmpty(unavailableReason) : html`
            ${caveat === null ? '' : html`<p class="summary-block__note" data-summary-note="backlog-caveat">${caveat}</p>`}
            <p class="summary-backlog__figure">買ったまま読んでいない本
                <strong data-summary="unread-books">${backlog.unreadCount}</strong> ${UNIT}（買った ${backlog.boughtCount} ${UNIT}のうち）</p>
            <p class="summary-block__note">買った年ごとの、読んだ本の割合（読んだ本 / 買った本）</p>
            <ol class="summary-bars summary-bars--backlog">${backlog.years.map(renderBacklogYear)}</ol>`}
    </section>`;
}

/**
 * 購入のサマリーの、まとまりの全体（概況、断り書き、推移、ヒートマップ、曜日、内訳、ランキング、積読）を組み立てる。
 * @param {import('../usecases/purchase-summary.js').PurchaseSummary} purchase
 * @param {{year: number|null, granularity: string|null, bookshelves: readonly import('../domain/user-data.js').Bookshelf[],
 *     backlogNotice: {unavailableReason: string|null, caveat: string|null}}} view - 選んでいる年（全期間なら null）、
 *     利用者が選んだ推移のまとめ方（選んでいなければ null）、本棚、積読を数えられない理由（数えられていれば null）と、数えた数に添える断り（なければ null）
 * @returns {import('./html.js').SafeHtml}
 */
function renderPurchaseSummary(purchase, { year, granularity, bookshelves, backlogNotice }) {
    const { summary, heatmapYear } = purchase;
    const period = formatTrackingPeriod(summary.overview.trackingPeriodStart, summary.overview.trackingPeriodEnd);
    const rankingNote = `集計期間: ${period ?? '—'}`;
    return html`${renderOverview(describeOverview(purchase))}
        <ul class="summary-notes">
            <li data-summary-note="purchase-day">購入日は、このブラウザの時間帯での日付で数えています。手で足した本の購入日は、蔵書に足した日時です（本の詳細で変えられます）</li>
        </ul>
        ${renderTrendSection({ title: '買った冊数の推移', unit: UNIT, trend: summary.trend, year, granularity })}
        ${renderYearHeatmap({ year: heatmapYear, daily: summary.trend.daily, unit: UNIT, markedDays: new Set(), markLabel: '' })}
        ${renderWeekdayTendency(summary.trend.daily, UNIT, heatmapYear)}
        ${renderBreakdown({
            title: '本棚ごとの内訳', unit: UNIT, rows: describeBreakdownRows(summary.categoryBreakdown, bookshelves),
            note: '※ 複数の本棚に入っている本は、それぞれの本棚で数えています（合計は、買った冊数と一致しません）'
        })}
        ${renderRanking({
            name: 'ranking', title: 'よく買ったシリーズ・本', unit: UNIT, items: summary.ranking.items,
            notes: [rankingNote, '※ 買った冊数の多い順です。シリーズは、巻をまとめて数えています']
        })}
        ${renderRanking({
            name: 'author-ranking', title: 'よく買った著者', unit: UNIT, items: purchase.authorRanking,
            notes: [rankingNote, '※ 買った冊数の多い順です。共著の本は、著者のそれぞれで数えています']
        })}
        ${renderBacklog(purchase.backlog, backlogNotice)}`;
}

export { renderPurchaseSummary };
