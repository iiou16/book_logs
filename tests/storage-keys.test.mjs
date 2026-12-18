import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
    STORAGE_KEYS,
    LEGACY_STORAGE_KEYS,
    StorageKeyConflictError,
    migrateLegacyStorageKeys
} from '../js/adapters/storage-keys.js';

/**
 * localStorage と同じ読み書きができる、メモリ上の保存場所を作る。
 * @param {Object<string, string>} initialItems - 最初から入れておくキーと値
 */
function createStorage(initialItems) {
    const items = new Map(Object.entries(initialItems));
    return {
        getItem: key => (items.has(key) ? items.get(key) : null),
        setItem: (key, value) => items.set(key, String(value)),
        removeItem: key => items.delete(key),
        snapshot: () => Object.fromEntries(items)
    };
}

describe('LEGACY_STORAGE_KEYS', () => {
    test('どの旧いキーにも、同じ名前の今のキーがある', () => {
        const legacyNames = Object.keys(LEGACY_STORAGE_KEYS);

        const namesWithoutCurrentKey = legacyNames.filter(name => !Object.hasOwn(STORAGE_KEYS, name));

        assert.deepEqual(namesWithoutCurrentKey, []);
    });
});

describe('migrateLegacyStorageKeys', () => {
    test('旧いキーだけにデータがあれば、今のキーへ移して旧いキーを消す', () => {
        const storage = createStorage({
            [LEGACY_STORAGE_KEYS.library]: '{"books":[]}',
            [LEGACY_STORAGE_KEYS.userData]: '{"notes":{}}'
        });

        migrateLegacyStorageKeys(storage);

        assert.deepEqual(storage.snapshot(), {
            [STORAGE_KEYS.library]: '{"books":[]}',
            [STORAGE_KEYS.userData]: '{"notes":{}}'
        });
    });

    test('今のキーだけにデータがあれば、何も変えない', () => {
        const initialItems = {
            [STORAGE_KEYS.library]: '{"books":[]}',
            [STORAGE_KEYS.userData]: '{"notes":{}}'
        };
        const storage = createStorage(initialItems);

        migrateLegacyStorageKeys(storage);

        assert.deepEqual(storage.snapshot(), initialItems);
    });

    test('どちらのキーにもデータがなければ、何も書かない', () => {
        const storage = createStorage({});

        migrateLegacyStorageKeys(storage);

        assert.deepEqual(storage.snapshot(), {});
    });

    test('片方のデータだけ旧いキーに残っていれば、そのデータだけを移す', () => {
        const storage = createStorage({
            [STORAGE_KEYS.library]: '{"books":[]}',
            [LEGACY_STORAGE_KEYS.userData]: '{"notes":{}}'
        });

        migrateLegacyStorageKeys(storage);

        assert.deepEqual(storage.snapshot(), {
            [STORAGE_KEYS.library]: '{"books":[]}',
            [STORAGE_KEYS.userData]: '{"notes":{}}'
        });
    });

    test('旧いキーと今のキーの両方にデータがあれば、両方のキー名と直し方を含む例外を投げる', () => {
        const storage = createStorage({
            [LEGACY_STORAGE_KEYS.userData]: '{"notes":{"old":{}}}',
            [STORAGE_KEYS.userData]: '{"notes":{"new":{}}}'
        });

        assert.throws(
            () => migrateLegacyStorageKeys(storage),
            error => error instanceof StorageKeyConflictError &&
                error.message.includes(LEGACY_STORAGE_KEYS.userData) &&
                error.message.includes(STORAGE_KEYS.userData) &&
                error.message.includes('Local Storage')
        );
    });

    test('両方にデータがあるキーが 1 つでもあれば、ほかのキーも移さない', () => {
        const initialItems = {
            [LEGACY_STORAGE_KEYS.library]: '{"books":["old"]}',
            [LEGACY_STORAGE_KEYS.userData]: '{"notes":{"old":{}}}',
            [STORAGE_KEYS.userData]: '{"notes":{"new":{}}}'
        };
        const storage = createStorage(initialItems);

        assert.throws(() => migrateLegacyStorageKeys(storage), StorageKeyConflictError);

        assert.deepEqual(storage.snapshot(), initialItems);
    });

    test('空文字列が保存されているキーも、データがあるものとして移す', () => {
        const storage = createStorage({ [LEGACY_STORAGE_KEYS.library]: '' });

        migrateLegacyStorageKeys(storage);

        assert.deepEqual(storage.snapshot(), { [STORAGE_KEYS.library]: '' });
    });
});
