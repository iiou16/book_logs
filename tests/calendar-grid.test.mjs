// 月のカレンダーの計算の部品（js/domain/calendar-grid.js）と、画面の名前の読み方（js/domain/app-view.js）のテスト
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { APP_VIEWS, parseViewParam } from '../js/domain/app-view.js';
import {
    WEEKDAY_LABELS, addMonths, buildCalendarGrid, formatDayLabel, formatMonthLabel, formatMonthParam, intensityLevel, monthOfDate,
    monthRange, parseMonthParam
} from '../js/domain/calendar-grid.js';

const THIS_MONTH = { year: 2026, month: 12 };

/**
 * @param {import('../js/domain/calendar-grid.js').CalendarCell[][]} weeks
 * @returns {string[]} 表示している月のマスの日付
 */
const inMonthDates = weeks => weeks.flat().filter(cell => cell.inMonth).map(cell => cell.date);

describe('buildCalendarGrid（R-暦-3）', () => {
    test('どの週も 7 マスで、月曜始まりの見出しと列がそろう', () => {
        const weeks = buildCalendarGrid({ year: 2026, month: 5 });

        assert.deepEqual(WEEKDAY_LABELS, ['月', '火', '水', '木', '金', '土', '日']);
        assert.ok(weeks.every(week => week.length === 7));
    });

    test('月初が金曜の月（2026-05）は、前の月にはみ出すマスが 4 つで、5 つ目が 1 日になる', () => {
        const [firstWeek] = buildCalendarGrid({ year: 2026, month: 5 });

        assert.deepEqual(firstWeek.map(cell => cell.inMonth), [false, false, false, false, true, true, true]);
        assert.deepEqual(firstWeek[4], { date: '2026-05-01', day: 1, inMonth: true });
    });

    test('月初が月曜の月（2026-06）は、先頭のマスが 1 日になる', () => {
        const weeks = buildCalendarGrid({ year: 2026, month: 6 });

        assert.deepEqual(weeks[0][0], { date: '2026-06-01', day: 1, inMonth: true });
    });

    test('月初が日曜の月（2026-03）は、前の月にはみ出すマスが 6 つで、日曜の列が 1 日になる', () => {
        const [firstWeek] = buildCalendarGrid({ year: 2026, month: 3 });

        assert.equal(firstWeek.filter(cell => !cell.inMonth).length, 6);
        assert.deepEqual(firstWeek[6], { date: '2026-03-01', day: 1, inMonth: true });
    });

    test('月初が月曜で 28 日の月（2021-02）は 4 週、月初が土曜で 31 日の月（2026-08）は 6 週になる', () => {
        assert.equal(buildCalendarGrid({ year: 2021, month: 2 }).length, 4);
        assert.equal(buildCalendarGrid({ year: 2026, month: 8 }).length, 6);
    });

    test('月の中の日付は、1 日から月末まで、抜けずに続く', () => {
        const dates = inMonthDates(buildCalendarGrid({ year: 2026, month: 12 }));

        assert.equal(dates.length, 31);
        assert.equal(dates[0], '2026-12-01');
        assert.equal(dates.at(-1), '2026-12-31');
    });

    test('うるう年の 2 月（2028-02）は 29 日まで、うるう年でない 2 月（2026-02）は 28 日まである', () => {
        assert.equal(inMonthDates(buildCalendarGrid({ year: 2028, month: 2 })).at(-1), '2028-02-29');
        assert.equal(inMonthDates(buildCalendarGrid({ year: 2026, month: 2 })).at(-1), '2026-02-28');
    });

    test('前後の月にはみ出すマスは、その月の実際の日付を持つ（年をまたぐ月でも）', () => {
        const weeks = buildCalendarGrid({ year: 2026, month: 1 });

        assert.deepEqual(weeks[0][0], { date: '2025-12-29', day: 29, inMonth: false });
        assert.deepEqual(weeks.at(-1).at(-1), { date: '2026-02-01', day: 1, inMonth: false });
    });
});

describe('parseMonthParam（R-暦-2）', () => {
    test('YYYY-MM の値は、その月として読む', () => {
        assert.deepEqual(parseMonthParam('2026-05', THIS_MONTH), { year: 2026, month: 5 });
    });

    for (const value of [null, undefined, '', '2026-5', '2026-13', '2026-00', '0000-05', '3000-01', '1969-12', '2026-05-01', 'abc', ' 2026-05']) {
        test(`値がない、読めない、ありえない年や月（${JSON.stringify(value)}）のときは、今月にする`, () => {
            assert.deepEqual(parseMonthParam(value, THIS_MONTH), THIS_MONTH);
        });
    }
});

describe('addMonths（R-暦-5）', () => {
    test('同じ年の中で、前の月と次の月へ動く', () => {
        assert.deepEqual(addMonths({ year: 2026, month: 5 }, 1), { year: 2026, month: 6 });
        assert.deepEqual(addMonths({ year: 2026, month: 5 }, -1), { year: 2026, month: 4 });
    });

    test('12 月の次は次の年の 1 月、1 月の前は前の年の 12 月になる', () => {
        assert.deepEqual(addMonths({ year: 2026, month: 12 }, 1), { year: 2027, month: 1 });
        assert.deepEqual(addMonths({ year: 2026, month: 1 }, -1), { year: 2025, month: 12 });
    });

    test('12 か月より多くずらしても、年を正しく数える', () => {
        assert.deepEqual(addMonths({ year: 2026, month: 11 }, 14), { year: 2028, month: 1 });
        assert.deepEqual(addMonths({ year: 2026, month: 2 }, -14), { year: 2024, month: 12 });
    });
});

describe('月と日の、ラベルと範囲（R-暦-4）', () => {
    test('URL に持つ月は 0 で埋め、見出しの月は埋めない', () => {
        assert.equal(formatMonthParam({ year: 2026, month: 5 }), '2026-05');
        assert.equal(formatMonthLabel({ year: 2026, month: 5 }), '2026年5月');
    });

    test('日のラベルは、時間帯に関わらず、その日付の曜日を付ける', () => {
        assert.equal(formatDayLabel('2026-05-14'), '5月14日(木)');
        assert.equal(formatDayLabel('2026-12-27'), '12月27日(日)');
        assert.equal(formatDayLabel('2026-12-28'), '12月28日(月)');
    });

    test('日付の形でない値は、別の日に読み替えずに、そのまま返す', () => {
        assert.equal(formatDayLabel('2026-5-14'), '2026-5-14');
    });

    test('月の初めと終わりを、その月に入る日付で返す（うるう年の 2 月も）', () => {
        assert.deepEqual(monthRange({ year: 2026, month: 12 }), { from: '2026-12-01', to: '2026-12-31' });
        assert.deepEqual(monthRange({ year: 2028, month: 2 }), { from: '2028-02-01', to: '2028-02-29' });
        assert.deepEqual(monthRange({ year: 2026, month: 2 }), { from: '2026-02-01', to: '2026-02-28' });
    });

    test('「今日」の日付から、今月を決める', () => {
        assert.deepEqual(monthOfDate('2026-12-30'), { year: 2026, month: 12 });
        assert.deepEqual(monthOfDate('2027-01-01'), { year: 2027, month: 1 });
    });

    test('日付の形でない「今日」は、今月を決めずに、例外にする', () => {
        assert.throws(() => monthOfDate('2026-12'), RangeError);
    });
});

describe('intensityLevel（R-暦-6）', () => {
    test('件数か最大が 0 以下なら、濃さは 0', () => {
        assert.equal(intensityLevel(0, 8), 0);
        assert.equal(intensityLevel(3, 0), 0);
        assert.equal(intensityLevel(-1, 8), 0);
    });

    test('最大に対する割合が、0.25・0.5・0.75 を超えるたびに、段階が上がる', () => {
        assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map(count => intensityLevel(count, 8)), [1, 1, 2, 2, 3, 3, 4, 4]);
    });

    test('最大が 1 の月は、読んだ日がどれも、いちばん濃い', () => {
        assert.equal(intensityLevel(1, 1), 4);
    });
});

describe('parseViewParam（R-暦-1）', () => {
    test('決めた画面の名前は、そのまま読む', () => {
        assert.deepEqual(APP_VIEWS.map(view => parseViewParam(view)), ['library', 'calendar', 'summary']);
    });

    for (const value of [null, undefined, '', 'Calendar', 'settings']) {
        test(`値がない、知らない名前（${JSON.stringify(value)}）のときは、蔵書にする`, () => {
            assert.equal(parseViewParam(value), 'library');
        });
    }
});
