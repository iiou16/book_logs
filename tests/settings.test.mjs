import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSettings } from '../js/domain/settings.js';
import { InvalidSettingsError } from '../js/domain/errors.js';

const DEFAULT_SETTINGS = Object.freeze({
    defaultView: 'covers',
    coverSize: 'medium',
    booksPerPage: 50,
    enableSeriesGrouping: true,
    showImagesInOverview: true,
    seriesCoverVolume: 'first',
    sortOrder: 'acquiredTime',
    sortDirection: 'desc',
    affiliateId: ''
});

describe('normalizeSettings', () => {
    test('項目が 1 つもなければ、すべて既定値にする', () => {
        assert.deepEqual(normalizeSettings({}), DEFAULT_SETTINGS);
    });

    test('ある項目はその値を使い、ない項目だけ既定値で補う', () => {
        const settings = normalizeSettings({ coverSize: 'large', enableSeriesGrouping: false });

        assert.deepEqual(settings, { ...DEFAULT_SETTINGS, coverSize: 'large', enableSeriesGrouping: false });
    });

    test('スキーマにない項目は、値をそのまま持つ', () => {
        assert.equal(normalizeSettings({ theme: 'light' }).theme, 'light');
    });

    test('渡した設定を書き換えない', () => {
        const rawSettings = Object.freeze({ booksPerPage: '25' });

        normalizeSettings(rawSettings);

        assert.deepEqual(rawSettings, { booksPerPage: '25' });
    });

    for (const [label, value, expected] of [
        ['数値', 100, 100],
        ['画面の選択肢の値（数字だけの文字列）', '25', 25],
        ['全て表示', 'all', 'all']
    ]) {
        test(`booksPerPage は、${label}を受け付ける`, () => {
            assert.equal(normalizeSettings({ booksPerPage: value }).booksPerPage, expected);
        });
    }

    test('以前あった表示モード hybrid は、covers として読む', () => {
        assert.equal(normalizeSettings({ defaultView: 'hybrid' }).defaultView, 'covers');
    });

    for (const [key, value] of [
        ['defaultView', 'grid'],
        ['coverSize', 'huge'],
        ['booksPerPage', 0],
        ['booksPerPage', -5],
        ['booksPerPage', 'many'],
        ['booksPerPage', 2.5],
        ['booksPerPage', null],
        ['enableSeriesGrouping', 'yes'],
        ['showImagesInOverview', 1],
        ['seriesCoverVolume', 'newest'],
        ['sortOrder', 'random'],
        ['sortDirection', 'up'],
        ['affiliateId', 123]
    ]) {
        test(`${key} が ${JSON.stringify(value)} なら、項目名と値を含む InvalidSettingsError を投げる`, () => {
            assert.throws(() => normalizeSettings({ [key]: value }), error =>
                error instanceof InvalidSettingsError
                    && error.message.includes(key) && error.message.includes(JSON.stringify(value)));
        });
    }
});
