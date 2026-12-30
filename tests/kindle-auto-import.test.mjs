import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { planKindleAutoImport } from '../js/domain/kindle-auto-import.js';
import { createLibrary } from '../js/domain/library.js';
import { StoredDataReadError, StoredDataWriteError } from '../js/adapters/errors.js';
import { KnownKindleBooksStore } from '../js/adapters/known-kindle-books-store.js';
import { autoImportKindleBooks } from '../js/usecases/import-books.js';
import { LibrarySession } from '../js/usecases/library-session.js';

const IMPORTED_AT = Date.UTC(2026, 11, 24);
const OLD_TIME = Date.UTC(2026, 0, 1);
const LIBRARY_NEWEST_TIME = Date.UTC(2026, 5, 1);
const NEW_TIME = Date.UTC(2026, 11, 1);

/**
 * Kindle の一覧にある形の本を作る。
 * @param {string} bookId
 * @param {number} acquiredTime
 */
function createKindleBook(bookId, acquiredTime) {
    return { bookId, title: `本 ${bookId}`, authors: '著者', acquiredTime, readStatus: 'UNKNOWN', productImage: '' };
}

/**
 * 蔵書にある、Kindle から取り込んだ本を作る。
 * @param {string} bookId
 * @param {number} acquiredTime
 */
function createLibraryBook(bookId, acquiredTime) {
    return { ...createKindleBook(bookId, acquiredTime), source: 'kindle_import', addedDate: OLD_TIME };
}

describe('planKindleAutoImport: 確かめ済みの本の ID を持っているとき', () => {
    test('確かめ済みでも蔵書にもない本だけを、一覧にある順に足す', () => {
        const kindleBooks = [createKindleBook('NEW2', NEW_TIME), createKindleBook('NEW1', NEW_TIME), createKindleBook('A', OLD_TIME)];

        const plan = planKindleAutoImport(kindleBooks, [createLibraryBook('A', OLD_TIME)], ['A']);

        assert.deepEqual(plan.booksToAdd.map(book => book.bookId), ['NEW2', 'NEW1']);
    });

    test('確かめ済みの本は、蔵書になくても足さない（消した本を戻さない）', () => {
        const plan = planKindleAutoImport([createKindleBook('DELETED', NEW_TIME)], [], ['DELETED']);

        assert.deepEqual(plan.booksToAdd, []);
    });

    test('確かめ済みでなくても、蔵書にある本は足さない', () => {
        const plan = planKindleAutoImport([createKindleBook('A', OLD_TIME)], [createLibraryBook('A', OLD_TIME)], []);

        assert.deepEqual(plan.booksToAdd, []);
        assert.deepEqual(plan.knownBookIds, ['A']);
    });

    test('購入日が蔵書のどの本より前でも、確かめ済みでなければ足す', () => {
        const plan = planKindleAutoImport(
            [createKindleBook('OLD', OLD_TIME)], [createLibraryBook('A', LIBRARY_NEWEST_TIME)], ['A']
        );

        assert.deepEqual(plan.booksToAdd.map(book => book.bookId), ['OLD']);
    });

    test('一覧の本の ID を、確かめ済みの ID に足す。一覧から消えた本の ID も残す', () => {
        const plan = planKindleAutoImport([createKindleBook('NEW', NEW_TIME)], [], ['GONE']);

        assert.deepEqual(plan.knownBookIds, ['GONE', 'NEW']);
    });

    test('新しく覚える ID がなければ、渡した配列をそのまま返す', () => {
        const knownBookIds = ['A', 'B'];

        const plan = planKindleAutoImport([createKindleBook('A', OLD_TIME)], [], knownBookIds);

        assert.equal(plan.knownBookIds, knownBookIds);
    });

    test('一覧に同じ ID の本が重なっていたら、1 冊だけ足す', () => {
        const plan = planKindleAutoImport([createKindleBook('NEW', NEW_TIME), createKindleBook('NEW', NEW_TIME)], [], []);

        assert.deepEqual(plan.booksToAdd.map(book => book.bookId), ['NEW']);
        assert.deepEqual(plan.knownBookIds, ['NEW']);
    });
});

describe('planKindleAutoImport: 初めて自動で取り込むとき（確かめ済みの ID が null）', () => {
    test('蔵書にある Kindle の本のどれよりも後に買った本だけを足す', () => {
        const kindleBooks = [
            createKindleBook('NEW', NEW_TIME), createKindleBook('A', LIBRARY_NEWEST_TIME), createKindleBook('SKIPPED', OLD_TIME)
        ];
        const libraryBooks = [createLibraryBook('A', LIBRARY_NEWEST_TIME), createLibraryBook('B', OLD_TIME)];

        const plan = planKindleAutoImport(kindleBooks, libraryBooks, null);

        assert.deepEqual(plan.booksToAdd.map(book => book.bookId), ['NEW']);
    });

    test('足さなかった本も含めて、一覧の本をすべて確かめ済みにする', () => {
        const kindleBooks = [createKindleBook('NEW', NEW_TIME), createKindleBook('SKIPPED', OLD_TIME)];

        const plan = planKindleAutoImport(kindleBooks, [createLibraryBook('A', LIBRARY_NEWEST_TIME)], null);

        assert.deepEqual(plan.knownBookIds, ['NEW', 'SKIPPED']);
    });

    test('蔵書に Kindle の本がなければ、一覧の本をすべて足す', () => {
        const manualBook = { ...createLibraryBook('M', NEW_TIME), source: 'manual_add' };

        const plan = planKindleAutoImport([createKindleBook('X', OLD_TIME), createKindleBook('Y', NEW_TIME)], [manualBook], null);

        assert.deepEqual(plan.booksToAdd.map(book => book.bookId), ['X', 'Y']);
    });

    test('蔵書の Kindle の本のうち、いちばん新しい本と同じ日時に買った本は足さない', () => {
        const plan = planKindleAutoImport(
            [createKindleBook('SAME_TIME', LIBRARY_NEWEST_TIME)], [createLibraryBook('A', LIBRARY_NEWEST_TIME)], null
        );

        assert.deepEqual(plan.booksToAdd, []);
    });

    test('蔵書に Kindle の本はあるが、どれも購入日を持たなければ、比べられないので 1 冊も足さず、一覧の本を確かめ済みにする', () => {
        const withoutTime = { ...createLibraryBook('A', OLD_TIME), acquiredTime: undefined };

        const plan = planKindleAutoImport([createKindleBook('X', NEW_TIME)], [withoutTime], null);

        assert.deepEqual(plan.booksToAdd, []);
        assert.deepEqual(plan.knownBookIds, ['X']);
    });

    test('購入日が数でない本は、蔵書の本と比べられないので足さない', () => {
        const withoutTime = { ...createKindleBook('NO_TIME', NEW_TIME), acquiredTime: undefined };

        const plan = planKindleAutoImport([withoutTime], [createLibraryBook('A', LIBRARY_NEWEST_TIME)], null);

        assert.deepEqual(plan.booksToAdd, []);
    });

    test('一覧が空なら、何も確かめていないので、確かめ済みの ID を null のままにする', () => {
        const plan = planKindleAutoImport([], [createLibraryBook('A', LIBRARY_NEWEST_TIME)], null);

        assert.equal(plan.knownBookIds, null);
    });

    test('空の一覧の次に、古い本を含む一覧を確かめても、初めての扱いのままなので、古い本を足さない', () => {
        const libraryBooks = [createLibraryBook('A', LIBRARY_NEWEST_TIME)];
        const afterEmptyList = planKindleAutoImport([], libraryBooks, null);

        const plan = planKindleAutoImport(
            [createKindleBook('A', LIBRARY_NEWEST_TIME), createKindleBook('OLD', OLD_TIME)], libraryBooks, afterEmptyList.knownBookIds
        );

        assert.deepEqual(plan.booksToAdd, []);
    });
});

/**
 * 保存された状態を覚えておくだけの保存先につないだセッションと、確かめ済みの ID を覚えておくだけの保存先を作る。
 * @param {Object[]} libraryBooks - 蔵書の本
 * @param {string[]|null} knownBookIdsOrNull - 保存されている、確かめ済みの ID。まだ保存していなければ null
 */
function createStores(libraryBooks, knownBookIdsOrNull) {
    const repository = { saved: [], save: async (snapshot, previous) => {
        repository.saved.push({ snapshot, previous });
    } };
    const userData = { notes: { A: { memo: 'メモ' } }, bookshelves: [{ id: 'shelf', books: ['A'] }] };
    const session = new LibrarySession(repository, { library: createLibrary(libraryBooks, null), userData });
    const knownBooksStore = { saved: [], loadOrNull: async () => knownBookIdsOrNull, save: async bookIds => {
        knownBooksStore.saved.push(bookIds);
    } };
    return { session, knownBooksStore, repository };
}

describe('autoImportKindleBooks', () => {
    test('新しい本を、Kindle から取り込んだ本として蔵書に足し、足した本を返す', async () => {
        const stores = createStores([createLibraryBook('A', OLD_TIME)], ['A']);

        const { addedBooks } = await autoImportKindleBooks(stores, [createKindleBook('NEW', NEW_TIME)], IMPORTED_AT);

        assert.deepEqual(addedBooks.map(book => book.bookId), ['NEW']);
        const added = stores.session.books.find(book => book.bookId === 'NEW');
        assert.equal(added.source, 'kindle_import');
        assert.equal(added.addedDate, IMPORTED_AT);
        assert.equal(stores.session.library.metadata.lastImportDate, IMPORTED_AT);
    });

    test('一覧の本を、確かめ済みとして保存する', async () => {
        const stores = createStores([], ['A']);

        await autoImportKindleBooks(stores, [createKindleBook('NEW', NEW_TIME)], IMPORTED_AT);

        assert.deepEqual(stores.knownBooksStore.saved, [['A', 'NEW']]);
    });

    test('前からある本は、一覧の題名や読書の状態が違っていても変えない。ユーザーデータも変えない', async () => {
        const libraryBook = createLibraryBook('A', OLD_TIME);
        const stores = createStores([libraryBook], ['A']);
        const userDataBefore = stores.session.userData;
        const listedBook = { ...createKindleBook('A', OLD_TIME), title: '一覧では違う題名', readStatus: 'READ' };

        await autoImportKindleBooks(stores, [listedBook, createKindleBook('NEW', NEW_TIME)], IMPORTED_AT);

        assert.deepEqual(stores.session.books.find(book => book.bookId === 'A'), libraryBook);
        assert.equal(stores.session.userData, userDataBefore);
    });

    test('足す本も新しく覚える本もなければ、蔵書もユーザーデータも確かめ済みの ID も保存しない', async () => {
        const stores = createStores([createLibraryBook('A', OLD_TIME)], ['A']);

        const { addedBooks } = await autoImportKindleBooks(stores, [createKindleBook('A', OLD_TIME)], IMPORTED_AT);

        assert.deepEqual(addedBooks, []);
        assert.equal(stores.repository.saved.every(({ snapshot, previous }) =>
            snapshot.library === previous.library && snapshot.userData === previous.userData), true);
        assert.deepEqual(stores.knownBooksStore.saved, []);
    });

    test('足す本がなく、新しく覚える本があるときは、確かめ済みの ID だけを保存し、蔵書とユーザーデータは保存しない', async () => {
        const stores = createStores([createLibraryBook('A', LIBRARY_NEWEST_TIME)], null);

        await autoImportKindleBooks(stores, [createKindleBook('SKIPPED', OLD_TIME)], IMPORTED_AT);

        assert.equal(stores.repository.saved.every(({ snapshot, previous }) =>
            snapshot.library === previous.library && snapshot.userData === previous.userData), true);
        assert.deepEqual(stores.knownBooksStore.saved, [['SKIPPED']]);
    });

    test('蔵書を保存できなかったら、確かめ済みの ID を保存しない（足せなかった本を、次の起動でもう一度足す）', async () => {
        const stores = createStores([], ['A']);
        stores.repository.save = async () => {
            throw new StoredDataWriteError('保存できませんでした');
        };

        await assert.rejects(
            autoImportKindleBooks(stores, [createKindleBook('NEW', NEW_TIME)], IMPORTED_AT), StoredDataWriteError
        );

        assert.deepEqual(stores.knownBooksStore.saved, []);
    });

    test('確かめ済みの ID を読めなかったら、その例外で拒否し、蔵書も確かめ済みの ID も保存しない（まだ保存していないとみなすと、利用者が消した本が戻る）', async () => {
        const stores = createStores([createLibraryBook('A', OLD_TIME)], ['A', 'DELETED']);
        const readError = new StoredDataReadError('読めませんでした');
        stores.knownBooksStore.loadOrNull = async () => {
            throw readError;
        };

        // DELETED は、確かめ済みの ID を null とみなすと、蔵書のどの本より後に買った新しい本として足される
        await assert.rejects(
            autoImportKindleBooks(stores, [createKindleBook('DELETED', NEW_TIME)], IMPORTED_AT), error => error === readError
        );

        assert.deepEqual(stores.session.books.map(book => book.bookId), ['A']);
        assert.deepEqual(stores.repository.saved, []);
        assert.deepEqual(stores.knownBooksStore.saved, []);
    });

    test('蔵書を保存した後で、確かめ済みの ID を保存できなかったら、その例外で拒否する（足した本は蔵書に残る）', async () => {
        const stores = createStores([createLibraryBook('A', OLD_TIME)], ['A']);
        const writeError = new StoredDataWriteError('保存できませんでした');
        stores.knownBooksStore.save = async () => {
            throw writeError;
        };

        await assert.rejects(
            autoImportKindleBooks(stores, [createKindleBook('NEW', NEW_TIME)], IMPORTED_AT), error => error === writeError
        );

        assert.deepEqual(stores.session.books.map(book => book.bookId), ['A', 'NEW']);
    });

    test('確かめ済みの ID を保存できなかった後で、もう一度実行すると、本を重ねて足さず、確かめ済みの ID を保存する', async () => {
        const stores = createStores([createLibraryBook('A', OLD_TIME)], ['A']);
        const kindleBooks = [createKindleBook('NEW', NEW_TIME)];
        const saveKnownBookIds = stores.knownBooksStore.save;
        stores.knownBooksStore.save = async () => {
            throw new StoredDataWriteError('保存できませんでした');
        };
        await assert.rejects(autoImportKindleBooks(stores, kindleBooks, IMPORTED_AT), StoredDataWriteError);
        stores.knownBooksStore.save = saveKnownBookIds;

        const { addedBooks } = await autoImportKindleBooks(stores, kindleBooks, IMPORTED_AT);

        assert.deepEqual(addedBooks, []);
        assert.deepEqual(stores.session.books.map(book => book.bookId), ['A', 'NEW']);
        assert.deepEqual(stores.knownBooksStore.saved, [['A', 'NEW']]);
    });

    test('順番を待っていた変更が先に足した本は、重ねて足さない', async () => {
        const stores = createStores([], []);
        const queued = stores.session.addBooks([createLibraryBook('NEW', NEW_TIME)], null);

        const { addedBooks } = await autoImportKindleBooks(stores, [createKindleBook('NEW', NEW_TIME)], IMPORTED_AT);
        await queued;

        assert.deepEqual(addedBooks, []);
        assert.equal(stores.session.books.length, 1);
    });
});

describe('Amazon が漫画としているかの値を、蔵書の本に写す（R-決まり-9）', () => {
    test('planKindleAutoImport は、蔵書にもうある本のうち、一覧の値と違う本を、蔵書の順に選ぶ', () => {
        const libraryBooks = [
            createLibraryBook('NO_VALUE', OLD_TIME),
            { ...createLibraryBook('SAME', OLD_TIME), mangaOrComic: true },
            { ...createLibraryBook('CHANGED', OLD_TIME), mangaOrComic: true },
            { ...createLibraryBook('NOT_LISTED_VALUE', OLD_TIME), mangaOrComic: true }
        ];
        const kindleBooks = [
            { ...createKindleBook('CHANGED', OLD_TIME), mangaOrComic: false },
            { ...createKindleBook('SAME', OLD_TIME), mangaOrComic: true },
            { ...createKindleBook('NO_VALUE', OLD_TIME), mangaOrComic: true },
            createKindleBook('NOT_LISTED_VALUE', OLD_TIME)
        ];

        const plan = planKindleAutoImport(kindleBooks, libraryBooks, ['NO_VALUE', 'SAME', 'CHANGED', 'NOT_LISTED_VALUE']);

        assert.deepEqual(plan.mangaOrComicUpdates, [
            { bookId: 'NO_VALUE', mangaOrComic: true }, { bookId: 'CHANGED', mangaOrComic: false }
        ]);
    });

    test('autoImportKindleBooks は、前からある本に値を写し、写した冊数を返す。本のほかの項目と、ユーザーデータは変えない', async () => {
        const libraryBook = createLibraryBook('A', OLD_TIME);
        const stores = createStores([libraryBook], ['A']);
        const userDataBefore = stores.session.userData;
        const listedBook = { ...createKindleBook('A', OLD_TIME), title: '一覧では違う題名', mangaOrComic: true };

        const result = await autoImportKindleBooks(stores, [listedBook], IMPORTED_AT);

        assert.equal(result.mangaOrComicUpdatedCount, 1);
        assert.deepEqual(result.addedBooks, []);
        assert.deepEqual(stores.session.books.find(book => book.bookId === 'A'), { ...libraryBook, mangaOrComic: true });
        assert.equal(stores.session.userData, userDataBefore);
    });

    test('autoImportKindleBooks は、Amazon が漫画とした本の決まりがあっても、値を写しただけの本を、本棚に入れない', async () => {
        const repository = { save: async () => {} };
        const userData = {
            bookshelves: [{ id: 'manga', name: '漫画', books: [] }],
            seriesOverrides: {},
            bookshelfAutoAssign: {
                rules: [{ id: 'rule_amazon', bookshelfId: 'manga', clue: 'amazon-manga' }], assignments: {}, exclusions: {}
            }
        };
        const session = new LibrarySession(repository, { library: createLibrary([createLibraryBook('A', OLD_TIME)], null), userData });
        const knownBooksStore = { loadOrNull: async () => ['A'], save: async () => {} };
        const kindleBooks = [{ ...createKindleBook('A', OLD_TIME), mangaOrComic: true }, { ...createKindleBook('NEW', NEW_TIME), mangaOrComic: true }];

        const result = await autoImportKindleBooks({ session, knownBooksStore }, kindleBooks, IMPORTED_AT);

        assert.equal(result.mangaOrComicUpdatedCount, 1);
        assert.deepEqual(session.userData.bookshelves[0].books, ['NEW']);
    });

    test('autoImportKindleBooks で足す本は、一覧の値を持って蔵書に入る', async () => {
        const stores = createStores([createLibraryBook('A', OLD_TIME)], ['A']);

        await autoImportKindleBooks(stores, [{ ...createKindleBook('NEW', NEW_TIME), mangaOrComic: true }], IMPORTED_AT);

        assert.equal(stores.session.books.find(book => book.bookId === 'NEW').mangaOrComic, true);
    });

    test('写す値がもう同じなら、蔵書を保存しない', async () => {
        const stores = createStores([{ ...createLibraryBook('A', OLD_TIME), mangaOrComic: true }], ['A']);

        const result = await autoImportKindleBooks(stores, [{ ...createKindleBook('A', OLD_TIME), mangaOrComic: true }], IMPORTED_AT);

        assert.equal(result.mangaOrComicUpdatedCount, 0);
        assert.equal(stores.repository.saved.every(({ snapshot, previous }) => snapshot.library === previous.library), true);
    });
});

describe('KnownKindleBooksStore', () => {
    const API_PATH = 'api/known-kindle-book-ids';

    /**
     * 決まった応答を返し、受けた要求を覚えておく、fetch の代わりの関数を作る。
     * @param {number} status - 応答の状態コード
     * @param {Object|null} payload - 応答の本文。本文のない応答なら null
     */
    function createFetch(status, payload) {
        const fetchFunction = async (url, init) => {
            fetchFunction.requests.push({ url, init });
            return new Response(payload === null ? null : JSON.stringify(payload), { status });
        };
        fetchFunction.requests = [];
        return fetchFunction;
    }

    test('サーバーがまだ保存していないと答えたら null を返す', async () => {
        const store = new KnownKindleBooksStore(createFetch(200, { bookIds: null }));

        assert.equal(await store.loadOrNull(), null);
    });

    test('サーバーが返した ID を、そのまま返す', async () => {
        const fetchFunction = createFetch(200, { bookIds: ['A', 'B'] });

        const bookIds = await new KnownKindleBooksStore(fetchFunction).loadOrNull();

        assert.deepEqual(bookIds, ['A', 'B']);
        assert.equal(fetchFunction.requests[0].url, API_PATH);
        assert.equal(fetchFunction.requests[0].init.method, 'GET');
    });

    for (const [label, payload] of [['配列でない', { bookIds: {} }], ['文字列でない値を含む', { bookIds: [1] }], ['bookIds がない', {}]]) {
        test(`サーバーの応答が${label}なら、StoredDataReadError で拒否する`, async () => {
            const store = new KnownKindleBooksStore(createFetch(200, payload));

            await assert.rejects(store.loadOrNull(), StoredDataReadError);
        });
    }

    test('サーバーが失敗を返したら、読み込みは StoredDataReadError で拒否する', async () => {
        const store = new KnownKindleBooksStore(createFetch(500, { error: { code: 'database_error', message: '読めません' } }));

        await assert.rejects(store.loadOrNull(), error =>
            error instanceof StoredDataReadError && error.message.includes('読めません'));
    });

    test('ID を、JSON の本文にして PUT で送る（R-保存-5）', async () => {
        const fetchFunction = createFetch(204, null);

        await new KnownKindleBooksStore(fetchFunction).save(['A', 'B']);

        const [{ url, init }] = fetchFunction.requests;
        assert.equal(url, API_PATH);
        assert.equal(init.method, 'PUT');
        assert.deepEqual(JSON.parse(init.body), { bookIds: ['A', 'B'] });
    });

    test('サーバーが保存を断ったら、StoredDataWriteError で拒否する', async () => {
        const store = new KnownKindleBooksStore(createFetch(500, { error: { code: 'database_error', message: '書けません' } }));

        await assert.rejects(store.save(['A']), error =>
            error instanceof StoredDataWriteError && error.message.includes('書けません'));
    });
});
