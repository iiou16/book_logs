// サマリーのグラフの計算の部品（js/domain/summary-chart.js）、期間の読み方（summary-params.js）、期間の出し方（summary-period.js）のテスト
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
    TREND_RECENT_WINDOW, barLengthPercent, dailyCountMap, dateYearMonth, heatmapMonths, isoWeekStart, maxCount, monthDayLabel,
    monthFullLabel, monthShortLabel, monthYear, takeRecentBuckets, trendAxis, weekdayTotals, weeklyBuckets, yearlyBuckets
} from '../js/domain/summary-chart.js';
import { MAX_YEAR, MIN_YEAR, clampYear, parseYearParam } from '../js/domain/summary-params.js';
import { formatTrackingPeriod } from '../js/domain/summary-period.js';

describe('maxCount と barLengthPercent', () => {
    test('件数の最大を返す。空なら 0', () => {
        assert.equal(maxCount([{ count: 3 }, { count: 7 }, { count: 5 }]), 7);
        assert.equal(maxCount([]), 0);
    });

    test('棒の長さは、最大に対する割合になる', () => {
        assert.equal(barLengthPercent(5, 10), 50);
        assert.equal(barLengthPercent(10, 10), 100);
    });

    test('件数か最大が 0 以下なら、長さは 0 になる（記録が 0 件のときも描ける）', () => {
        assert.equal(barLengthPercent(0, 10), 0);
        assert.equal(barLengthPercent(5, 0), 0);
    });
});

describe('trendAxis（縦軸の目盛りは、1・2・5 の系列に丸めて、4 本ほどにする）', () => {
    test('最大が 0 なら、目盛りのない軸を返す', () => {
        assert.deepEqual(trendAxis(0), { axisMax: 0, step: 0, ticks: [] });
    });

    test('小さい件数では、間隔を 1 より細かくしない', () => {
        assert.deepEqual(trendAxis(1), { axisMax: 1, step: 1, ticks: [1] });
        assert.deepEqual(trendAxis(3), { axisMax: 3, step: 1, ticks: [1, 2, 3] });
    });

    test('間隔を 2・5・10 に丸め、上限を、間隔の倍数に切り上げる', () => {
        assert.deepEqual(trendAxis(7), { axisMax: 8, step: 2, ticks: [2, 4, 6, 8] });
        assert.deepEqual(trendAxis(17), { axisMax: 20, step: 5, ticks: [5, 10, 15, 20] });
        assert.deepEqual(trendAxis(33), { axisMax: 40, step: 10, ticks: [10, 20, 30, 40] });
        assert.deepEqual(trendAxis(120), { axisMax: 150, step: 50, ticks: [50, 100, 150] });
    });

    test('最大が、ちょうど間隔の倍数なら、上限は最大のままになる', () => {
        assert.deepEqual(trendAxis(40), { axisMax: 40, step: 10, ticks: [10, 20, 30, 40] });
    });
});

describe('月と日付のラベル', () => {
    test('月を、短い形と、省かない形にする', () => {
        assert.equal(monthShortLabel('2026-03'), '3月');
        assert.equal(monthFullLabel('2026-03'), '2026年3月');
        assert.equal(monthYear('2026-03'), 2026);
    });

    test('日付を、月/日の形にし、入っている月を返す', () => {
        assert.equal(monthDayLabel('2026-03-09'), '3/9');
        assert.equal(dateYearMonth('2026-03-09'), '2026-03');
    });

    test('ラベルは、決められた形でない値を、別の月や日に読み替えずに、そのまま返す', () => {
        assert.equal(monthShortLabel('2026/03'), '2026/03');
        assert.equal(monthFullLabel('3月'), '3月');
        assert.equal(monthDayLabel('2026-3-9'), '2026-3-9');
    });

    test('年や月を取り出す関数は、決められた形でない値を、RangeError にする', () => {
        assert.throws(() => monthYear('2026'), RangeError);
        assert.throws(() => dateYearMonth('2026-03'), RangeError);
    });
});

describe('yearlyBuckets（月ごとの件数を、年ごとにまとめる）', () => {
    test('年の境目で分けて、年ごとに合計する', () => {
        const years = yearlyBuckets([{ month: '2025-12', count: 4 }, { month: '2026-01', count: 1 }, { month: '2026-02', count: 2 }]);

        assert.deepEqual(years, [{ year: 2025, count: 4 }, { year: 2026, count: 3 }]);
    });

    test('間の、件数が 0 の年も埋める（時間の軸をゆがめない）', () => {
        const years = yearlyBuckets([{ month: '2023-05', count: 2 }, { month: '2026-01', count: 1 }]);

        assert.deepEqual(years, [{ year: 2023, count: 2 }, { year: 2024, count: 0 }, { year: 2025, count: 0 }, { year: 2026, count: 1 }]);
    });

    test('記録が 0 件なら、空を返す', () => {
        assert.deepEqual(yearlyBuckets([]), []);
    });

    test('月が決められた形でなければ、例外を投げる', () => {
        assert.throws(() => yearlyBuckets([{ month: '2026', count: 1 }]), RangeError);
    });
});

describe('週の始まり（月曜始まり）', () => {
    test('月曜は、その日が週の初めになる', () => {
        assert.equal(isoWeekStart('2026-12-28'), '2026-12-28');
    });

    test('日曜は、6 日前の月曜の週に入る', () => {
        assert.equal(isoWeekStart('2027-01-03'), '2026-12-28');
    });

    test('年をまたぐ週は、前の年の月曜を、週の初めにする', () => {
        assert.equal(isoWeekStart('2027-01-01'), '2026-12-28');
    });

    test('日付が決められた形でなければ、例外を投げる', () => {
        assert.throws(() => isoWeekStart('2026-12'), RangeError);
    });

    test('weeklyBuckets は、日ごとの件数を週ごとに合計し、件数のある週だけを、古い順に返す', () => {
        const weeks = weeklyBuckets([
            { date: '2027-01-03', count: 2 }, { date: '2026-12-14', count: 1 }, { date: '2026-12-28', count: 3 }, { date: '2026-12-20', count: 4 }
        ]);

        assert.deepEqual(weeks, [{ weekStart: '2026-12-14', count: 5 }, { weekStart: '2026-12-28', count: 5 }]);
    });

    test('weeklyBuckets は、記録が 0 件なら、空を返す', () => {
        assert.deepEqual(weeklyBuckets([]), []);
    });
});

describe('直近の件数に絞る', () => {
    test('30 件あれば、末尾の 24 件に絞る', () => {
        const monthly = Array.from({ length: 30 }, (_, index) => ({
            month: `${2024 + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`, count: 1
        }));

        const recent = takeRecentBuckets(monthly);

        assert.equal(recent.length, TREND_RECENT_WINDOW);
        assert.equal(recent.at(0).month, '2024-07');
        assert.equal(recent.at(-1).month, '2026-06');
    });

    test('24 件に満たなければ、すべて返す', () => {
        const weekly = [{ weekStart: '2026-03-02', count: 2 }, { weekStart: '2026-03-09', count: 1 }];

        assert.deepEqual(takeRecentBuckets(weekly), weekly);
    });
});

describe('weekdayTotals（曜日ごとの件数。月曜始まり）', () => {
    test('0 番目が月曜、6 番目が日曜になる', () => {
        // 2026-12-28 は月曜、2027-01-03 は日曜
        const totals = weekdayTotals([{ date: '2026-12-28', count: 2 }, { date: '2027-01-03', count: 5 }, { date: '2026-12-21', count: 1 }]);

        assert.deepEqual(totals, [3, 0, 0, 0, 0, 0, 5]);
    });

    test('記録が 0 件なら、どの曜日も 0 になる', () => {
        assert.deepEqual(weekdayTotals([]), [0, 0, 0, 0, 0, 0, 0]);
    });

    test('日付が決められた形でなければ、例外を投げる', () => {
        assert.throws(() => weekdayTotals([{ date: '12/28', count: 1 }]), RangeError);
    });
});

describe('ヒートマップ', () => {
    test('heatmapMonths は、その年の 12 か月を返す', () => {
        const months = heatmapMonths(2026);

        assert.equal(months.length, 12);
        assert.deepEqual(months.at(0), { year: 2026, month: 1 });
        assert.deepEqual(months.at(-1), { year: 2026, month: 12 });
    });

    test('dailyCountMap は、日付から件数を引けるようにする', () => {
        const counts = dailyCountMap([{ date: '2026-12-28', count: 2 }]);

        assert.equal(counts.get('2026-12-28'), 2);
        assert.equal(counts.has('2026-12-29'), false);
    });
});

describe('parseYearParam と clampYear', () => {
    test('4 桁の年を読む', () => {
        assert.equal(parseYearParam('2026'), 2026);
    });

    test('値がない、読めない、ありえない年のときは、全期間（null）にする', () => {
        for (const value of [null, undefined, '', '26', '20260', 'abcd', '2026-01', '0000', String(MIN_YEAR - 1), String(MAX_YEAR + 1)]) {
            assert.equal(parseYearParam(value), null, `値: ${value}`);
        }
    });

    test('年の移動は、範囲の外に出ない', () => {
        assert.equal(clampYear(MIN_YEAR - 1), MIN_YEAR);
        assert.equal(clampYear(MAX_YEAR + 1), MAX_YEAR);
        assert.equal(clampYear(2026), 2026);
    });
});

describe('formatTrackingPeriod', () => {
    test('最初の日と最後の日を並べる', () => {
        assert.equal(formatTrackingPeriod('2026-03-09', '2026-12-30'), '2026.3.9 〜 2026.12.30');
    });

    test('最初と最後が同じ日なら、その日だけを出す', () => {
        assert.equal(formatTrackingPeriod('2026-03-09', '2026-03-09'), '2026.3.9');
    });

    test('記録がなければ、null を返す', () => {
        assert.equal(formatTrackingPeriod(null, null), null);
    });
});
