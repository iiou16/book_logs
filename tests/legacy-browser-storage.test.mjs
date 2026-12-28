import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { LegacyBrowserStorage } from '../js/adapters/legacy-browser-storage.js';
import { CorruptStoredDataError, StoredDataWriteError } from '../js/adapters/errors.js';
import { LEGACY_STORAGE_KEYS, STORAGE_KEYS, StorageKeyConflictError } from '../js/adapters/storage-keys.js';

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
const USER_DATA = Object.freeze({ notes: { B000000001: { memo: 'メモ' } }, bookshelves: [] });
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

describe('LegacyBrowserStorage.load', () => {
    test('何も保存されていなければ、蔵書もユーザーデータも確かめ済みの ID も null を返す', () => {
        const repository = new LegacyBrowserStorage(createStorage());

        assert.deepEqual(repository.load(), { library: null, userData: null, knownKindleBookIds: null });
    });

    test('保存されている蔵書・ユーザーデータ・確かめ済みの ID を読める', () => {
        const storage = createStorage({
            [STORAGE_KEYS.library]: JSON.stringify(LIBRARY),
            [STORAGE_KEYS.userData]: JSON.stringify(USER_DATA),
            [STORAGE_KEYS.knownKindleBookIds]: '["A","B"]'
        });

        const stored = new LegacyBrowserStorage(storage).load();

        assert.deepEqual(stored, { library: LIBRARY, userData: USER_DATA, knownKindleBookIds: ['A', 'B'] });
    });

    test('片方だけ保存されていれば、もう片方は null を返す', () => {
        const storage = createStorage({ [STORAGE_KEYS.library]: JSON.stringify(LIBRARY) });

        const stored = new LegacyBrowserStorage(storage).load();

        assert.deepEqual(stored, { library: LIBRARY, userData: null, knownKindleBookIds: null });
    });

    test('古い形式（asin）の本を bookId に読み替え、本の項目でないものは落とす', () => {
        const storage = createStorage({
            [STORAGE_KEYS.library]: JSON.stringify({ books: [{ asin: 'B000000002', title: '旧形式の本', memo: 'メモ' }], metadata: {} })
        });

        const { library } = new LegacyBrowserStorage(storage).load();

        assert.equal(library.books[0].bookId, 'B000000002');
        assert.equal(Object.hasOwn(library.books[0], 'memo'), false);
    });

    test('集計は保存されていた値を使わず、本から数え直す。最後に取り込んだ日時は保存されていた値を使う', () => {
        const storage = createStorage({
            [STORAGE_KEYS.library]: JSON.stringify({
                books: [BOOK],
                metadata: { totalBooks: 99, manuallyAdded: 0, importedFromKindle: 99, lastImportDate: 1700000000000 }
            })
        });

        const { library } = new LegacyBrowserStorage(storage).load();

        assert.deepEqual(library.metadata, {
            totalBooks: 1, manuallyAdded: 1, importedFromKindle: 0, lastImportDate: 1700000000000
        });
    });

    for (const [label, key] of [['蔵書', STORAGE_KEYS.library], ['ユーザーデータ', STORAGE_KEYS.userData]]) {
        test(`${label}が JSON として壊れていれば、どのキーかが分かる CorruptStoredDataError で拒否する`, () => {
            const repository = new LegacyBrowserStorage(createStorage({ [key]: '{"books": [' }));

            assert.throws(() => repository.load(), error =>
                error instanceof CorruptStoredDataError && error.message.includes(key) && error.cause instanceof SyntaxError);
        });

        test(`${label}がオブジェクトでなければ CorruptStoredDataError で拒否する`, () => {
            const repository = new LegacyBrowserStorage(createStorage({ [key]: '[]' }));

            assert.throws(() => repository.load(), CorruptStoredDataError);
        });
    }

    test('蔵書の books が配列でなければ CorruptStoredDataError で拒否する', () => {
        const repository = new LegacyBrowserStorage(createStorage({ [STORAGE_KEYS.library]: '{"books": {}}' }));

        assert.throws(() => repository.load(), CorruptStoredDataError);
    });

    test('ID のない本があれば、その本が分かる CorruptStoredDataError で拒否する', () => {
        const storage = createStorage({
            [STORAGE_KEYS.library]: JSON.stringify({ books: [BOOK, { title: 'ID のない本' }], metadata: {} })
        });

        assert.throws(() => new LegacyBrowserStorage(storage).load(), error =>
            error instanceof CorruptStoredDataError && error.message.includes('ID のない本'));
    });

    test('ユーザーデータとして null が保存されていれば、保存していない扱いにせず CorruptStoredDataError を投げる', () => {
        const repository = new LegacyBrowserStorage(createStorage({ [STORAGE_KEYS.userData]: 'null' }));

        assert.throws(() => repository.load(), CorruptStoredDataError);
    });

    for (const [label, text] of [['JSON として読めない', '{"壊れた": '], ['配列でない', '{}'], ['文字列でない値を含む', '[1]']]) {
        test(`確かめ済みの ID が${label}なら、キーの名前を含む CorruptStoredDataError を投げる`, () => {
            const key = STORAGE_KEYS.knownKindleBookIds;
            const repository = new LegacyBrowserStorage(createStorage({ [key]: text }));

            assert.throws(() => repository.load(), error =>
                error instanceof CorruptStoredDataError && error.message.includes(key));
        });
    }

    test('旧い名前のキーで保存されたデータを、今の名前のキーへ移してから読む（R-移行-5）', () => {
        const storage = createStorage({ [LEGACY_STORAGE_KEYS.library]: JSON.stringify(LIBRARY) });

        const stored = new LegacyBrowserStorage(storage).load();

        assert.deepEqual(stored.library, LIBRARY);
        assert.equal(storage.getItem(LEGACY_STORAGE_KEYS.library), null);
    });

    test('旧い名前のキーと今の名前のキーの両方にデータがあれば、StorageKeyConflictError を投げる', () => {
        const storage = createStorage({
            [LEGACY_STORAGE_KEYS.library]: JSON.stringify(LIBRARY),
            [STORAGE_KEYS.library]: JSON.stringify(LIBRARY)
        });

        assert.throws(() => new LegacyBrowserStorage(storage).load(), StorageKeyConflictError);
    });
});

describe('LegacyBrowserStorage: 取り込み済みの印', () => {
    const MARKED_AT = new Date('2026-12-28T00:00:00.000Z');

    test('データがなければ、取り込んでいないデータはない', () => {
        assert.equal(new LegacyBrowserStorage(createStorage()).hasUnimportedData(), false);
    });

    for (const key of [
        STORAGE_KEYS.library, STORAGE_KEYS.userData, LEGACY_STORAGE_KEYS.library, LEGACY_STORAGE_KEYS.userData
    ]) {
        test(`${key} にデータがあり、印がなければ、取り込んでいないデータがある`, () => {
            assert.equal(new LegacyBrowserStorage(createStorage({ [key]: '{}' })).hasUnimportedData(), true);
        });
    }

    test('確かめ済みの Kindle の本の ID だけが残っていても、取り込んでいないデータはない', () => {
        const storage = createStorage({ [STORAGE_KEYS.knownKindleBookIds]: '["K1"]' });

        assert.equal(new LegacyBrowserStorage(storage).hasUnimportedData(), false);
    });

    test('印を消すと、取り込んでいないデータがある状態に戻り、データは消えない', () => {
        const storage = createStorage({ [STORAGE_KEYS.library]: JSON.stringify(LIBRARY) });
        const legacyStorage = new LegacyBrowserStorage(storage);
        legacyStorage.markImported(MARKED_AT);

        legacyStorage.unmarkImported();

        assert.equal(legacyStorage.hasUnimportedData(), true);
        assert.equal(storage.getItem(STORAGE_KEYS.library), JSON.stringify(LIBRARY));
    });

    test('印を付けると、取り込んでいないデータはなくなり、データは消えない（R-移行-4）', () => {
        const storage = createStorage({ [STORAGE_KEYS.library]: JSON.stringify(LIBRARY) });
        const legacyStorage = new LegacyBrowserStorage(storage);

        legacyStorage.markImported(MARKED_AT);

        assert.equal(legacyStorage.hasUnimportedData(), false);
        assert.equal(storage.getItem(STORAGE_KEYS.library), JSON.stringify(LIBRARY));
        assert.equal(storage.getItem(STORAGE_KEYS.importedToDatabaseAt), '2026-12-28T00:00:00.000Z');
    });

    test('ブラウザが書き込みを断ったら、StoredDataWriteError を投げる', () => {
        const storage = createStorage({}, [1]);

        assert.throws(() => new LegacyBrowserStorage(storage).markImported(MARKED_AT), error =>
            error instanceof StoredDataWriteError && error.cause instanceof DOMException);
    });
});
