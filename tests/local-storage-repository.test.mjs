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
const OLD_LIBRARY = Object.freeze({
    books: [],
    metadata: { totalBooks: 0, manuallyAdded: 0, importedFromKindle: 0, lastImportDate: null }
});
const OLD_USER_DATA = Object.freeze({ notes: {}, bookshelves: [] });
const OLD_SNAPSHOT = Object.freeze({ library: OLD_LIBRARY, userData: OLD_USER_DATA });

/**
 * localStorage の代わりに使う保存先を作る。
 * @param {Object<string, string>} initialItems - 最初から入れておくキーと値
 * @param {number[]} failingWriteIndexes - 何回目の書き込みを断るか（1 から数える）
 */
function createStorage(initialItems = {}, failingWriteIndexes = []) {
    const items = new Map(Object.entries(initialItems));
    const writtenKeys = [];
    return {
        items,
        writtenKeys,
        getItem: key => (items.has(key) ? items.get(key) : null),
        setItem: (key, value) => {
            writtenKeys.push(key);
            if (failingWriteIndexes.includes(writtenKeys.length)) {
                throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
            }
            items.set(key, value);
        },
        removeItem: key => {
            items.delete(key);
        }
    };
}

/** 古い蔵書と古いユーザーデータが保存されている保存先の中身 */
function createOldItems() {
    return {
        [STORAGE_KEYS.library]: JSON.stringify(OLD_LIBRARY),
        [STORAGE_KEYS.userData]: JSON.stringify(OLD_USER_DATA)
    };
}

describe('LocalStorageLibraryRepository.load', () => {
    test('何も保存されていなければ、蔵書もユーザーデータも null を返す', async () => {
        const repository = new LocalStorageLibraryRepository(createStorage());

        assert.deepEqual(await repository.load(), { library: null, userData: null });
    });

    test('保存した蔵書とユーザーデータを、そのまま読める', async () => {
        const storage = createStorage();
        await new LocalStorageLibraryRepository(storage).save({ library: LIBRARY, userData: USER_DATA }, OLD_SNAPSHOT);

        const stored = await new LocalStorageLibraryRepository(storage).load();

        assert.deepEqual(stored, { library: LIBRARY, userData: USER_DATA });
    });

    test('片方だけ保存されていれば、もう片方は null を返す', async () => {
        const storage = createStorage({ [STORAGE_KEYS.library]: JSON.stringify(LIBRARY) });

        const stored = await new LocalStorageLibraryRepository(storage).load();

        assert.deepEqual(stored, { library: LIBRARY, userData: null });
    });

    test('古い形式（asin）の本を bookId に読み替え、本の項目でないものは落とす', async () => {
        const storage = createStorage({
            [STORAGE_KEYS.library]: JSON.stringify({ books: [{ asin: 'B000000002', title: '旧形式の本', memo: 'メモ' }], metadata: {} })
        });

        const { library } = await new LocalStorageLibraryRepository(storage).load();

        assert.equal(library.books[0].bookId, 'B000000002');
        assert.equal(Object.hasOwn(library.books[0], 'memo'), false);
    });

    test('集計は保存されていた値を使わず、本から数え直す。最後に取り込んだ日時は保存されていた値を使う', async () => {
        const storage = createStorage({
            [STORAGE_KEYS.library]: JSON.stringify({
                books: [BOOK],
                metadata: { totalBooks: 99, manuallyAdded: 0, importedFromKindle: 99, lastImportDate: 1700000000000 }
            })
        });

        const { library } = await new LocalStorageLibraryRepository(storage).load();

        assert.deepEqual(library.metadata, {
            totalBooks: 1, manuallyAdded: 1, importedFromKindle: 0, lastImportDate: 1700000000000
        });
    });

    for (const [label, key] of [['蔵書', STORAGE_KEYS.library], ['ユーザーデータ', STORAGE_KEYS.userData]]) {
        test(`${label}が JSON として壊れていれば、どのキーかが分かる CorruptStoredDataError で拒否する`, async () => {
            const repository = new LocalStorageLibraryRepository(createStorage({ [key]: '{"books": [' }));

            await assert.rejects(repository.load(), error =>
                error instanceof CorruptStoredDataError && error.message.includes(key) && error.cause instanceof SyntaxError);
        });

        test(`${label}がオブジェクトでなければ CorruptStoredDataError で拒否する`, async () => {
            const repository = new LocalStorageLibraryRepository(createStorage({ [key]: '[]' }));

            await assert.rejects(repository.load(), CorruptStoredDataError);
        });
    }

    test('蔵書の books が配列でなければ CorruptStoredDataError で拒否する', async () => {
        const repository = new LocalStorageLibraryRepository(createStorage({ [STORAGE_KEYS.library]: '{"books": {}}' }));

        await assert.rejects(repository.load(), CorruptStoredDataError);
    });

    test('ID のない本があれば、その本が分かる CorruptStoredDataError で拒否する', async () => {
        const storage = createStorage({
            [STORAGE_KEYS.library]: JSON.stringify({ books: [BOOK, { title: 'ID のない本' }], metadata: {} })
        });

        await assert.rejects(new LocalStorageLibraryRepository(storage).load(), error =>
            error instanceof CorruptStoredDataError && error.message.includes('ID のない本'));
    });
});

describe('LocalStorageLibraryRepository.save', () => {
    test('蔵書もユーザーデータも変わっていれば、蔵書を先に、ユーザーデータを後に書く', async () => {
        const storage = createStorage();

        await new LocalStorageLibraryRepository(storage).save({ library: LIBRARY, userData: USER_DATA }, OLD_SNAPSHOT);

        assert.deepEqual(storage.writtenKeys, [STORAGE_KEYS.library, STORAGE_KEYS.userData]);
    });

    test('ユーザーデータだけが変わっていれば、蔵書は書かない', async () => {
        const storage = createStorage();

        await new LocalStorageLibraryRepository(storage).save({ library: OLD_LIBRARY, userData: USER_DATA }, OLD_SNAPSHOT);

        assert.deepEqual(storage.writtenKeys, [STORAGE_KEYS.userData]);
    });

    test('蔵書だけが変わっていれば、ユーザーデータは書かない', async () => {
        const storage = createStorage();

        await new LocalStorageLibraryRepository(storage).save({ library: LIBRARY, userData: OLD_USER_DATA }, OLD_SNAPSHOT);

        assert.deepEqual(storage.writtenKeys, [STORAGE_KEYS.library]);
    });

    test('ユーザーデータの保存に失敗したら、蔵書を保存する前の内容に戻す', async () => {
        const storage = createStorage(createOldItems(), [2]);
        const repository = new LocalStorageLibraryRepository(storage);

        await assert.rejects(repository.save({ library: LIBRARY, userData: USER_DATA }, OLD_SNAPSHOT), StoredDataWriteError);

        assert.deepEqual(Object.fromEntries(storage.items), createOldItems());
    });

    test('ユーザーデータの保存に失敗したとき、蔵書を保存していなかったなら、蔵書を保存していない状態に戻す', async () => {
        const storage = createStorage({}, [2]);
        const repository = new LocalStorageLibraryRepository(storage);

        await assert.rejects(repository.save({ library: LIBRARY, userData: USER_DATA }, OLD_SNAPSHOT), StoredDataWriteError);

        assert.equal(storage.items.size, 0);
    });

    test('蔵書を元に戻すこともできなければ、新しい蔵書と古いユーザーデータが残ったことを伝える', async () => {
        const storage = createStorage(createOldItems(), [2, 3]);
        const repository = new LocalStorageLibraryRepository(storage);

        await assert.rejects(repository.save({ library: LIBRARY, userData: USER_DATA }, OLD_SNAPSHOT), error =>
            error instanceof StoredDataWriteError && error.message.includes('新しい蔵書と古いユーザーデータ'));
    });

    test('蔵書の保存に失敗したら、ユーザーデータを書かない', async () => {
        const storage = createStorage({}, [1]);
        const repository = new LocalStorageLibraryRepository(storage);

        await assert.rejects(repository.save({ library: LIBRARY, userData: USER_DATA }, OLD_SNAPSHOT), StoredDataWriteError);

        assert.equal(storage.items.size, 0);
    });

    test('保存先が書き込みを断ったら、どのキーかが分かる StoredDataWriteError で拒否する', async () => {
        const repository = new LocalStorageLibraryRepository(createStorage({}, [1]));

        await assert.rejects(repository.save({ library: OLD_LIBRARY, userData: USER_DATA }, OLD_SNAPSHOT), error =>
            error instanceof StoredDataWriteError && error.message.includes(STORAGE_KEYS.userData)
                && error.cause instanceof DOMException);
    });
});
