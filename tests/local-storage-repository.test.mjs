import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { LocalStorageLibraryRepository } from '../js/adapters/local-storage-repository.js';
import { CorruptStoredDataError, StoredDataWriteError } from '../js/adapters/errors.js';
import { STORAGE_KEYS } from '../js/adapters/storage-keys.js';

const BOOK = Object.freeze({
    bookId: 'B000000001',
    title: '本',
    authors: '著者A',
    acquiredTime: 1700000000000,
    readStatus: 'READ',
    productImage: '',
    source: 'manual_add',
    addedDate: 1700000000000
});
const LIBRARY = Object.freeze({
    books: [BOOK],
    metadata: { totalBooks: 1, manuallyAdded: 1, importedFromKindle: 0, lastImportDate: null }
});
const USER_DATA = Object.freeze({ notes: { B000000001: { memo: 'メモ', rating: 3 } }, bookshelves: [] });

/**
 * localStorage の代わりに使う保存先を作る。
 * @param {Object<string, string>} initialItems - 最初から入れておくキーと値
 * @param {number[]} failingWriteIndexes - 何回目の書き込みを断るか（1 から数える）
 */
function createStorage(initialItems = {}, failingWriteIndexes = []) {
    const items = new Map(Object.entries(initialItems));
    let writeCount = 0;
    return {
        items,
        getItem: key => (items.has(key) ? items.get(key) : null),
        setItem: (key, value) => {
            writeCount += 1;
            if (failingWriteIndexes.includes(writeCount)) {
                throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
            }
            items.set(key, value);
        },
        removeItem: key => {
            items.delete(key);
        }
    };
}

describe('LocalStorageLibraryRepository.load', () => {
    test('何も保存されていなければ、蔵書もユーザーデータも null を返す', () => {
        const repository = new LocalStorageLibraryRepository(createStorage());

        assert.deepEqual(repository.load(), { library: null, userData: null });
    });

    test('保存した蔵書とユーザーデータを、そのまま読める', () => {
        const storage = createStorage();
        new LocalStorageLibraryRepository(storage).saveAll(LIBRARY, USER_DATA);

        const stored = new LocalStorageLibraryRepository(storage).load();

        assert.deepEqual(stored, { library: LIBRARY, userData: USER_DATA });
    });

    test('片方だけ保存されていれば、もう片方は null を返す', () => {
        const storage = createStorage({ [STORAGE_KEYS.library]: JSON.stringify(LIBRARY) });

        const stored = new LocalStorageLibraryRepository(storage).load();

        assert.deepEqual(stored, { library: LIBRARY, userData: null });
    });

    test('古い形式（asin）の本を bookId に読み替え、本の項目でないものは落とす', () => {
        const storage = createStorage({
            [STORAGE_KEYS.library]: JSON.stringify({ books: [{ asin: 'B000000002', title: '旧形式の本', memo: 'メモ' }], metadata: {} })
        });

        const { library } = new LocalStorageLibraryRepository(storage).load();

        assert.equal(library.books[0].bookId, 'B000000002');
        assert.equal(Object.hasOwn(library.books[0], 'memo'), false);
    });

    for (const [label, key] of [['蔵書', STORAGE_KEYS.library], ['ユーザーデータ', STORAGE_KEYS.userData]]) {
        test(`${label}が JSON として壊れていれば、どのキーかが分かる CorruptStoredDataError を投げる`, () => {
            const repository = new LocalStorageLibraryRepository(createStorage({ [key]: '{"books": [' }));

            assert.throws(() => repository.load(), error =>
                error instanceof CorruptStoredDataError && error.message.includes(key) && error.cause instanceof SyntaxError);
        });

        test(`${label}がオブジェクトでなければ CorruptStoredDataError を投げる`, () => {
            const repository = new LocalStorageLibraryRepository(createStorage({ [key]: '[]' }));

            assert.throws(() => repository.load(), CorruptStoredDataError);
        });
    }

    test('蔵書の books が配列でなければ CorruptStoredDataError を投げる', () => {
        const repository = new LocalStorageLibraryRepository(createStorage({ [STORAGE_KEYS.library]: '{"books": {}}' }));

        assert.throws(() => repository.load(), CorruptStoredDataError);
    });

    test('ID のない本があれば、その本が分かる CorruptStoredDataError を投げる', () => {
        const storage = createStorage({
            [STORAGE_KEYS.library]: JSON.stringify({ books: [BOOK, { title: 'ID のない本' }], metadata: {} })
        });

        assert.throws(() => new LocalStorageLibraryRepository(storage).load(), error =>
            error instanceof CorruptStoredDataError && error.message.includes('ID のない本'));
    });
});

describe('LocalStorageLibraryRepository の保存', () => {
    test('saveAll は、蔵書を先に、ユーザーデータを後に保存する', () => {
        const storage = createStorage();

        new LocalStorageLibraryRepository(storage).saveAll(LIBRARY, USER_DATA);

        assert.deepEqual([...storage.items.keys()], [STORAGE_KEYS.library, STORAGE_KEYS.userData]);
    });

    test('saveAll でユーザーデータの保存に失敗したら、蔵書を保存する前の内容に戻す', () => {
        const oldLibrary = { books: [], metadata: {} };
        const oldUserData = { notes: {}, bookshelves: [] };
        const storage = createStorage(
            { [STORAGE_KEYS.library]: JSON.stringify(oldLibrary), [STORAGE_KEYS.userData]: JSON.stringify(oldUserData) }, [2]
        );
        const repository = new LocalStorageLibraryRepository(storage);

        assert.throws(() => repository.saveAll(LIBRARY, USER_DATA), StoredDataWriteError);

        assert.deepEqual(new LocalStorageLibraryRepository(storage).load(), { library: oldLibrary, userData: oldUserData });
    });

    test('saveAll でユーザーデータの保存に失敗したとき、蔵書を保存していなかったなら、蔵書を保存していない状態に戻す', () => {
        const storage = createStorage({}, [2]);
        const repository = new LocalStorageLibraryRepository(storage);

        assert.throws(() => repository.saveAll(LIBRARY, USER_DATA), StoredDataWriteError);

        assert.deepEqual(new LocalStorageLibraryRepository(storage).load(), { library: null, userData: null });
    });

    test('saveAll で蔵書を元に戻すこともできなければ、新しい蔵書と古いユーザーデータが残ったことを伝える', () => {
        const storage = createStorage({ [STORAGE_KEYS.library]: JSON.stringify({ books: [], metadata: {} }) }, [2, 3]);
        const repository = new LocalStorageLibraryRepository(storage);

        assert.throws(() => repository.saveAll(LIBRARY, USER_DATA), error =>
            error instanceof StoredDataWriteError && error.message.includes('新しい蔵書と古いユーザーデータ'));
    });

    test('saveAll で蔵書の保存に失敗したら、ユーザーデータを書かない', () => {
        const storage = createStorage({}, [1]);
        const repository = new LocalStorageLibraryRepository(storage);

        assert.throws(() => repository.saveAll(LIBRARY, USER_DATA), StoredDataWriteError);

        assert.equal(storage.items.size, 0);
    });

    test('保存先が書き込みを断ったら、どのキーかが分かる StoredDataWriteError を投げる', () => {
        const repository = new LocalStorageLibraryRepository(createStorage({}, [1]));

        assert.throws(() => repository.saveUserData(USER_DATA), error =>
            error instanceof StoredDataWriteError && error.message.includes(STORAGE_KEYS.userData)
                && error.cause instanceof DOMException);
    });
});
