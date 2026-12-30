import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { LibrarySession, SnapshotListenerError, openLibrarySession } from '../js/usecases/library-session.js';
import { applyLibraryFile, clearAllLibraryData, createLibraryFileData } from '../js/usecases/transfer-library.js';
import { createLibrary } from '../js/domain/library.js';
import { parseLibraryFile } from '../js/domain/library-file.js';
import { InvalidSeriesOverrideError } from '../js/domain/series.js';
import {
    BookNotFoundError, BookshelfNotFoundError, DuplicateBookError, InvalidSettingsError, InvalidUserDataError
} from '../js/domain/errors.js';

const OPENED_AT = new Date('2026-12-01T00:00:00.000Z');
const BOOK_A = Object.freeze({ bookId: 'A', title: '本 A', authors: '著者', source: 'kindle_import' });
const BOOK_B = Object.freeze({ bookId: 'B', title: '本 B', authors: '著者', source: 'manual_add' });
const SETTINGS = Object.freeze({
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

/** 本 A・B と、本 A のメモ・本棚・並び順・シリーズ設定を持つ、最初の状態 */
function createSnapshot() {
    return {
        library: createLibrary([BOOK_A, BOOK_B], null),
        userData: {
            exportDate: '2026-11-01T00:00:00.000Z',
            bookshelves: [{ id: 'shelf1', name: '棚', books: ['A'] }],
            notes: { A: { memo: 'メモ' } },
            settings: { ...SETTINGS },
            bookOrder: { all: ['B', 'A'] },
            seriesOverrides: { A: { excluded: true } },
            stats: { totalBooks: 2, notesCount: 1 },
            version: '2.0'
        }
    };
}

/**
 * 保存先の代わりに使う、保存された状態と、取り込まれたデータを覚えておくだけの保存先を作る。
 * @param {{library: Object, userData: Object}|null} stored - loadOrNull が返す、保存済みのデータ。まだ何も取り込んでいなければ null
 */
function createRepository(stored = null) {
    const repository = {
        saved: [],
        imported: [],
        failNextSave: false,
        loadOrNull: async () => stored,
        save: async snapshot => {
            if (repository.failNextSave) {
                repository.failNextSave = false;
                throw new Error('保存できません');
            }
            repository.saved.push(snapshot);
        },
        importData: async (data, options) => {
            repository.imported.push({ data, options });
        }
    };
    return repository;
}

/** 最初の状態を持つセッションと、その保存先を作る */
function createSession() {
    const repository = createRepository();
    return { repository, session: new LibrarySession(repository, createSnapshot()) };
}

describe('LibrarySession: 状態の持ち方', () => {
    test('状態は書き換えられず、書き換えようとすると例外になる', () => {
        const { session } = createSession();

        assert.throws(() => { session.userData.notes.A.memo = '直接書いた'; }, TypeError);
        assert.throws(() => { session.books.push(BOOK_A); }, TypeError);
    });

    test('操作すると、新しい状態を保存してから入れ替える', async () => {
        const { session, repository } = createSession();

        await session.setMemo('B', '読んだ');

        assert.deepEqual(session.userData.notes.B, { memo: '読んだ' });
        assert.equal(repository.saved.length, 1);
        assert.equal(repository.saved[0], session.snapshot);
    });

    test('保存に失敗したら、その例外で拒否し、状態を変えず、購読者にも知らせない', async () => {
        const { session, repository } = createSession();
        const calls = [];
        session.subscribe(snapshot => calls.push(snapshot));
        repository.failNextSave = true;

        await assert.rejects(session.setMemo('A', '新しいメモ'), /保存できません/);

        assert.equal(session.userData.notes.A.memo, 'メモ');
        assert.deepEqual(calls, []);
    });

    test('前の操作が失敗しても、次の操作は行われる', async () => {
        const { session, repository } = createSession();
        repository.failNextSave = true;
        const failed = session.setMemo('A', '失敗する');

        const succeeded = session.setMemo('B', '成功する');

        await assert.rejects(failed);
        await succeeded;
        assert.deepEqual(session.userData.notes, { A: { memo: 'メモ' }, B: { memo: '成功する' } });
    });

    test('続けて操作すると、前の操作の結果の上に、呼んだ順に重ねて保存する', async () => {
        const { session, repository } = createSession();

        await Promise.all([session.setMemo('A', '1 回目'), session.setMemo('B', 'B のメモ'), session.setMemo('A', '2 回目')]);

        assert.deepEqual(repository.saved.map(snapshot => snapshot.userData.notes), [
            { A: { memo: '1 回目' } },
            { A: { memo: '1 回目' }, B: { memo: 'B のメモ' } },
            { A: { memo: '2 回目' }, B: { memo: 'B のメモ' } }
        ]);
    });

    test('購読者には、新しい状態と直前の状態を渡す。登録を外すと呼ばれなくなる', async () => {
        const { session } = createSession();
        const before = session.snapshot;
        const calls = [];
        const unsubscribe = session.subscribe((snapshot, previous) => calls.push([snapshot, previous]));

        await session.setMemo('A', '1 回目');
        unsubscribe();
        await session.setMemo('A', '2 回目');

        assert.equal(calls.length, 1);
        assert.equal(calls[0][0].userData.notes.A.memo, '1 回目');
        assert.equal(calls[0][1], before);
    });

    test('購読者が例外を投げても、状態は入れ替え、残りの購読者にも知らせてから、SnapshotListenerError で拒否する', async () => {
        const { session, repository } = createSession();
        const notified = [];
        session.subscribe(() => { throw new Error('描けません'); });
        session.subscribe(snapshot => notified.push(snapshot));

        await assert.rejects(session.setMemo('A', '新しいメモ'), error =>
            error instanceof SnapshotListenerError && error.message.includes('描けません'));

        assert.equal(session.userData.notes.A.memo, '新しいメモ');
        assert.equal(repository.saved.length, 1);
        assert.equal(notified.length, 1);
    });

    test('ユーザーデータだけを変える操作は、蔵書のオブジェクトを同じまま保つ', async () => {
        const { session } = createSession();
        const libraryBefore = session.library;

        await session.setMemo('A', '新しいメモ');

        assert.equal(session.library, libraryBefore);
    });
});

describe('LibrarySession: 本の操作', () => {
    test('addBooks は、本を足して冊数を数え直す', async () => {
        const { session } = createSession();

        await session.addBooks([{ bookId: 'C', source: 'manual_add' }], null);

        assert.deepEqual(session.books.map(book => book.bookId), ['A', 'B', 'C']);
        assert.equal(session.library.metadata.totalBooks, 3);
    });

    test('addBooks は、ID が重なる本があれば DuplicateBookError で拒否し、1 冊も足さない', async () => {
        const { session } = createSession();

        await assert.rejects(session.addBooks([{ bookId: 'C' }, { bookId: 'A' }], null), DuplicateBookError);

        assert.equal(session.books.length, 2);
    });

    test('deleteBook は、本を消し、メモ・本棚・並び順・シリーズ設定からも消す', async () => {
        const { session } = createSession();

        await session.deleteBook('A');

        assert.deepEqual(session.books, [BOOK_B]);
        const { notes, bookshelves, bookOrder, seriesOverrides } = session.userData;
        assert.deepEqual({ notes, books: bookshelves[0].books, bookOrder, seriesOverrides }, {
            notes: {}, books: [], bookOrder: { all: ['B'] }, seriesOverrides: {}
        });
    });

    test('deleteBook は、蔵書にない本なら BookNotFoundError で拒否する', async () => {
        const { session } = createSession();

        await assert.rejects(session.deleteBook('NONE'), BookNotFoundError);
    });

    test('updateBook で本の ID を変えると、メモ・本棚・並び順・シリーズ設定が新しい ID に付け替わる', async () => {
        const { session } = createSession();

        await session.updateBook('A', { bookId: 'A2', title: '新しい題' });

        assert.deepEqual(session.books[0], { ...BOOK_A, bookId: 'A2', title: '新しい題' });
        const { notes, bookshelves, bookOrder, seriesOverrides } = session.userData;
        assert.deepEqual({ notes, books: bookshelves[0].books, bookOrder, seriesOverrides }, {
            notes: { A2: { memo: 'メモ' } },
            books: ['A2'],
            bookOrder: { all: ['B', 'A2'] },
            seriesOverrides: { A2: { excluded: true } }
        });
    });

    test('updateBook で本の ID を変えなければ、ユーザーデータのオブジェクトを同じまま保つ', async () => {
        const { session } = createSession();
        const userDataBefore = session.userData;

        await session.updateBook('A', { title: '新しい題' });

        assert.equal(session.userData, userDataBefore);
    });

    test('updateBook は、変えた後の ID がほかの本と重なれば DuplicateBookError で拒否し、何も変えない', async () => {
        const { session } = createSession();
        const before = session.snapshot;

        await assert.rejects(session.updateBook('A', { bookId: 'B' }), DuplicateBookError);

        assert.equal(session.snapshot, before);
    });
});

describe('LibrarySession: ユーザーデータの操作', () => {
    test('本棚を足し、書き換え、本を足し、本を外し、動かし、消せる', async () => {
        const { session } = createSession();

        await session.addBookshelf({ id: 'shelf2', name: '棚 2', books: [] });
        await session.updateBookshelf('shelf2', { name: '新しい名前' });
        await session.addBooksToBookshelf('shelf2', ['A', 'B']);
        await session.removeBooksFromBookshelf('shelf2', ['A']);
        await session.moveBookshelf('shelf2', 'shelf1');
        await session.removeBookshelf('shelf1');

        assert.deepEqual(session.userData.bookshelves, [{ id: 'shelf2', name: '新しい名前', books: ['B'] }]);
    });

    test('本棚の操作は、本棚がなければ BookshelfNotFoundError で拒否する', async () => {
        const { session } = createSession();

        await assert.rejects(session.updateBookshelf('none', {}), BookshelfNotFoundError);
    });

    test('setBookOrder は、本棚の並び順を書き換える', async () => {
        const { session } = createSession();

        await session.setBookOrder('shelf1', ['A']);

        assert.deepEqual(session.userData.bookOrder, { all: ['B', 'A'], shelf1: ['A'] });
    });

    test('setSeriesOverrides は、手動のシリーズ設定をまるごと入れ替える', async () => {
        const { session } = createSession();
        const seriesOverrides = { B: { seriesName: '物語', volumeNumber: 2 } };

        await session.setSeriesOverrides(seriesOverrides);

        assert.deepEqual(session.userData.seriesOverrides, seriesOverrides);
    });

    test('setSeriesOverrides は、設定が正しい形でなければ InvalidSeriesOverrideError で拒否し、保存しない', async () => {
        const { session, repository } = createSession();

        await assert.rejects(session.setSeriesOverrides({ B: { seriesName: '' } }), InvalidSeriesOverrideError);

        assert.deepEqual(repository.saved, []);
    });

    test('updateSettings は、渡した項目だけを書き換え、値をスキーマの形にそろえる', async () => {
        const { session } = createSession();

        await session.updateSettings({ booksPerPage: '25' });

        assert.deepEqual(session.userData.settings, { ...SETTINGS, booksPerPage: 25 });
    });

    test('updateSettings は、取りうる値でなければ InvalidSettingsError で拒否し、保存しない', async () => {
        const { session, repository } = createSession();

        await assert.rejects(session.updateSettings({ coverSize: 'huge' }), InvalidSettingsError);

        assert.deepEqual(repository.saved, []);
    });
});

describe('openLibrarySession', () => {
    const STORED_LIBRARY = createLibrary([BOOK_A], null);
    const STORED_USER_DATA = Object.freeze({ notes: { A: { memo: '保存済み' } }, settings: { coverSize: 'large' } });
    const LEGACY_LIBRARY = createLibrary([BOOK_B], null);
    const LIBRARY_FILE = parseLibraryFile({
        books: { F: { title: 'ファイルの本', memo: 'ファイルのメモ' } },
        settings: { coverSize: 'small' }
    });

    /**
     * 読み込み元を作る。蔵書ファイルを読んだ回数を fetchCount に、ブラウザのデータを読んだ回数を legacyLoadCount に数える。
     * @param {{library: Object, userData: Object}|null} stored - 保存先のデータ。まだ何も取り込んでいなければ null
     * @param {{legacy?: Object, libraryFile?: Object|null, config?: Object}} [others] - legacy は、ブラウザに残っているデータ
     */
    function createSources(stored, { legacy = {}, libraryFile = null, config = {} } = {}) {
        const legacyData = { library: null, userData: null, knownKindleBookIds: null, ...legacy };
        const hasLegacyData = legacyData.library !== null || legacyData.userData !== null;
        const sources = {
            fetchCount: 0,
            legacyLoadCount: 0,
            markedAt: [],
            repository: createRepository(stored),
            legacyStorage: {
                load: () => {
                    sources.legacyLoadCount += 1;
                    return legacyData;
                },
                hasUnimportedData: () => hasLegacyData && sources.markedAt.length === 0,
                markImported: markedAt => {
                    sources.markedAt.push(markedAt);
                },
                unmarkImported: () => {
                    sources.markedAt.length = 0;
                }
            },
            fetchLibraryFileOrNull: async () => {
                sources.fetchCount += 1;
                return libraryFile;
            },
            fetchConfig: async () => config
        };
        return sources;
    }

    test('保存先が取り込み済みなら、ブラウザのデータも蔵書ファイルも読まずに、保存先のデータで始める', async () => {
        const sources = createSources(
            { library: STORED_LIBRARY, userData: STORED_USER_DATA },
            { legacy: { library: LEGACY_LIBRARY }, libraryFile: LIBRARY_FILE }
        );

        const session = await openLibrarySession(sources, OPENED_AT);

        assert.deepEqual(session.books, [BOOK_A]);
        assert.deepEqual(session.userData.notes, STORED_USER_DATA.notes);
        assert.equal(sources.fetchCount, 0);
        assert.equal(sources.legacyLoadCount, 0);
    });

    test('保存先が取り込み済みなら、保存先に何も書かず、ブラウザのデータに印も付けない', async () => {
        const sources = createSources(
            { library: STORED_LIBRARY, userData: STORED_USER_DATA }, { legacy: { library: LEGACY_LIBRARY } }
        );

        await openLibrarySession(sources, OPENED_AT);

        assert.deepEqual(sources.repository.saved, []);
        assert.deepEqual(sources.repository.imported, []);
        assert.deepEqual(sources.markedAt, []);
    });

    test('保存先がまだ何も取り込んでいなければ、ブラウザのデータを置き換えなしで取り込み、そのデータで始める（R-移行-1）', async () => {
        const legacy = { library: LEGACY_LIBRARY, userData: STORED_USER_DATA, knownKindleBookIds: ['K1'] };
        const sources = createSources(null, { legacy, libraryFile: LIBRARY_FILE });

        const session = await openLibrarySession(sources, OPENED_AT);

        assert.deepEqual(session.books, [BOOK_B]);
        assert.deepEqual(session.userData.notes, STORED_USER_DATA.notes);
        assert.equal(sources.repository.imported.length, 1);
        const [{ data, options }] = sources.repository.imported;
        assert.deepEqual(data.library, LEGACY_LIBRARY);
        assert.deepEqual(data.knownKindleBookIds, ['K1']);
        assert.deepEqual(options, { replaceExisting: false });
        assert.deepEqual(sources.markedAt, [OPENED_AT]);
    });

    test('保存先にもブラウザにも何もなければ、蔵書ファイルから取り込み、ブラウザには印を付けない', async () => {
        const sources = createSources(null, { libraryFile: LIBRARY_FILE });

        const session = await openLibrarySession(sources, OPENED_AT);

        assert.deepEqual(session.books.map(book => book.bookId), ['F']);
        assert.deepEqual(session.userData.notes, { F: { memo: 'ファイルのメモ' } });
        assert.deepEqual(sources.markedAt, []);
    });

    test('何もなく蔵書ファイルもなければ、空の蔵書と、開いた日時を持つ空のユーザーデータを取り込んで始める', async () => {
        const sources = createSources(null);

        const session = await openLibrarySession(sources, OPENED_AT);

        assert.deepEqual(session.books, []);
        assert.deepEqual(session.userData, {
            exportDate: '2026-12-01T00:00:00.000Z',
            bookshelves: [],
            notes: {},
            settings: SETTINGS,
            bookOrder: {},
            seriesOverrides: {},
            stats: { totalBooks: 0, notesCount: 0 },
            version: '2.0'
        });
        assert.equal(sources.repository.imported.length, 1);
    });

    test('取り込むデータの設定には、設定ファイルの値を重ねない', async () => {
        const sources = createSources(null, { legacy: { userData: STORED_USER_DATA }, config: { coverSize: 'small' } });

        const session = await openLibrarySession(sources, OPENED_AT);

        assert.deepEqual(sources.repository.imported[0].data.userData.settings, { coverSize: 'large' });
        assert.equal(session.userData.settings.coverSize, 'small');
    });

    test('取り込めなければ、その例外で拒否し、ブラウザのデータに印を付けない（R-移行-3）', async () => {
        const sources = createSources(null, { legacy: { library: LEGACY_LIBRARY } });
        const importError = new Error('取り込めません');
        sources.repository.importData = async () => {
            throw importError;
        };

        await assert.rejects(openLibrarySession(sources, OPENED_AT), error => error === importError);

        assert.deepEqual(sources.markedAt, []);
    });

    test('設定は、既定値、保存済みの設定、設定ファイルの順に重ね、後のものを優先する', async () => {
        const stored = { library: STORED_LIBRARY, userData: { settings: { coverSize: 'large', sortOrder: 'title' } } };
        const sources = createSources(stored, { config: { sortOrder: 'authors', affiliateId: 'tag-22' } });

        const session = await openLibrarySession(sources, OPENED_AT);

        assert.deepEqual(session.userData.settings, {
            ...SETTINGS, coverSize: 'large', sortOrder: 'authors', affiliateId: 'tag-22'
        });
    });

    test('設定ファイルの値が取りうる値でなければ InvalidSettingsError で拒否する', async () => {
        const sources = createSources({ library: STORED_LIBRARY, userData: {} }, { config: { coverSize: 'huge' } });

        await assert.rejects(openLibrarySession(sources, OPENED_AT), InvalidSettingsError);
    });

    test('保存されていたユーザーデータの形が不正なら InvalidUserDataError で拒否する', async () => {
        const sources = createSources({ library: STORED_LIBRARY, userData: { notes: [] } });

        await assert.rejects(openLibrarySession(sources, OPENED_AT), InvalidUserDataError);
    });
});

describe('transfer-library', () => {
    const EXPORTED_AT = new Date('2026-12-02T00:00:00.000Z');
    const CORRECTION = { day: null, finished: true, dismissed: false, updatedAt: '2027-01-03T02:10:00.000Z' };
    const ENTRY_ID = 'B0A:aaaaaaaa:bbbbbbbb';

    test('書き出して読み込むと、読書の履歴への、手での直しも元に戻る', async () => {
        const source = new LibrarySession(createRepository(), {
            ...createSnapshot(), userData: { ...createSnapshot().userData, readingCorrections: { [ENTRY_ID]: CORRECTION } }
        });
        const { session: target } = createSession();

        await applyLibraryFile(target, parseLibraryFile(JSON.parse(JSON.stringify(createLibraryFileData(source, EXPORTED_AT)))), OPENED_AT);

        assert.deepEqual(target.userData.readingCorrections, { [ENTRY_ID]: CORRECTION });
    });

    test('蔵書ファイルの直しの形が違えば、InvalidUserDataError で拒否し、状態も保存も変えない', async () => {
        const { session: source } = createSession();
        const fileData = { ...JSON.parse(JSON.stringify(createLibraryFileData(source, EXPORTED_AT))), readingCorrections: { [ENTRY_ID]: {} } };
        const { session: target, repository } = createSession();
        const before = target.userData;

        await assert.rejects(applyLibraryFile(target, parseLibraryFile(fileData), OPENED_AT), InvalidUserDataError);

        assert.equal(target.userData, before);
        assert.deepEqual(repository.saved, []);
    });

    test('全データのクリアで、読書の履歴への、手での直しも消える', async () => {
        const session = new LibrarySession(createRepository(), {
            ...createSnapshot(), userData: { ...createSnapshot().userData, readingCorrections: { [ENTRY_ID]: CORRECTION } }
        });

        await clearAllLibraryData(session);

        assert.deepEqual(session.userData.readingCorrections, {});
    });

    test('createLibraryFileData で書き出して applyLibraryFile で読み込むと、本・メモ・本棚・並び順・シリーズ設定が元に戻る', async () => {
        const { session: source } = createSession();
        const fileData = createLibraryFileData(source, EXPORTED_AT);
        const target = new LibrarySession(createRepository(), {
            library: createLibrary([], null),
            userData: { ...createSnapshot().userData, bookshelves: [], notes: {}, bookOrder: {}, seriesOverrides: {} }
        });

        await applyLibraryFile(target, parseLibraryFile(JSON.parse(JSON.stringify(fileData))), OPENED_AT);

        assert.deepEqual(target.books.map(book => book.bookId), ['A', 'B']);
        const { notes, bookshelves, bookOrder, seriesOverrides } = target.userData;
        const expected = source.userData;
        assert.deepEqual({ notes, bookshelves, bookOrder, seriesOverrides }, {
            notes: expected.notes,
            bookshelves: expected.bookshelves,
            bookOrder: expected.bookOrder,
            seriesOverrides: expected.seriesOverrides
        });
    });

    test('applyLibraryFile は、今の設定に、ファイルに書かれた設定を重ねる', async () => {
        const { session } = createSession();
        await session.updateSettings({ coverSize: 'large', affiliateId: 'tag-22' });

        await applyLibraryFile(session, parseLibraryFile({ books: {}, settings: { coverSize: 'small' } }), OPENED_AT);

        assert.deepEqual(session.userData.settings, { ...SETTINGS, coverSize: 'small', affiliateId: 'tag-22' });
    });

    test('applyLibraryFile は、ファイルのシリーズ設定が不正なら InvalidSeriesOverrideError で拒否し、状態を変えず、保存しない', async () => {
        const { session, repository } = createSession();
        const before = session.snapshot;
        const libraryFile = parseLibraryFile({ books: {}, seriesOverrides: { A: { seriesName: '' } } });

        await assert.rejects(applyLibraryFile(session, libraryFile, OPENED_AT), InvalidSeriesOverrideError);

        assert.equal(session.snapshot, before);
        assert.deepEqual(repository.saved, []);
    });

    test('clearAllLibraryData は、本と、本に付いていたデータをすべて消し、表示の設定は残す', async () => {
        const { session } = createSession();

        await clearAllLibraryData(session);

        assert.deepEqual(session.books, []);
        const { notes, bookshelves, bookOrder, seriesOverrides, settings } = session.userData;
        assert.deepEqual({ notes, bookshelves, bookOrder, seriesOverrides, settings }, {
            notes: {}, bookshelves: [], bookOrder: {}, seriesOverrides: {}, settings: SETTINGS
        });
    });
});
