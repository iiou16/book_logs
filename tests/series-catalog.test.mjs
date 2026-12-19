import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createLibrary } from '../js/domain/library.js';
import { SeriesManager } from '../js/domain/series.js';
import { LibrarySession } from '../js/usecases/library-session.js';
import { SeriesCatalog } from '../js/usecases/series-catalog.js';

const ADDED_AT = new Date('2026-12-01T00:00:00.000Z');
const VOLUME_1 = Object.freeze({ bookId: 'V1', title: '冒険譚 1', authors: '著者', source: 'manual_add' });
const VOLUME_2 = Object.freeze({ bookId: 'V2', title: '冒険譚 2', authors: '著者', source: 'manual_add' });
const VOLUME_3 = Object.freeze({ bookId: 'V3', title: '冒険譚 3', authors: '著者', source: 'manual_add' });

/**
 * 指定した本と手動のシリーズ設定を持つセッションから、シリーズの判定を作る。保存先は何もしない。
 * @param {Object[]} books
 * @param {Object<string, Object>} seriesOverrides
 */
function createCatalog(books, seriesOverrides = {}) {
    const repository = { load: async () => ({ library: null, userData: null }), save: async () => {} };
    const session = new LibrarySession(repository, {
        library: createLibrary(books, null),
        userData: { bookshelves: [], notes: {}, settings: {}, bookOrder: {}, seriesOverrides }
    });
    return { session, catalog: new SeriesCatalog(session, new SeriesManager()) };
}

/**
 * 判定したシリーズを「シリーズ名: 本の ID, …」の形で返す。
 * @param {SeriesCatalog} catalog
 */
function describeSeries(catalog) {
    return catalog.seriesGroups.map(series =>
        `${series.seriesName}: ${series.volumes.map(({ book }) => book.bookId).join(', ')}`);
}

describe('SeriesCatalog', () => {
    test('作ったときに、蔵書からシリーズを判定する', () => {
        const { catalog } = createCatalog([VOLUME_1, VOLUME_2]);

        assert.deepEqual(describeSeries(catalog), ['冒険譚: V1, V2']);
        assert.deepEqual([...catalog.bookToSeriesMap.keys()].sort(), ['V1', 'V2']);
        assert.deepEqual(catalog.books.map(book => book.bookId), ['V1', 'V2']);
    });

    test('蔵書に本が足されたら、シリーズを判定し直す', async () => {
        const { session, catalog } = createCatalog([VOLUME_1, VOLUME_2]);

        await session.addBooks([VOLUME_3], ADDED_AT);

        assert.deepEqual(describeSeries(catalog), ['冒険譚: V1, V2, V3']);
        assert.equal(catalog.books.length, 3);
    });

    test('手動のシリーズ設定が変わったら、シリーズを判定し直す', async () => {
        const { session, catalog } = createCatalog([VOLUME_1, VOLUME_2, VOLUME_3]);

        await session.setSeriesOverrides({ V3: { excluded: true } });

        assert.deepEqual(describeSeries(catalog), ['冒険譚: V1, V2']);
    });

    test('蔵書もシリーズ設定も変わらない操作では、判定したシリーズを作り直さない', async () => {
        const { session, catalog } = createCatalog([VOLUME_1, VOLUME_2]);
        const seriesGroupsBefore = catalog.seriesGroups;

        await session.setMemo('V1', '読んだ');

        assert.equal(catalog.seriesGroups, seriesGroupsBefore);
    });

    test('後から購読した処理は、知らせを受けた時点で、判定し直した後のシリーズを読める', async () => {
        const { session, catalog } = createCatalog([VOLUME_1, VOLUME_2]);
        const seriesSeenByLaterSubscriber = [];
        session.subscribe(() => seriesSeenByLaterSubscriber.push(describeSeries(catalog)));

        await session.addBooks([VOLUME_3], ADDED_AT);

        assert.deepEqual(seriesSeenByLaterSubscriber, [['冒険譚: V1, V2, V3']]);
    });

    test('findSeriesOrNull は、その ID のシリーズがあれば返し、なければ null を返す', () => {
        const { catalog } = createCatalog([VOLUME_1, VOLUME_2]);
        const [series] = catalog.seriesGroups;

        assert.equal(catalog.findSeriesOrNull(series.seriesId), series);
        assert.equal(catalog.findSeriesOrNull('ない ID'), null);
    });
});
