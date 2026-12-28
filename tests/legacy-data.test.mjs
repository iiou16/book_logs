import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createLibrary } from '../js/domain/library.js';
import { parseLibraryFile } from '../js/domain/library-file.js';
import { IncompleteLegacyDataError, InvalidSettingsError, InvalidUserDataError } from '../js/domain/errors.js';
import { InvalidSeriesOverrideError } from '../js/domain/series.js';
import { importLegacyData, readLegacyData } from '../js/usecases/legacy-data.js';
import { StoredDataWriteError } from '../js/adapters/errors.js';

const READ_AT = new Date('2026-12-01T00:00:00.000Z');
const BOOK_A = Object.freeze({ bookId: 'A', title: '本 A', authors: '著者', source: 'kindle_import' });
const STORED_LIBRARY = createLibrary([BOOK_A], null);
const STORED_USER_DATA = Object.freeze({ notes: { A: { memo: '保存済み' } }, settings: { coverSize: 'large' } });
const LIBRARY_FILE = parseLibraryFile({
    books: { F: { title: 'ファイルの本', memo: 'ファイルのメモ' } },
    settings: { coverSize: 'small' }
});

/**
 * 読み取り元と取り込み先を作る。蔵書ファイルを読んだときの引数を fetchOptions に、今付いている印の日時を markedAt に、
 * 取り込まれたデータを imported に、印と取り込みの順を events に覚える。
 * @param {{library?: Object|null, userData?: Object|null, knownKindleBookIds?: string[]|null}} legacy - ブラウザに残っているデータ
 * @param {Object|null} libraryFile - 蔵書ファイル。なければ null
 * @param {Object} [config] - 設定ファイルの設定
 */
function createSources(legacy, libraryFile, config = {}) {
    const legacyData = { library: null, userData: null, knownKindleBookIds: null, ...legacy };
    const hasLegacyData = legacyData.library !== null || legacyData.userData !== null;
    const sources = {
        fetchOptions: [],
        markedAt: [],
        imported: [],
        events: [],
        repository: {
            importData: async (data, options) => {
                sources.events.push('import');
                sources.imported.push({ data, options });
            }
        },
        legacyStorage: {
            load: () => legacyData,
            hasUnimportedData: () => hasLegacyData && sources.markedAt.length === 0,
            markImported: markedAt => {
                sources.events.push('mark');
                sources.markedAt.push(markedAt);
            },
            unmarkImported: () => {
                sources.events.push('unmark');
                sources.markedAt.length = 0;
            }
        },
        fetchLibraryFileOrNull: async options => {
            sources.fetchOptions.push(options);
            return libraryFile;
        },
        fetchConfig: async () => config
    };
    return sources;
}

describe('readLegacyData（R-移行-1）', () => {
    test('ブラウザに蔵書もユーザーデータもあれば、蔵書ファイルを読まずに、ブラウザのデータを使う', async () => {
        const sources = createSources({ library: STORED_LIBRARY, userData: STORED_USER_DATA }, LIBRARY_FILE);

        const data = await readLegacyData(sources, READ_AT);

        assert.deepEqual(data.library, STORED_LIBRARY);
        assert.deepEqual(data.userData.notes, STORED_USER_DATA.notes);
        assert.deepEqual(sources.fetchOptions, []);
    });

    test('ブラウザに何もなければ、蔵書もユーザーデータも、キャッシュを使わずに読んだ蔵書ファイルから作る', async () => {
        const sources = createSources({}, LIBRARY_FILE);

        const data = await readLegacyData(sources, READ_AT);

        assert.deepEqual(data.library.books.map(book => book.bookId), ['F']);
        assert.deepEqual(data.userData.notes, { F: { memo: 'ファイルのメモ' } });
        assert.deepEqual(sources.fetchOptions, [{ useCache: false }]);
    });

    test('ブラウザに蔵書だけがあれば、ユーザーデータだけを蔵書ファイルから作る', async () => {
        const data = await readLegacyData(createSources({ library: STORED_LIBRARY }, LIBRARY_FILE), READ_AT);

        assert.deepEqual(data.library, STORED_LIBRARY);
        assert.deepEqual(data.userData.notes, { F: { memo: 'ファイルのメモ' } });
    });

    test('ブラウザにユーザーデータだけがあれば、蔵書だけを蔵書ファイルから作る', async () => {
        const data = await readLegacyData(createSources({ userData: STORED_USER_DATA }, LIBRARY_FILE), READ_AT);

        assert.deepEqual(data.library.books.map(book => book.bookId), ['F']);
        assert.deepEqual(data.userData.notes, STORED_USER_DATA.notes);
    });

    test('蔵書ファイルに書かれた設定は、ユーザーデータを蔵書ファイルから作るときだけ使う', async () => {
        const fromFile = await readLegacyData(createSources({}, LIBRARY_FILE), READ_AT);
        const fromBrowser = await readLegacyData(createSources({ userData: STORED_USER_DATA }, LIBRARY_FILE), READ_AT);

        assert.equal(fromFile.userData.settings.coverSize, 'small');
        assert.equal(fromBrowser.userData.settings.coverSize, 'large');
    });

    test('ブラウザにも蔵書ファイルにも何もなければ、空の蔵書と、渡した日時を持つ空のユーザーデータを作る', async () => {
        const data = await readLegacyData(createSources({}, null), READ_AT);

        assert.deepEqual(data.library.books, []);
        assert.equal(data.userData.exportDate, '2026-12-01T00:00:00.000Z');
        assert.deepEqual(data.userData.bookshelves, []);
    });

    test('ブラウザのユーザーデータにない項目（本棚、メモ、並び順、シリーズ設定）は、空として補う', async () => {
        const sources = createSources({ library: STORED_LIBRARY, userData: { settings: {} } }, null);

        const data = await readLegacyData(sources, READ_AT);

        assert.deepEqual(data.userData, { settings: {}, bookshelves: [], notes: {}, bookOrder: {}, seriesOverrides: {} });
    });

    test('確かめ済みの ID は、ブラウザに残っていた値（なければ null）をそのまま返す', async () => {
        const withIds = await readLegacyData(createSources({ knownKindleBookIds: ['K1'] }, null), READ_AT);
        const withoutIds = await readLegacyData(createSources({}, null), READ_AT);

        assert.deepEqual(withIds.knownKindleBookIds, ['K1']);
        assert.equal(withoutIds.knownKindleBookIds, null);
    });

    test('ブラウザのユーザーデータの形が不正なら InvalidUserDataError で拒否する', async () => {
        const sources = createSources({ library: STORED_LIBRARY, userData: { notes: [] } }, null);

        await assert.rejects(readLegacyData(sources, READ_AT), InvalidUserDataError);
    });
});

describe('importLegacyData', () => {
    test('組み立てたデータを、指定した置き換えの設定で取り込み、取り込んだデータを返す', async () => {
        const sources = createSources({ library: STORED_LIBRARY, userData: STORED_USER_DATA, knownKindleBookIds: ['K1'] }, null);

        const data = await importLegacyData(sources, READ_AT, { replaceExisting: true });

        assert.deepEqual(sources.imported, [{ data, options: { replaceExisting: true } }]);
        assert.deepEqual(data.knownKindleBookIds, ['K1']);
    });

    test('ブラウザにデータがあったなら、取り込み済みの印が付く', async () => {
        const sources = createSources({ library: STORED_LIBRARY }, null);

        await importLegacyData(sources, READ_AT, { replaceExisting: false });

        assert.deepEqual(sources.markedAt, [READ_AT]);
    });

    test('印は、取り込みより先に付ける（取り込めたのに印がない状態を作らない）', async () => {
        const sources = createSources({ library: STORED_LIBRARY }, null);

        await importLegacyData(sources, READ_AT, { replaceExisting: false });

        assert.deepEqual(sources.events, ['mark', 'import']);
    });

    test('印を付けられなかったら、その例外で拒否し、何も取り込まない', async () => {
        const sources = createSources({ library: STORED_LIBRARY }, null);
        const markError = new Error('印を書けません');
        sources.legacyStorage.markImported = () => {
            throw markError;
        };

        await assert.rejects(importLegacyData(sources, READ_AT, { replaceExisting: false }), error => error === markError);

        assert.deepEqual(sources.imported, []);
    });

    test('確かめ済みの ID だけがブラウザに残っているなら、それも取り込み、印は付けない', async () => {
        const sources = createSources({ knownKindleBookIds: ['K1'] }, LIBRARY_FILE);

        const data = await importLegacyData(sources, READ_AT, { replaceExisting: false });

        assert.deepEqual(data.knownKindleBookIds, ['K1']);
        assert.deepEqual(sources.markedAt, []);
    });

    test('ブラウザにデータがなかったなら、ブラウザに何も書かない', async () => {
        const sources = createSources({}, LIBRARY_FILE);

        await importLegacyData(sources, READ_AT, { replaceExisting: false });

        assert.deepEqual(sources.markedAt, []);
    });

    test('取り込めなかったら、その例外で拒否し、取り込み済みの印を残さない（R-移行-3）', async () => {
        const sources = createSources({ library: STORED_LIBRARY }, null);
        const importError = new Error('取り込めません');
        sources.repository.importData = async () => {
            throw importError;
        };

        await assert.rejects(importLegacyData(sources, READ_AT, { replaceExisting: false }), error => error === importError);

        assert.deepEqual(sources.markedAt, []);
    });

    test('置き換えるときは、蔵書ファイルを読まず、ブラウザに残っているデータだけを取り込む', async () => {
        const sources = createSources({ library: STORED_LIBRARY, userData: STORED_USER_DATA }, LIBRARY_FILE);

        const data = await importLegacyData(sources, READ_AT, { replaceExisting: true });

        assert.deepEqual(sources.fetchOptions, []);
        assert.deepEqual(data.library.books.map(book => book.bookId), ['A']);
        assert.deepEqual(data.userData.notes, STORED_USER_DATA.notes);
    });

    for (const [name, legacy] of [
        ['蔵書だけ', { library: STORED_LIBRARY }],
        ['ユーザーデータだけ', { userData: STORED_USER_DATA }],
        ['確かめ済みの ID だけ', { knownKindleBookIds: ['K1'] }]
    ]) {
        test(`置き換えるときに、ブラウザに${name}が残っているなら、蔵書ファイルで補わずに拒否し、何も取り込まず、印も付けない`, async () => {
            const sources = createSources(legacy, LIBRARY_FILE);

            await assert.rejects(importLegacyData(sources, READ_AT, { replaceExisting: true }), IncompleteLegacyDataError);

            assert.deepEqual(sources.imported, []);
            assert.deepEqual(sources.markedAt, []);
            assert.deepEqual(sources.fetchOptions, []);
        });
    }

    for (const replaceExisting of [false, true]) {
        const label = replaceExisting ? '置き換えるとき' : '最初の取り込みのとき';

        test(`${label}、設定の値が不正なら、取り込む前に拒否し、何も取り込まず、印も付けない（R-移行-3）`, async () => {
            const userData = { ...STORED_USER_DATA, settings: { coverSize: 'huge' } };
            const sources = createSources({ library: STORED_LIBRARY, userData }, null);

            await assert.rejects(importLegacyData(sources, READ_AT, { replaceExisting }), InvalidSettingsError);

            assert.deepEqual(sources.imported, []);
            assert.deepEqual(sources.markedAt, []);
        });

        test(`${label}、手動のシリーズ設定の形が不正なら、取り込む前に拒否し、何も取り込まず、印も付けない（R-移行-3）`, async () => {
            const userData = { ...STORED_USER_DATA, seriesOverrides: { A: '形が違う' } };
            const sources = createSources({ library: STORED_LIBRARY, userData }, null);

            await assert.rejects(importLegacyData(sources, READ_AT, { replaceExisting }), InvalidSeriesOverrideError);

            assert.deepEqual(sources.imported, []);
            assert.deepEqual(sources.markedAt, []);
        });
    }

    test('不正な設定の値を、設定ファイルが正しい値で上書きするなら、起動できるので取り込む', async () => {
        const userData = { ...STORED_USER_DATA, settings: { coverSize: 'huge' } };
        const sources = createSources({ library: STORED_LIBRARY, userData }, null, { coverSize: 'small' });

        await importLegacyData(sources, READ_AT, { replaceExisting: false });

        assert.equal(sources.imported.length, 1);
    });

    test('ブラウザのデータを読めなかったら、何も取り込まない', async () => {
        const sources = createSources({ library: STORED_LIBRARY, userData: { notes: [] } }, null);

        await assert.rejects(importLegacyData(sources, READ_AT, { replaceExisting: false }), InvalidUserDataError);

        assert.deepEqual(sources.imported, []);
    });
});

describe('importLegacyData: 同じブラウザの 2 つのタブが、同時に最初の取り込みをしたとき', () => {
    /**
     * ブラウザのデータ（印を含む）と保存先を共有する 2 つのタブで、最初の取り込みを並べて流す。
     * 保存先は、サーバーと同じく、先に届いた取り込みだけを受け付け、後から届いた取り込みを断る。
     * @returns {Promise<{sources: ReturnType<typeof createSources>, results: PromiseSettledResult<Object>[], rejection: Error}>}
     *     results は 2 つのタブの取り込みの結果。rejection は、保存先が断るときに投げた例外
     */
    async function importFromTwoTabsAtOnce() {
        const sources = createSources({ library: STORED_LIBRARY, userData: STORED_USER_DATA }, null);
        const rejection = new StoredDataWriteError('データベースは、すでに取り込み済みです');
        const acceptImport = sources.repository.importData;
        sources.repository.importData = async (data, options) => {
            if (sources.imported.length > 0) {
                throw rejection;
            }
            await acceptImport(data, options);
        };
        const results = await Promise.allSettled([
            importLegacyData(sources, READ_AT, { replaceExisting: false }),
            importLegacyData(sources, READ_AT, { replaceExisting: false })
        ]);
        return { sources, results, rejection };
    }

    test('片方だけが取り込み、もう片方は保存先の例外で拒否する。取り込まれるデータは 1 回分だけである', async () => {
        const { sources, results, rejection } = await importFromTwoTabsAtOnce();

        assert.deepEqual(results.map(result => result.status).sort(), ['fulfilled', 'rejected']);
        assert.equal(results.find(result => result.status === 'rejected').reason, rejection);
        assert.equal(sources.imported.length, 1);
    });

    // 断られた側は、保存先の中身が自分のデータと同じかを確かめられないので、自分が付けた印を消す。印は 2 つのタブで共有なので、
    // 取り込めた側の印も消える。黙って取り込み済みにするより、次に開いたときに知らせを出して、利用者に選ばせる側に倒している
    test('断られた側が印を消すので、取り込めた側の印も残らず、次に開くと知らせが出る状態になる（黙って取り込み済みにせず、利用者に選ばせる）', async () => {
        const { sources } = await importFromTwoTabsAtOnce();

        assert.deepEqual(sources.markedAt, []);
        assert.equal(sources.legacyStorage.hasUnimportedData(), true);
    });
});
