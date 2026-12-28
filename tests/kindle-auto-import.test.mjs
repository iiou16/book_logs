import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { planKindleAutoImport } from '../js/domain/kindle-auto-import.js';
import { createLibrary } from '../js/domain/library.js';
import { CorruptStoredDataError, StoredDataWriteError } from '../js/adapters/errors.js';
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
    const repository = { saved: [], load: async () => ({ library: null, userData: null }), save: async (snapshot, previous) => {
        repository.saved.push({ snapshot, previous });
    } };
    const userData = { notes: { A: { memo: 'メモ' } }, bookshelves: [{ id: 'shelf', books: ['A'] }] };
    const session = new LibrarySession(repository, { library: createLibrary(libraryBooks, null), userData });
    const knownBooksStore = { saved: [], loadOrNull: () => knownBookIdsOrNull, save: bookIds => {
        knownBooksStore.saved.push(bookIds);
    } };
    return { session, knownBooksStore, repository };
}

describe('autoImportKindleBooks', () => {
    test('新しい本を、Kindle から取り込んだ本として蔵書に足し、足した本を返す', async () => {
        const stores = createStores([createLibraryBook('A', OLD_TIME)], ['A']);

        const addedBooks = await autoImportKindleBooks(stores, [createKindleBook('NEW', NEW_TIME)], IMPORTED_AT);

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

        const addedBooks = await autoImportKindleBooks(stores, [createKindleBook('A', OLD_TIME)], IMPORTED_AT);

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

    test('順番を待っていた変更が先に足した本は、重ねて足さない', async () => {
        const stores = createStores([], []);
        const queued = stores.session.addBooks([createLibraryBook('NEW', NEW_TIME)], null);

        const addedBooks = await autoImportKindleBooks(stores, [createKindleBook('NEW', NEW_TIME)], IMPORTED_AT);
        await queued;

        assert.deepEqual(addedBooks, []);
        assert.equal(stores.session.books.length, 1);
    });
});

describe('KnownKindleBooksStore', () => {
    const KEY = 'bookLog_knownKindleBookIds';

    /**
     * 値を覚えておくだけの保存先を作る。
     * @param {Object<string, string>} items - 最初に入っている値
     */
    function createStorage(items) {
        const stored = new Map(Object.entries(items));
        return {
            getItem: key => stored.get(key) ?? null,
            setItem: (key, value) => {
                stored.set(key, value);
            }
        };
    }

    test('まだ保存していなければ null を返す', () => {
        assert.equal(new KnownKindleBooksStore(createStorage({})).loadOrNull(), null);
    });

    test('保存した ID を、ユーザーデータとは別のキーに書き、読み出せる', () => {
        const storage = createStorage({});
        const store = new KnownKindleBooksStore(storage);

        store.save(['A', 'B']);

        assert.deepEqual(store.loadOrNull(), ['A', 'B']);
        assert.equal(storage.getItem(KEY), '["A","B"]');
    });

    for (const [label, text] of [['JSON として読めない', '{"壊れた": '], ['配列でない', '{}'], ['文字列でない値を含む', '[1]']]) {
        test(`保存されている値が${label}なら、キーの名前を含む CorruptStoredDataError を投げる`, () => {
            const store = new KnownKindleBooksStore(createStorage({ [KEY]: text }));

            assert.throws(() => store.loadOrNull(), error =>
                error instanceof CorruptStoredDataError && error.message.includes(KEY));
        });
    }

    test('保存先が書き込みを断ったら、StoredDataWriteError を投げる', () => {
        const storage = createStorage({});
        storage.setItem = () => {
            throw new DOMException('容量の上限です', 'QuotaExceededError');
        };

        assert.throws(() => new KnownKindleBooksStore(storage).save(['A']), StoredDataWriteError);
    });
});
