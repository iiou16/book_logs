// データをブラウザ（localStorage）に保存していたころのデータと、蔵書ファイルを、保存先（サーバーのデータベース）へ取り込む
import { IncompleteLegacyDataError } from '../domain/errors.js';
import { createEmptyLibrary, createLibraryFromFile } from '../domain/library.js';
import { SeriesManager } from '../domain/series.js';
import { normalizeSettings } from '../domain/settings.js';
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
 * @property {() => boolean} hasUnimportedData - 保存先へ取り込んでいない蔵書かユーザーデータが、ブラウザに残っているか
 * @property {(markedAt: Date) => void} markImported - ブラウザに残っているデータに、取り込み済みの印を付ける。データは消さない
 * @property {() => void} unmarkImported - 取り込み済みの印を消す
 */

/**
 * 取り込むデータの読み取り元と、取り込み先。
 * @typedef {Object} LegacyImportSources
 * @property {import('./library-session.js').LibraryRepository} repository - 取り込み先
 * @property {LegacyStorage} legacyStorage - ブラウザに残っているデータ
 * @property {(options: {useCache: boolean}) => Promise<import('../domain/library-file.js').ParsedLibraryFile|null>} fetchLibraryFileOrNull -
 *     蔵書ファイルを読む関数。ファイルがなければ null
 * @property {() => Promise<Object>} fetchConfig - 設定ファイルを読む関数。取り込むデータの設定に重ねて、
 *     起動できる値になるかを確かめるために使う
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
 * ブラウザに残っているデータだけから、保存先を置き換えるデータを組み立てる。
 *
 * 蔵書ファイルからは補わない。補うと、利用者が「このブラウザのデータ」と思って選んだ置き換えで、
 * 保存先の蔵書やメモが、蔵書ファイルの内容や空のデータに置き換わってしまうためである。
 *
 * @param {LegacyStorage} legacyStorage
 * @returns {LegacyData}
 * @throws {IncompleteLegacyDataError} 蔵書とユーザーデータのどちらかが、ブラウザに残っていないとき
 * @throws ブラウザに残っているデータが読めないとき、形が不正なときに、読んだ側の例外をそのまま投げる
 */
function readBrowserDataForReplacement(legacyStorage) {
    const stored = legacyStorage.load();
    if (stored.library === null || stored.userData === null) {
        const missing = stored.library === null ? '蔵書' : 'メモ・本棚などのユーザーデータ';
        throw new IncompleteLegacyDataError(
            `このブラウザには${missing}が残っていないため、このブラウザのデータだけでは置き換えられません`
        );
    }
    return {
        library: stored.library,
        userData: readStoredUserData(stored.userData),
        knownKindleBookIds: stored.knownKindleBookIds
    };
}

/**
 * 取り込むデータで、アプリを起動できることを確かめる。
 *
 * 保存先は、設定の値やシリーズ設定の中身を確かめずに受け取る。起動できないデータを取り込むと、
 * 保存先が取り込み済みになった後で起動に失敗し、元のデータを直しても読み直されなくなる。
 *
 * @param {LegacyData} legacyData - 取り込むデータ
 * @param {Object} config - 設定ファイルの設定。起動のときと同じく、取り込むデータの設定に重ねて確かめる
 * @throws {import('../domain/errors.js').InvalidSettingsError} 設定の値が不正なとき
 * @throws {import('../domain/series.js').InvalidSeriesOverrideError} 手動のシリーズ設定の形が不正なとき
 */
function assertStartableData(legacyData, config) {
    normalizeSettings({ ...legacyData.userData.settings, ...config });
    new SeriesManager().assertValidSeriesOverrides(legacyData.userData.seriesOverrides);
}

/**
 * ブラウザに残っているデータを、保存先へ取り込む。
 *
 * 取り込めたら、ブラウザに残っているデータに、取り込み済みの印が付いている（ブラウザに蔵書もユーザーデータもなかったなら、
 * 何も書かない）。読めなかったとき、値が不正だったとき、保存先が取り込みを断ったときは、
 * 保存先も、ブラウザに残っているデータも変えない。
 *
 * @param {LegacyImportSources} sources
 * @param {Date} importedAt - 取り込んだ日時
 * @param {{replaceExisting: boolean}} options - replaceExisting が false なら、まだ何も取り込んでいない保存先へ取り込む。
 *     ブラウザに残っていない蔵書やユーザーデータは蔵書ファイルから補い、保存先が取り込み済みなら、保存先の例外で拒否する。
 *     true なら、取り込み済みの保存先の中身を、ブラウザに残っているデータだけで置き換える
 * @returns {Promise<LegacyData>} 取り込んだデータ
 * @throws {IncompleteLegacyDataError} 置き換えるときに、蔵書とユーザーデータのどちらかが、ブラウザに残っていないとき
 * @throws 読めないとき、形や値が不正なとき、印を付けられなかったとき、取り込めなかったときに、読んだ側・書いた側の例外をそのまま投げる
 */
async function importLegacyData(sources, importedAt, { replaceExisting }) {
    const { repository, legacyStorage, fetchLibraryFileOrNull, fetchConfig } = sources;
    const hadBrowserData = legacyStorage.hasUnimportedData();
    const legacyData = replaceExisting
        ? readBrowserDataForReplacement(legacyStorage)
        : await readLegacyData({ legacyStorage, fetchLibraryFileOrNull }, importedAt);
    assertStartableData(legacyData, await fetchConfig());
    // 印は、取り込みより先に付ける。後に付けると、取り込めたのに印を書けなかったときに、
    // 保存先が変わったことを呼び出し元が知らないまま、古い内容で動き続けてしまう
    if (hadBrowserData) {
        legacyStorage.markImported(importedAt);
    }
    try {
        await repository.importData(legacyData, { replaceExisting });
    } catch (error) {
        if (hadBrowserData) {
            legacyStorage.unmarkImported();
        }
        throw error;
    }
    return legacyData;
}

export { readLegacyData, importLegacyData };
