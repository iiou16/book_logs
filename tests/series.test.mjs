import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
    SeriesManager, InvalidSeriesOverrideError, selectLatestVolumeBook, selectSeriesCoverBook
} from '../js/domain/series.js';

function createBook(bookId, title) {
    return { bookId, title, authors: '著者A' };
}

function detect(books, seriesOverrides) {
    return new SeriesManager().detectAndGroupSeries(books, seriesOverrides);
}

describe('detectAndGroupSeries: 手動のシリーズ設定', () => {
    test('手動の設定が無ければ、タイトルから自動判定したシリーズにまとめる', () => {
        const books = [createBook('b1', '冒険譚 1'), createBook('b2', '冒険譚 2')];

        const { seriesGroups } = detect(books, {});

        assert.equal(seriesGroups.length, 1);
        assert.equal(seriesGroups[0].seriesName, '冒険譚');
    });

    test('自動判定に失敗した本も、同じシリーズ名を設定すれば自動判定のシリーズに加わる', () => {
        const books = [
            createBook('b1', '冒険譚 1'),
            createBook('b2', '冒険譚 2'),
            createBook('b3', '冒険譚 完結編')
        ];
        const seriesOverrides = { b3: { seriesName: '冒険譚', volumeNumber: 3 } };

        const { seriesGroups, bookToSeriesMap } = detect(books, seriesOverrides);

        assert.equal(seriesGroups.length, 1);
        assert.deepEqual(seriesGroups[0].volumes.map(volume => volume.book.bookId), ['b1', 'b2', 'b3']);
        assert.equal(bookToSeriesMap.get('b3'), seriesGroups[0].seriesId);
    });

    test('シリーズ名は自動判定と同じく、全角・半角や記号の違いを無視して比べる', () => {
        const books = [createBook('b1', 'Star Quest 1'), createBook('b2', 'Star Quest 2'), createBook('b3', '外伝')];
        const seriesOverrides = { b3: { seriesName: 'ＳＴＡＲ・ＱＵＥＳＴ', volumeNumber: 9 } };

        const { seriesGroups } = detect(books, seriesOverrides);

        assert.equal(seriesGroups.length, 1);
        assert.equal(seriesGroups[0].totalVolumes, 3);
    });

    test('巻数を読み取れない本どうしでも、手動の設定でシリーズにできる', () => {
        const books = [createBook('b1', '春の章'), createBook('b2', '夏の章')];
        const seriesOverrides = {
            b1: { seriesName: '四季物語', volumeNumber: 1 },
            b2: { seriesName: '四季物語', volumeNumber: 2 }
        };

        const { seriesGroups } = detect(books, seriesOverrides);

        assert.equal(seriesGroups.length, 1);
        assert.equal(seriesGroups[0].seriesName, '四季物語');
    });

    test('巻は手動で設定した巻数の順に並ぶ', () => {
        const books = [createBook('b1', '冒険譚 1'), createBook('b2', '冒険譚 2'), createBook('b3', '冒険譚 序章')];
        const seriesOverrides = { b3: { seriesName: '冒険譚', volumeNumber: 0 } };

        const { seriesGroups } = detect(books, seriesOverrides);

        assert.deepEqual(seriesGroups[0].volumes.map(volume => volume.volumeNumber), [0, 1, 2]);
    });

    test('手動の設定は自動判定より優先される', () => {
        const books = [createBook('b1', '冒険譚 1'), createBook('b2', '冒険譚 2'), createBook('b3', '別作品 1')];
        const seriesOverrides = { b2: { seriesName: '別作品', volumeNumber: 2 } };

        const { seriesGroups, bookToSeriesMap } = detect(books, seriesOverrides);

        assert.equal(seriesGroups.length, 1);
        assert.equal(seriesGroups[0].seriesName, '別作品');
        assert.equal(bookToSeriesMap.has('b1'), false);
    });

    test('手動で設定しても、シリーズの本が 1 冊だけならシリーズにしない', () => {
        const books = [createBook('b1', '単発作品')];
        const seriesOverrides = { b1: { seriesName: '単発シリーズ', volumeNumber: 1 } };

        const { seriesGroups } = detect(books, seriesOverrides);

        assert.equal(seriesGroups.length, 0);
    });

    test('蔵書に無い本の手動の設定は無視する', () => {
        const books = [createBook('b1', '冒険譚 1'), createBook('b2', '冒険譚 2')];
        const seriesOverrides = { removed: { seriesName: '冒険譚', volumeNumber: 3 } };

        const { seriesGroups } = detect(books, seriesOverrides);

        assert.equal(seriesGroups[0].totalVolumes, 2);
    });

    test('保存済みの手動の設定が不正なら InvalidSeriesOverrideError を投げる', () => {
        const books = [createBook('b1', '冒険譚 1')];
        const seriesOverrides = { b1: { seriesName: '冒険譚', volumeNumber: '1' } };

        assert.throws(() => detect(books, seriesOverrides), InvalidSeriesOverrideError);
    });

    test('蔵書に無い本の設定でも、不正なら InvalidSeriesOverrideError を投げる', () => {
        const books = [createBook('b1', '冒険譚 1')];
        const seriesOverrides = { removed: { seriesName: '', volumeNumber: 1 } };

        assert.throws(() => detect(books, seriesOverrides), InvalidSeriesOverrideError);
    });

    test('「シリーズにしない」設定の本は、自動判定でシリーズになる本でもシリーズに入れない', () => {
        const books = [createBook('b1', '冒険譚 1'), createBook('b2', '冒険譚 2'), createBook('b3', '冒険譚 3')];
        const seriesOverrides = { b3: { excluded: true } };

        const { seriesGroups, bookToSeriesMap } = detect(books, seriesOverrides);

        assert.equal(seriesGroups[0].totalVolumes, 2);
        assert.equal(bookToSeriesMap.has('b3'), false);
    });

    test('「シリーズにしない」で残りが 1 冊になれば、シリーズではなくなる', () => {
        const books = [createBook('b1', '冒険譚 1'), createBook('b2', '冒険譚 2')];
        const seriesOverrides = { b2: { excluded: true } };

        const { seriesGroups } = detect(books, seriesOverrides);

        assert.equal(seriesGroups.length, 0);
    });

    test('手動の設定を渡さなければ InvalidSeriesOverrideError を投げる', () => {
        assert.throws(() => detect([createBook('b1', '冒険譚 1')], undefined), InvalidSeriesOverrideError);
    });
});

describe('assertValidSeriesOverrides: 読み込んだ手動の設定全体の検証', () => {
    const seriesManager = new SeriesManager();

    test('シリーズに入れる設定・シリーズにしない設定・空の設定は受け付ける', () => {
        assert.doesNotThrow(() => seriesManager.assertValidSeriesOverrides({}));
        assert.doesNotThrow(() => seriesManager.assertValidSeriesOverrides({
            b1: { seriesName: '冒険譚', volumeNumber: 0 },
            b2: { excluded: true }
        }));
    });

    const invalidExclusions = [
        ['excluded が true でない', { excluded: false }],
        ['シリーズ名と混ざっている', { excluded: true, seriesName: '冒険譚', volumeNumber: 1 }]
    ];
    for (const [label, invalidExclusion] of invalidExclusions) {
        test(`「シリーズにしない」設定の形が不正なら InvalidSeriesOverrideError を投げる（${label}）`, () => {
            assert.throws(
                () => seriesManager.assertValidSeriesOverrides({ b1: invalidExclusion }),
                InvalidSeriesOverrideError
            );
        });
    }

    test('シリーズに入れる設定に余分なキーがあれば InvalidSeriesOverrideError を投げる', () => {
        assert.throws(
            () => seriesManager.assertValidSeriesOverrides({ b1: { seriesName: '冒険譚', volumeNumber: 1, note: '' } }),
            InvalidSeriesOverrideError
        );
    });

    const nonObjectOverrides = [['null', null], ['配列', []], ['文字列', '冒険譚']];
    for (const [label, invalidOverrides] of nonObjectOverrides) {
        test(`設定全体がオブジェクトでなければ InvalidSeriesOverrideError を投げる（${label}）`, () => {
            assert.throws(() => seriesManager.assertValidSeriesOverrides(invalidOverrides), InvalidSeriesOverrideError);
        });
    }

    test('不正な設定があれば、その bookId をメッセージに含めて InvalidSeriesOverrideError を投げる', () => {
        const seriesOverrides = {
            b1: { seriesName: '冒険譚', volumeNumber: 1 },
            b2: { seriesName: '冒険譚', volumeNumber: -1 }
        };

        assert.throws(
            () => seriesManager.assertValidSeriesOverrides(seriesOverrides),
            error => error instanceof InvalidSeriesOverrideError && error.message.includes('b2')
        );
    });
});

describe('planSeriesAssignment: 「シリーズにまとめる」画面の選択から書き換える設定を作る', () => {
    const seriesManager = new SeriesManager();

    test('チェックした本をシリーズ名と巻数で設定し、外した本を「シリーズにしない」にする', () => {
        const changes = seriesManager.planSeriesAssignment({
            seriesName: '  冒険譚 ',
            checkedVolumes: [
                { bookId: 'b1', title: '冒険譚 1', volumeInput: '1' },
                { bookId: 'b3', title: '冒険譚 外伝', volumeInput: '９' }
            ],
            removedBookIds: ['b2']
        });

        assert.deepEqual(changes, {
            b1: { seriesName: '冒険譚', volumeNumber: 1 },
            b3: { seriesName: '冒険譚', volumeNumber: 9 },
            b2: { excluded: true }
        });
    });

    test('外すだけなら、シリーズ名が空でも設定を作る', () => {
        const changes = seriesManager.planSeriesAssignment({
            seriesName: '',
            checkedVolumes: [],
            removedBookIds: ['b1']
        });

        assert.deepEqual(changes, { b1: { excluded: true } });
    });

    test('作った設定は、そのまま保存できる正しい形になっている', () => {
        const changes = seriesManager.planSeriesAssignment({
            seriesName: '冒険譚',
            checkedVolumes: [{ bookId: 'b1', title: '冒険譚 序章', volumeInput: '0' }],
            removedBookIds: ['b2']
        });

        assert.doesNotThrow(() => seriesManager.assertValidSeriesOverrides(changes));
    });

    for (const invalidName of ['', '  ', '・・・']) {
        test(`入れる本があるのにシリーズ名が空・記号だけなら InvalidSeriesOverrideError を投げる（${JSON.stringify(invalidName)}）`, () => {
            assert.throws(
                () => seriesManager.planSeriesAssignment({
                    seriesName: invalidName,
                    checkedVolumes: [{ bookId: 'b1', title: '冒険譚 1', volumeInput: '1' }],
                    removedBookIds: []
                }),
                InvalidSeriesOverrideError
            );
        });
    }

    test('入れる本と外す本に同じ本があれば、黙って上書きせずにエラーを投げる', () => {
        assert.throws(
            () => seriesManager.planSeriesAssignment({
                seriesName: '冒険譚',
                checkedVolumes: [{ bookId: 'b1', title: '冒険譚 1', volumeInput: '1' }],
                removedBookIds: ['b1']
            }),
            error => !(error instanceof InvalidSeriesOverrideError) && error.message.includes('b1')
        );
    });

    test('巻数が 0 以上の整数でない本があれば、そのタイトルをすべて含めて InvalidSeriesOverrideError を投げる', () => {
        const checkedVolumes = [
            { bookId: 'b1', title: '冒険譚 1', volumeInput: '1' },
            { bookId: 'b2', title: '冒険譚 外伝', volumeInput: '' },
            { bookId: 'b3', title: '冒険譚 番外', volumeInput: '-1' },
            { bookId: 'b4', title: '冒険譚 半端', volumeInput: '1.5' }
        ];

        assert.throws(
            () => seriesManager.planSeriesAssignment({ seriesName: '冒険譚', checkedVolumes, removedBookIds: [] }),
            error => error instanceof InvalidSeriesOverrideError
                && ['冒険譚 外伝', '冒険譚 番外', '冒険譚 半端'].every(title => error.message.includes(title))
                && !error.message.includes('冒険譚 1')
        );
    });
});

describe('selectSeriesCoverBook', () => {
    function createSeries(volumes) {
        return { volumes: volumes.map(([bookId, volumeNumber]) => ({ book: { bookId }, volumeNumber })) };
    }

    test("'first' なら、巻数のいちばん小さい巻の本を返す", () => {
        const series = createSeries([['b0', 0], ['b1', 1], ['b2', 2]]);

        assert.equal(selectSeriesCoverBook(series, 'first').bookId, 'b0');
    });

    test("'latest' なら、巻数のいちばん大きい巻の本を返す", () => {
        const series = createSeries([['b0', 0], ['b1', 1], ['b2', 2]]);

        assert.equal(selectSeriesCoverBook(series, 'latest').bookId, 'b2');
    });

    test("'latest' でも、巻数のない巻は選ばない", () => {
        const series = createSeries([['b1', 1], ['b2', 2], ['unknown', null]]);

        assert.equal(selectSeriesCoverBook(series, 'latest').bookId, 'b2');
    });

    test('どの巻にも巻数がなければ、並びの最初か最後の巻の本を返す', () => {
        const series = createSeries([['x', null], ['y', null]]);

        assert.equal(selectSeriesCoverBook(series, 'first').bookId, 'x');
        assert.equal(selectSeriesCoverBook(series, 'latest').bookId, 'y');
    });

    test('detectAndGroupSeries が返すシリーズから、設定に合った巻を選べる', () => {
        const books = [createBook('b2', '冒険譚 2'), createBook('b3', '冒険譚 3'), createBook('b1', '冒険譚 1')];

        const [series] = detect(books, {}).seriesGroups;

        assert.equal(selectSeriesCoverBook(series, 'first').bookId, 'b1');
        assert.equal(selectSeriesCoverBook(series, 'latest').bookId, 'b3');
    });

    test("'first' でも 'latest' でもない指定は、その値を含むエラーにする", () => {
        const series = createSeries([['b1', 1], ['b2', 2]]);

        assert.throws(() => selectSeriesCoverBook(series, 'newest'), error => error.message.includes('"newest"'));
    });
});

describe('selectLatestVolumeBook', () => {
    function createSeries(volumes) {
        return { volumes: volumes.map(([bookId, volumeNumber]) => ({ book: { bookId }, volumeNumber })) };
    }

    test('巻数のいちばん大きい巻の本を返す', () => {
        const series = createSeries([['b1', 1], ['b2', 2], ['b3', 3]]);

        assert.equal(selectLatestVolumeBook(series).bookId, 'b3');
    });

    test('巻数のない巻は選ばない', () => {
        const series = createSeries([['b1', 1], ['b2', 2], ['unknown', null]]);

        assert.equal(selectLatestVolumeBook(series).bookId, 'b2');
    });

    test('どの巻にも巻数がなければ、並びの最後の巻の本を返す', () => {
        const series = createSeries([['x', null], ['y', null]]);

        assert.equal(selectLatestVolumeBook(series).bookId, 'y');
    });
});
