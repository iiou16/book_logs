import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { planKindleAutoImport } from '../js/domain/kindle-auto-import.js';
import { createLibrary } from '../js/domain/library.js';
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

    test('購入日が数でない本は、蔵書の本と比べられないので足さない', () => {
        const withoutTime = { ...createKindleBook('NO_TIME', NEW_TIME), acquiredTime: undefined };

        const plan = planKindleAutoImport([withoutTime], [createLibraryBook('A', LIBRARY_NEWEST_TIME)], null);

        assert.deepEqual(plan.booksToAdd, []);
    });

    test('一覧が空でも、確かめ済みの ID を空の配列として返す（次からは初めての扱いにしない）', () => {
        const plan = planKindleAutoImport([], [], null);

        assert.deepEqual(plan.knownBookIds, []);
    });
});

/**
 * 保存された状態を覚えておくだけの保存先につないだセッションを作る。
 * @param {Object[]} libraryBooks - 蔵書の本
 * @param {Object} userData - ユーザーデータ
 */
function createSession(libraryBooks, userData) {
    const repository = { saved: [], load: async () => ({ library: null, userData: null }), save: async (snapshot, previous) => {
        repository.saved.push({ snapshot, previous });
    } };
    const session = new LibrarySession(repository, { library: createLibrary(libraryBooks, null), userData });
    return { session, repository };
}

describe('autoImportKindleBooks', () => {
    test('新しい本を、Kindle から取り込んだ本として蔵書に足し、足した本を返す', async () => {
        const { session } = createSession([createLibraryBook('A', OLD_TIME)], { notes: {}, knownKindleBookIds: ['A'] });

        const addedBooks = await autoImportKindleBooks(session, [createKindleBook('NEW', NEW_TIME)], IMPORTED_AT);

        assert.deepEqual(addedBooks.map(book => book.bookId), ['NEW']);
        const added = session.books.find(book => book.bookId === 'NEW');
        assert.equal(added.source, 'kindle_import');
        assert.equal(added.addedDate, IMPORTED_AT);
        assert.equal(session.library.metadata.lastImportDate, IMPORTED_AT);
    });

    test('一覧の本を、確かめ済みとしてユーザーデータに覚える', async () => {
        const { session } = createSession([], { notes: {}, knownKindleBookIds: ['A'] });

        await autoImportKindleBooks(session, [createKindleBook('NEW', NEW_TIME)], IMPORTED_AT);

        assert.deepEqual(session.userData.knownKindleBookIds, ['A', 'NEW']);
    });

    test('メモや本棚など、ユーザーデータのほかの項目は変えない', async () => {
        const userData = { notes: { A: { memo: 'メモ' } }, bookshelves: [{ id: 'shelf', books: ['A'] }], knownKindleBookIds: ['A'] };
        const { session } = createSession([createLibraryBook('A', OLD_TIME)], userData);

        await autoImportKindleBooks(session, [createKindleBook('NEW', NEW_TIME)], IMPORTED_AT);

        assert.deepEqual(session.userData.notes, { A: { memo: 'メモ' } });
        assert.deepEqual(session.userData.bookshelves, [{ id: 'shelf', books: ['A'] }]);
    });

    test('足す本も新しく覚える本もなければ、蔵書もユーザーデータも前と同じもののままにする（保存先は何も書かない）', async () => {
        const { session, repository } = createSession([createLibraryBook('A', OLD_TIME)], { notes: {}, knownKindleBookIds: ['A'] });

        const addedBooks = await autoImportKindleBooks(session, [createKindleBook('A', OLD_TIME)], IMPORTED_AT);

        assert.deepEqual(addedBooks, []);
        const [{ snapshot, previous }] = repository.saved;
        assert.equal(snapshot.library, previous.library);
        assert.equal(snapshot.userData, previous.userData);
    });

    test('足す本がなくても、新しく覚える本があれば、ユーザーデータだけを変える', async () => {
        const { session, repository } = createSession([createLibraryBook('A', LIBRARY_NEWEST_TIME)], { notes: {} });

        await autoImportKindleBooks(session, [createKindleBook('SKIPPED', OLD_TIME)], IMPORTED_AT);

        const [{ snapshot, previous }] = repository.saved;
        assert.equal(snapshot.library, previous.library);
        assert.deepEqual(snapshot.userData.knownKindleBookIds, ['SKIPPED']);
    });

    test('順番を待っていた変更が先に足した本は、重ねて足さない', async () => {
        const { session } = createSession([], { notes: {}, knownKindleBookIds: [] });
        const queued = session.addBooks([createLibraryBook('NEW', NEW_TIME)], null);

        const addedBooks = await autoImportKindleBooks(session, [createKindleBook('NEW', NEW_TIME)], IMPORTED_AT);
        await queued;

        assert.deepEqual(addedBooks, []);
        assert.equal(session.books.length, 1);
    });
});
