// データをブラウザ（localStorage）に保存していたころのキー名と、さらに旧いキー名からの引き継ぎ

/**
 * localStorage のキー名。
 * - library: 蔵書
 * - userData: 本棚・メモ・並び順・手動のシリーズ設定・表示設定
 * - knownKindleBookIds: 自動の取り込みで確かめ済みの、Kindle の本の ID
 * - importedToDatabaseAt: 上の 3 つを、サーバーのデータベースへ取り込んだ（または、取り込まないと決めた）日時
 */
const STORAGE_KEYS = Object.freeze({
    library: 'bookLog_library',
    userData: 'bookLog_userData',
    knownKindleBookIds: 'bookLog_knownKindleBookIds',
    importedToDatabaseAt: 'bookLog_importedToDatabaseAt'
});

/**
 * アプリ名が Virtual Bookshelf だったころのキー名。どの名前も STORAGE_KEYS に同じ名前のキーがあること（移し先になる）。
 * このキーで保存されたデータは、ブラウザに残っているデータを取り込むために読むときに、migrateLegacyStorageKeys で STORAGE_KEYS へ移す。
 */
const LEGACY_STORAGE_KEYS = Object.freeze({
    library: 'virtualBookshelf_library',
    userData: 'virtualBookshelf_userData'
});

/**
 * 旧いキーと今のキーの両方にデータがあり、どちらを使えばよいか決められないことを表す。
 */
class StorageKeyConflictError extends Error {
    constructor(message) {
        super(message);
        this.name = 'StorageKeyConflictError';
    }
}

/**
 * 旧いキー名で保存されたデータを、今のキー名へ移す。
 *
 * 旧いキーだけにデータがあれば、今のキーへ写して旧いキーを消す。
 * 今のキーだけにデータがある、またはどちらにもないキーは何もしない。
 * 1 つでも両方にデータがあるキーがあれば、何も移さずに例外を投げる
 * （どちらかを選ぶと、もう片方のデータを失うため）。
 *
 * 前提: 蔵書・ユーザーデータを localStorage から読むより前に呼ぶこと。
 *
 * @param {Storage} storage - データを保存している場所。ブラウザでは window.localStorage
 * @throws {StorageKeyConflictError} 旧いキーと今のキーの両方にデータがある場合。
 *     メッセージに両方のキー名と直し方を含める
 */
function migrateLegacyStorageKeys(storage) {
    // 旧名のない新しいキーを STORAGE_KEYS に足しても困らないよう、旧いキーの側から対応を引く
    const keyPairs = Object.keys(LEGACY_STORAGE_KEYS).map(name => ({
        legacyKey: LEGACY_STORAGE_KEYS[name],
        currentKey: STORAGE_KEYS[name]
    }));
    const hasData = key => storage.getItem(key) !== null;

    const conflictingPairs = keyPairs.filter(({ legacyKey, currentKey }) => hasData(legacyKey) && hasData(currentKey));
    if (conflictingPairs.length > 0) {
        const keyList = conflictingPairs
            .map(({ legacyKey, currentKey }) => `「${legacyKey}」と「${currentKey}」`)
            .join('、');
        throw new StorageKeyConflictError(
            `ブラウザに、旧い名前と新しい名前の両方でデータが保存されています: ${keyList}。` +
            'どちらを残すか決めて、もう片方をブラウザの開発者ツール（Application → Local Storage）で消してから、ページを開き直してください。'
        );
    }

    keyPairs
        .filter(({ legacyKey }) => hasData(legacyKey))
        .forEach(({ legacyKey, currentKey }) => {
            storage.setItem(currentKey, storage.getItem(legacyKey));
            storage.removeItem(legacyKey);
        });
}

export { STORAGE_KEYS, LEGACY_STORAGE_KEYS, StorageKeyConflictError, migrateLegacyStorageKeys };
