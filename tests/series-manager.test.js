const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/**
 * ブラウザ向けの js/series-manager.js を読み込み、window に公開されるクラスを返す。
 *
 * 本体はモジュールではなく window に代入して公開するので、window の代わりのオブジェクトを渡して実行する。
 */
function loadSeriesModule() {
    const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'series-manager.js'), 'utf8');
    const windowStub = {};
    new Function('window', source)(windowStub);
    return windowStub;
}

const { SeriesManager, InvalidSeriesOverrideError } = loadSeriesModule();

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

    test('巻は手動で設定した巻数の順に並び、いちばん小さい巻が代表になる', () => {
        const books = [createBook('b1', '冒険譚 1'), createBook('b2', '冒険譚 2'), createBook('b3', '冒険譚 序章')];
        const seriesOverrides = { b3: { seriesName: '冒険譚', volumeNumber: 0 } };

        const { seriesGroups } = detect(books, seriesOverrides);

        assert.deepEqual(seriesGroups[0].volumes.map(volume => volume.volumeNumber), [0, 1, 2]);
        assert.equal(seriesGroups[0].representativeBook.bookId, 'b3');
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

    test('手動の設定を渡さなければ InvalidSeriesOverrideError を投げる', () => {
        assert.throws(() => detect([createBook('b1', '冒険譚 1')], undefined), InvalidSeriesOverrideError);
    });
});

describe('assertValidSeriesOverrides: 読み込んだ手動の設定全体の検証', () => {
    const seriesManager = new SeriesManager();

    test('正しい設定と空の設定は受け付ける', () => {
        assert.doesNotThrow(() => seriesManager.assertValidSeriesOverrides({}));
        assert.doesNotThrow(() => seriesManager.assertValidSeriesOverrides({
            b1: { seriesName: '冒険譚', volumeNumber: 0 }
        }));
    });

    for (const [label, invalidOverrides] of [['null', null], ['配列', []], ['文字列', '冒険譚']]) {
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

describe('parseSeriesOverrideOrNull: 編集画面の入力の解釈', () => {
    const seriesManager = new SeriesManager();

    test('シリーズ名と巻数から手動の設定を作る（前後の空白は除く）', () => {
        const override = seriesManager.parseSeriesOverrideOrNull('外伝', '  冒険譚 ', '3');

        assert.equal(override.seriesName, '冒険譚');
        assert.equal(override.volumeNumber, 3);
    });

    test('巻数は全角数字でも受け付ける', () => {
        const override = seriesManager.parseSeriesOverrideOrNull('外伝', '冒険譚', '１２');

        assert.equal(override.volumeNumber, 12);
    });

    test('シリーズ名と巻数が両方空なら null（手動の設定を消す）を返す', () => {
        assert.equal(seriesManager.parseSeriesOverrideOrNull('冒険譚 1', ' ', ''), null);
    });

    test('巻数が空ならタイトルから読み取った巻数を使う', () => {
        const override = seriesManager.parseSeriesOverrideOrNull('冒険譚 第5巻', '冒険譚', '');

        assert.equal(override.volumeNumber, 5);
    });

    test('巻数が空でタイトルからも読み取れなければ InvalidSeriesOverrideError を投げる', () => {
        assert.throws(
            () => seriesManager.parseSeriesOverrideOrNull('外伝', '冒険譚', ''),
            InvalidSeriesOverrideError
        );
    });

    test('巻数だけ入力されたら InvalidSeriesOverrideError を投げる', () => {
        assert.throws(
            () => seriesManager.parseSeriesOverrideOrNull('外伝', '', '3'),
            InvalidSeriesOverrideError
        );
    });

    for (const invalidVolume of ['-1', '1.5', '三', '3巻']) {
        test(`巻数が 0 以上の整数でなければ InvalidSeriesOverrideError を投げる（${invalidVolume}）`, () => {
            assert.throws(
                () => seriesManager.parseSeriesOverrideOrNull('外伝', '冒険譚', invalidVolume),
                InvalidSeriesOverrideError
            );
        });
    }

    test('シリーズ名が記号だけなら InvalidSeriesOverrideError を投げる', () => {
        assert.throws(
            () => seriesManager.parseSeriesOverrideOrNull('外伝', '・・・', '1'),
            InvalidSeriesOverrideError
        );
    });
});
