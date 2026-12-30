/**
 * サマリーのグラフの HTML（推移の棒グラフ、年間ヒートマップ、曜日別）。CSS だけで描く。
 * 何の件数を出すグラフかは、呼び出し元が、見出しと単位で渡す。ほかのアプリでも、そのまま使えるようにするためである。
 */
import { WEEKDAY_LABELS, buildCalendarGrid, intensityLevel } from '../domain/calendar-grid.js';
import {
    TREND_RECENT_WINDOW, barLengthPercent, dailyCountMap, dateYearMonth, heatmapMonths, maxCount, monthDayLabel, monthFullLabel,
    monthShortLabel, monthYear, takeRecentBuckets, trendAxis, weekdayTotals, weeklyBuckets, yearlyBuckets
} from '../domain/summary-chart.js';
import { html } from './html.js';

/** 推移の棒グラフの、まとめ方 */
const GRANULARITY = Object.freeze({ yearly: 'yearly', monthly: 'monthly', weekly: 'weekly' });
const GRANULARITY_LABELS = Object.freeze({ yearly: '年別', monthly: '月別', weekly: '週別' });

/**
 * 棒グラフの 1 本。
 * @typedef {Object} TrendColumn
 * @property {string} key - 棒を見分ける値（年、月、週の初めの日付）
 * @property {number} count
 * @property {string} srLabel - 読み上げに使う文。例: 2026年3月 10冊
 * @property {string} boundaryLabel - 年や月が変わる棒の上に添える文。添えない棒は、空の文字
 * @property {string} label - 棒の下に出す文
 */

/**
 * 推移のまとまりに出すもの。
 * @typedef {Object} TrendSectionContent
 * @property {string} title - 見出し
 * @property {string} unit - 件数の単位。例: 冊
 * @property {import('../domain/summary-stats.js').SummaryTrend} trend
 * @property {number|null} year - 選んでいる年。全期間なら null
 * @property {string|null} granularity - 利用者が選んだまとめ方。選んでいなければ null
 */

/**
 * ヒートマップのまとまりに出すもの。
 * @typedef {Object} YearHeatmapContent
 * @property {number|null} year - 出す年。出せる年がなければ null
 * @property {readonly {date: string, count: number}[]} daily - その年の、日ごとの件数
 * @property {string} unit - 件数の単位
 * @property {ReadonlySet<string>} markedDays - 件数はないが、印を付ける日付
 * @property {string} markLabel - 印の説明
 */

/**
 * @param {number|null} year - 選んでいる年。全期間なら null
 * @returns {string[]} 選べるまとめ方。年を選んでいるときは、年別を外す（棒が 1 本にしかならない）
 */
function availableGranularities(year) {
    return year === null ? Object.values(GRANULARITY) : [GRANULARITY.monthly, GRANULARITY.weekly];
}

/**
 * 出すまとめ方を決める。
 * @param {string|null} chosen - 利用者が選んだまとめ方。選んでいなければ null
 * @param {number|null} year - 選んでいる年。全期間なら null
 * @returns {string} chosen が選べるなら chosen。選んでいないか、選べないときは、全期間なら年別、年を選んでいれば月別
 */
function resolveGranularity(chosen, year) {
    if (availableGranularities(year).includes(chosen)) {
        return chosen;
    }
    return year === null ? GRANULARITY.yearly : GRANULARITY.monthly;
}

/**
 * @param {string} granularity
 * @param {number|null} year
 * @returns {string} グラフが、どの範囲を出しているか。まとめ方で、範囲が変わる
 */
function trendScopeLabel(granularity, year) {
    if (granularity === GRANULARITY.yearly) {
        return '全期間';
    }
    if (granularity === GRANULARITY.weekly) {
        // 週別は、ヒートマップと同じ 1 年の、日ごとの件数から作る。件数が 0 の週は、棒を出さないので、暦の上の 24 週とは限らない
        const range = `記録のある週の、直近 ${TREND_RECENT_WINDOW} 週`;
        return year === null ? `いちばん新しい年の、${range}` : `${year}年の、${range}`;
    }
    return year === null ? `記録のある月の、直近 ${TREND_RECENT_WINDOW} か月` : `${year}年`;
}

/**
 * @param {string} message
 * @returns {import('./html.js').SafeHtml} まとまりに出すものがないときの文
 */
function renderBlockEmpty(message) {
    return html`<p class="summary-block__empty">${message}</p>`;
}

/**
 * 棒グラフを組み立てる。棒は、縦軸の上限に対する割合の高さにして、目盛りの線が、切りのよい高さに乗るようにする。
 * @param {string} name - グラフの名前（yearly・monthly・weekly）
 * @param {readonly TrendColumn[]} columns - 1 本以上
 * @returns {import('./html.js').SafeHtml}
 */
function renderTrendBars(name, columns) {
    const max = maxCount(columns);
    const axis = trendAxis(max);
    const position = value => `${barLengthPercent(value, axis.axisMax)}%`;
    return html`<div class="trend-chart" data-trend="${name}">
        <div class="trend-chart__yaxis" aria-hidden="true">
            ${[0, ...axis.ticks].map(tick => html`<span class="trend-chart__tick" style="bottom: ${position(tick)}">${tick}</span>`)}
        </div>
        <div class="trend-chart__plot">
            <div class="trend-chart__gridlines" aria-hidden="true">
                ${axis.ticks.map(tick => html`<span class="trend-chart__gridline" style="bottom: ${position(tick)}"></span>`)}
            </div>
            <ol class="trend-chart__cols">
                ${columns.map(column => html`<li class="trend-chart__col${column.count === max ? ' trend-chart__col--max' : ''}"
                    data-key="${column.key}" data-count="${column.count}">
                    <span class="visually-hidden">${column.srLabel}</span>
                    <span class="trend-chart__count" aria-hidden="true">${column.count}</span>
                    <span class="trend-chart__bar-area" aria-hidden="true">
                        <span class="trend-chart__bar" style="height: ${position(column.count)}"></span>
                    </span>
                    <span class="trend-chart__label" aria-hidden="true">
                        <span class="trend-chart__boundary">${column.boundaryLabel}</span>${column.label}
                    </span>
                </li>`)}
            </ol>
        </div>
    </div>`;
}

/**
 * @param {readonly {month: string, count: number}[]} monthly
 * @param {string} unit
 * @returns {import('./html.js').SafeHtml} 年別の棒グラフ。件数が 0 の年も、棒の場所を空けて出す
 */
function renderYearlyTrend(monthly, unit) {
    const years = yearlyBuckets(monthly);
    if (years.length === 0) {
        return renderBlockEmpty('この期間の、年別のデータはありません');
    }
    return renderTrendBars(GRANULARITY.yearly, years.map(({ year, count }) => ({
        key: String(year), count, srLabel: `${year}年 ${count}${unit}`, boundaryLabel: '', label: String(year)
    })));
}

/**
 * @param {readonly {month: string, count: number}[]} monthly
 * @param {string} unit
 * @returns {import('./html.js').SafeHtml} 月別の棒グラフ。直近の TREND_RECENT_WINDOW か月。年が変わる月に、年を添える
 */
function renderMonthlyTrend(monthly, unit) {
    const recent = takeRecentBuckets(monthly);
    if (recent.length === 0) {
        return renderBlockEmpty('この期間の、月別のデータはありません');
    }
    return renderTrendBars(GRANULARITY.monthly, recent.map(({ month, count }, index) => {
        const isYearBoundary = index === 0 || monthYear(recent[index - 1].month) !== monthYear(month);
        return {
            key: month,
            count,
            srLabel: `${monthFullLabel(month)} ${count}${unit}`,
            boundaryLabel: isYearBoundary ? String(monthYear(month)) : '',
            label: monthShortLabel(month)
        };
    }));
}

/**
 * @param {readonly {date: string, count: number}[]} daily
 * @param {string} unit
 * @returns {import('./html.js').SafeHtml} 週別の棒グラフ。直近の TREND_RECENT_WINDOW 週。月が変わる週に、月を添える
 */
function renderWeeklyTrend(daily, unit) {
    const weeks = takeRecentBuckets(weeklyBuckets(daily));
    if (weeks.length === 0) {
        return renderBlockEmpty('この期間の、週別のデータはありません');
    }
    return renderTrendBars(GRANULARITY.weekly, weeks.map(({ weekStart, count }, index) => {
        const month = dateYearMonth(weekStart);
        const isMonthBoundary = index === 0 || dateYearMonth(weeks[index - 1].weekStart) !== month;
        return {
            key: weekStart,
            count,
            srLabel: `${monthDayLabel(weekStart)}の週 ${count}${unit}`,
            boundaryLabel: isMonthBoundary ? monthShortLabel(month) : '',
            label: monthDayLabel(weekStart)
        };
    }));
}

/**
 * 推移のまとまり（見出し、まとめ方の切り替え、出している範囲、棒グラフ）を組み立てる。
 * 切り替えのボタンは、data-action="set-granularity" と、data-granularity にまとめ方を持つ。
 * @param {TrendSectionContent} content
 * @returns {import('./html.js').SafeHtml}
 */
function renderTrendSection({ title, unit, trend, year, granularity }) {
    const active = resolveGranularity(granularity, year);
    const charts = {
        [GRANULARITY.yearly]: () => renderYearlyTrend(trend.monthly, unit),
        [GRANULARITY.monthly]: () => renderMonthlyTrend(trend.monthly, unit),
        [GRANULARITY.weekly]: () => renderWeeklyTrend(trend.daily, unit)
    };
    return html`<section class="summary-block" data-block="trend" aria-label="${title}">
        <div class="summary-block__head">
            <h2 class="summary-block__heading">${title}</h2>
            <div class="summary-toggle" role="group" aria-label="まとめ方">
                ${availableGranularities(year).map(option => html`<button type="button" class="summary-toggle__seg"
                    data-action="set-granularity" data-granularity="${option}" aria-pressed="${String(option === active)}">
                    ${GRANULARITY_LABELS[option]}</button>`)}
            </div>
        </div>
        <p class="summary-block__note" data-summary="trend-scope">対象: ${trendScopeLabel(active, year)}</p>
        ${charts[active]()}
    </section>`;
}

/**
 * @param {import('../domain/calendar-grid.js').CalendarCell} cell
 * @param {{counts: Map<string, number>, max: number, unit: string, markedDays: ReadonlySet<string>, markLabel: string}} content
 * @returns {import('./html.js').SafeHtml} ヒートマップの 1 マス。件数も印もない日は、読み上げない（1 年の 365 マスを、すべて読ませない）
 */
function renderHeatmapCell(cell, { counts, max, unit, markedDays, markLabel }) {
    if (!cell.inMonth) {
        return html`<span class="year-heatmap__cell year-heatmap__cell--out" aria-hidden="true"></span>`;
    }
    const count = counts.get(cell.date) ?? 0;
    if (count > 0) {
        const label = `${cell.date} ${count}${unit}`;
        return html`<span class="year-heatmap__cell" data-date="${cell.date}" data-count="${count}"
            data-level="${intensityLevel(count, max)}" title="${label}" aria-label="${label}">${count}</span>`;
    }
    if (markedDays.has(cell.date)) {
        const label = `${cell.date} ${markLabel}`;
        return html`<span class="year-heatmap__cell year-heatmap__cell--marked" data-date="${cell.date}" data-count="0"
            data-level="0" title="${label}" aria-label="${label}">・</span>`;
    }
    return html`<span class="year-heatmap__cell" data-date="${cell.date}" data-count="0" data-level="0"
        title="${cell.date} 0${unit}" aria-hidden="true"></span>`;
}

/**
 * 年間ヒートマップのまとまりを組み立てる。1 年を、月ごとの、月曜始まりの格子で並べ、濃さは、その年の最大に対する割合で決める。
 * @param {YearHeatmapContent} content
 * @returns {import('./html.js').SafeHtml}
 */
function renderYearHeatmap({ year, daily, unit, markedDays, markLabel }) {
    if (year === null) {
        return html`<section class="summary-block" data-block="heatmap" aria-label="年間ヒートマップ">
            <h2 class="summary-block__heading">年間ヒートマップ</h2>
            ${renderBlockEmpty('表示できる年がありません')}
        </section>`;
    }
    const cellContent = { counts: dailyCountMap(daily), max: maxCount(daily), unit, markedDays, markLabel };
    return html`<section class="summary-block" data-block="heatmap" aria-label="${year}年の年間ヒートマップ">
        <h2 class="summary-block__heading">年間ヒートマップ <span class="summary-block__year" data-summary="heatmap-year">${year}</span></h2>
        <div class="year-heatmap">
            ${heatmapMonths(year).map(yearMonth => html`<div class="year-heatmap__month">
                <span class="year-heatmap__month-label">${yearMonth.month}月</span>
                <div class="year-heatmap__grid">
                    ${buildCalendarGrid(yearMonth).flat().map(cell => renderHeatmapCell(cell, cellContent))}
                </div>
            </div>`)}
        </div>
    </section>`;
}

/**
 * 曜日別のまとまりを組み立てる。月曜から日曜の順。棒の高さは、いちばん多い曜日に対する割合。
 * @param {readonly {date: string, count: number}[]} daily - ヒートマップと同じ年の、日ごとの件数
 * @param {string} unit
 * @param {number|null} year - daily の年。まとまりに、どの年の分かを書く。年が決まっていなければ null
 * @returns {import('./html.js').SafeHtml}
 */
function renderWeekdayTendency(daily, unit, year) {
    const totals = weekdayTotals(daily);
    const max = Math.max(...totals);
    return html`<section class="summary-block" data-block="weekday" aria-label="曜日別の傾向">
        <h2 class="summary-block__heading">曜日別の傾向</h2>
        ${year === null ? null : html`<p class="summary-block__note" data-summary="weekday-scope">対象: ${year}年</p>`}
        ${max === 0 ? renderBlockEmpty('この期間の、曜日別のデータはありません') : html`<ol class="weekday">
            ${WEEKDAY_LABELS.map((label, index) => html`<li class="weekday__col" data-weekday="${label}" data-count="${totals[index]}">
                <span class="visually-hidden">${label}曜 ${totals[index]}${unit}</span>
                <span class="weekday__count" aria-hidden="true">${totals[index]}</span>
                <span class="weekday__bar-area" aria-hidden="true">
                    <span class="weekday__bar" style="height: ${barLengthPercent(totals[index], max)}%"></span>
                </span>
                <span class="weekday__label" aria-hidden="true">${label}</span>
            </li>`)}
        </ol>`}
    </section>`;
}

export { GRANULARITY, resolveGranularity, renderBlockEmpty, renderTrendSection, renderYearHeatmap, renderWeekdayTendency };
