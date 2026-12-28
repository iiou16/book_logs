// データをブラウザ（localStorage）に保存していたころのデータと、蔵書ファイルを、保存先（サーバーのデータベース）へ取り込む
import { createEmptyLibrary, createLibraryFromFile } from '../domain/library.js';
import { createDefaultUserData, createUserDataFromLibraryFile, readStoredUserData } from '../domain/user-data.js';

/**
 * 保存先へ取り込むデータ。
 * @typedef {Object} LegacyData
 * @property {import('../domain/library.js').Library} library - 蔵書
 * @property {import('../domain/user-data.js').UserData} userData - 本棚・メモ・並び順・シリーズ設定・表示の設定。
 *     設定は、保存されていたまま（設定ファイルの値を重ねる前）である
 * @property {string[]|null} knownKindleBookIds - 自動の取り込みで確かめ済みの、Kindle の本の ID。
 *     ブラウザに保存していなければ null
 */

/**
 * データをブラウザに保存していたころのデータの置き場所。
 * @typedef {Object} LegacyStorage
 * @property {() => {library: import('../domain/library.js').Library|null, userData: Object|null, knownKindleBookIds: string[]|null}} load -
 *     ブラウザに残っているデータを読む。保存していないものは null。壊れていれば例外
 * @property {() => boolean} hasUnimportedData - 保存先へ取り込んでいないデータが、ブラウザに残っているか
 * @property {(markedAt: Date) => void} markImported - ブラウザに残っているデータに、取り込み済みの印を付ける。データは消さない
 */

/**
 * 取り込むデータの読み取り元と、取り込み先。
 * @typedef {Object} LegacyImportSources
 * @property {import('./library-session.js').LibraryRepository} repository - 取り込み先
 * @property {LegacyStorage} legacyStorage - ブラウザに残っているデータ
 * @property {(options: {useCache: boolean}) => Promise<import('../domain/library-file.js').ParsedLibraryFile|null>} fetchLibraryFileOrNull -
 *     蔵書ファイルを読む関数。ファイルがなければ null
 */

/**
 * ブラウザに残っているデータと蔵書ファイルから、取り込むデータを組み立てる。
 *
 * 蔵書とユーザーデータは、ブラウザに残っているものを使う。残っていないほうだけを蔵書ファイルから補い、
 * 蔵書ファイルもなければ空にする。蔵書ファイルは、補うものがあるときだけ読む。
 *
 * @param {Pick<LegacyImportSources, 'legacyStorage'|'fetchLibraryFileOrNull'>} sources
 * @param {Date} readAt - 新しく作るユーザーデータに書く、作った日時
 * @returns {Promise<LegacyData>}
 * @throws ブラウザに残っているデータか蔵書ファイルが読めないとき、形が不正なときに、読んだ側の例外をそのまま投げる
 */
async function readLegacyData({ legacyStorage, fetchLibraryFileOrNull }, readAt) {
    const stored = legacyStorage.load();
    const needsLibraryFile = stored.library === null || stored.userData === null;
    // 置き直したばかりの蔵書ファイルを読み落とさないように、ブラウザのキャッシュを使わない
    const libraryFile = needsLibraryFile ? await fetchLibraryFileOrNull({ useCache: false }) : null;
    return {
        library: stored.library ?? createInitialLibrary(libraryFile),
        userData: stored.userData === null
            ? createInitialUserData(libraryFile, readAt)
            : readStoredUserData(stored.userData),
        knownKindleBookIds: stored.knownKindleBookIds
    };
}

/**
 * ブラウザに蔵書が残っていないときの、最初の蔵書を作る。
 * @param {import('../domain/library-file.js').ParsedLibraryFile|null} libraryFile
 * @returns {import('../domain/library.js').Library} 蔵書ファイルの蔵書。なければ空の蔵書
 */
function createInitialLibrary(libraryFile) {
    return libraryFile === null ? createEmptyLibrary() : createLibraryFromFile(libraryFile);
}

/**
 * ブラウザにユーザーデータが残っていないときの、最初のユーザーデータを作る。
 * @param {import('../domain/library-file.js').ParsedLibraryFile|null} libraryFile
 * @param {Date} createdAt
 * @returns {import('../domain/user-data.js').UserData} 蔵書ファイルに書かれたユーザーデータ。なければ空のユーザーデータ
 */
function createInitialUserData(libraryFile, createdAt) {
    return libraryFile === null
        ? createDefaultUserData(createdAt)
        : createUserDataFromLibraryFile(libraryFile, createdAt);
}

/**
 * ブラウザに残っているデータと蔵書ファイルを、保存先へ取り込む。
 *
 * 取り込めたら、ブラウザに残っているデータに、取り込み済みの印を付ける（ブラウザにデータがなかったなら、何も書かない）。
 * 取り込めなかったら、保存先も、ブラウザに残っているデータも変えない。
 *
 * @param {LegacyImportSources} sources
 * @param {Date} importedAt - 取り込んだ日時
 * @param {{replaceExisting: boolean}} options - replaceExisting が true なら、取り込み済みの保存先の中身を置き換える。
 *     false なら、取り込み済みのときに、保存先の例外で拒否する
 * @returns {Promise<LegacyData>} 取り込んだデータ
 * @throws 読めないとき、形が不正なとき、取り込めなかったとき、印を付けられなかったときに、読んだ側・書いた側の例外をそのまま投げる
 */
async function importLegacyData({ repository, legacyStorage, fetchLibraryFileOrNull }, importedAt, { replaceExisting }) {
    const hadBrowserData = legacyStorage.hasUnimportedData();
    const legacyData = await readLegacyData({ legacyStorage, fetchLibraryFileOrNull }, importedAt);
    await repository.importData(legacyData, { replaceExisting });
    if (hadBrowserData) {
        legacyStorage.markImported(importedAt);
    }
    return legacyData;
}

export { readLegacyData, importLegacyData };
