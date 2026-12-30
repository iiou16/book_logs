/**
 * サマリーの、数字と並びの HTML（概況のカード、内訳、ランキング）。
 * 何の件数かは、呼び出し元が、見出しと単位で渡す。ほかのアプリでも、そのまま使えるようにするためである。
 */
import { barLengthPercent, maxCount } from '../domain/summary-chart.js';
import { html } from './html.js';
import { renderBlockEmpty } from './summary-chart-html.js';

/**
 * 概況のカード 1 枚。
 * @typedef {Object} OverviewMetric
 * @property {string} key - カードを見分ける名前。data-summary に持たせる
 * @property {string} label
 * @property {number} value
 * @property {string} unit
 * @property {string|null} note - 数の下に添える文。なければ null
 */

/**
 * 概況のまとまりに出すもの。
 * @typedef {Object} OverviewContent
 * @property {OverviewMetric} feature - いちばん大きく出す数（延べの件数）
 * @property {readonly OverviewMetric[]} metrics - 並べる、ほかの数
 * @property {string|null} period - 集計した期間。記録がなければ null
 */

/**
 * 概況のまとまりを組み立てる。
 * @param {OverviewContent} content
 * @returns {import('./html.js').SafeHtml}
 */
function renderOverview({ feature, metrics, period }) {
    return html`<section class="summary-overview" data-block="overview" aria-label="概況">
        <div class="summary-feature">
            <p class="summary-feature__label">${feature.label}</p>
            <p class="summary-feature__metric">
                <span class="summary-feature__value" data-summary="${feature.key}">${feature.value}</span>
                <span class="summary-feature__unit">${feature.unit}</span>
            </p>
            ${feature.note === null ? null : html`<p class="summary-feature__note">${feature.note}</p>`}
        </div>
        <div class="summary-overview__side">
            ${metrics.map(metric => html`<div class="summary-metric">
                <span class="summary-metric__label">${metric.label}</span>
                <span class="summary-metric__value">
                    <span data-summary="${metric.key}">${metric.value}</span><span class="summary-metric__unit">${metric.unit}</span>
                </span>
                ${metric.note === null ? null : html`<span class="summary-metric__note">${metric.note}</span>`}
            </div>`)}
            <div class="summary-metric summary-metric--period">
                <span class="summary-metric__label">集計期間</span>
                <span class="summary-metric__period" data-summary="period">${period ?? '—'}</span>
            </div>
        </div>
    </section>`;
}

/**
 * 内訳のまとまりを組み立てる。棒の長さは、いちばん多い行に対する割合。
 * @param {{title: string, note: string, unit: string, rows: readonly {key: string, label: string, count: number}[]}} content -
 *     rows は、出す順に並べた行（分類ごとの件数と、どの分類にも入らないものの件数）
 * @returns {import('./html.js').SafeHtml}
 */
function renderBreakdown({ title, note, unit, rows }) {
    const max = maxCount(rows);
    return html`<section class="summary-block" data-block="breakdown" aria-label="${title}">
        <h2 class="summary-block__heading">${title}</h2>
        <p class="summary-block__note">${note}</p>
        ${rows.length === 0 ? renderBlockEmpty('この期間の、内訳のデータはありません') : html`<ol class="summary-bars">
            ${rows.map(row => html`<li class="summary-bars__row" data-category="${row.key}" data-count="${row.count}">
                <span class="summary-bars__label">${row.label}</span>
                <span class="summary-bars__bar-area" aria-hidden="true">
                    <span class="summary-bars__bar" style="width: ${barLengthPercent(row.count, max)}%"></span>
                </span>
                <span class="summary-bars__count">${row.count}${unit}</span>
            </li>`)}
        </ol>`}
    </section>`;
}

/**
 * ランキングのまとまりを組み立てる。棒の長さは、1 位に対する割合。
 * @param {{name: string, title: string, notes: readonly string[], unit: string,
 *     items: readonly import('../domain/summary-stats.js').SummaryRankingItem[]}} content - name は、まとまりを見分ける名前で、data-block に持たせる
 *     （1 つの画面に、ランキングを 2 つ以上並べられるようにする）。notes は、見出しの下に添える文
 * @returns {import('./html.js').SafeHtml}
 */
function renderRanking({ name, title, notes, unit, items }) {
    const max = maxCount(items);
    return html`<section class="summary-block" data-block="${name}" aria-label="${title}">
        <h2 class="summary-block__heading">${title}</h2>
        ${notes.map(note => html`<p class="summary-block__note">${note}</p>`)}
        ${items.length === 0 ? renderBlockEmpty('この期間の、ランキングのデータはありません') : html`<ol class="summary-bars summary-bars--ranking">
            ${items.map(item => html`<li class="summary-bars__row" data-rank="${item.rank}" data-item-id="${item.itemId}" data-count="${item.count}">
                <span class="summary-bars__rank">${item.rank}</span>
                <span class="summary-bars__label">${item.title}</span>
                <span class="summary-bars__bar-area" aria-hidden="true">
                    <span class="summary-bars__bar" style="width: ${barLengthPercent(item.count, max)}%"></span>
                </span>
                <span class="summary-bars__count">${item.count}${unit}</span>
            </li>`)}
        </ol>`}
    </section>`;
}

export { renderOverview, renderBreakdown, renderRanking };
