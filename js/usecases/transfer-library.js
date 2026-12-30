// 蔵書とユーザーデータをまるごと出し入れする操作（エクスポート、蔵書ファイルの適用、蔵書のクリア）
import { createEmptyLibrary, createLibraryFromFile } from '../domain/library.js';
import { getAutoAssign } from '../domain/bookshelf-auto-assign.js';
import { serializeLibraryFile } from '../domain/library-file.js';
import { normalizeSettings } from '../domain/settings.js';
import { SeriesManager } from '../domain/series.js';
import { clearBookData, createUserDataFromLibraryFile, getReadingCorrections } from '../domain/user-data.js';

/** 設定ファイルに書き出す、表示の設定の名前 */
const CONFIG_FILE_SETTINGS = Object.freeze([
    'defaultView', 'coverSize', 'booksPerPage', 'enableSeriesGrouping', 'seriesCoverVolume', 'showImagesInOverview',
    'sortOrder', 'sortDirection'
]);

/**
 * 今の状態から、蔵書ファイル（エクスポート）の中身を作る。
 * @param {import('./library-session.js').LibrarySession} session
 * @param {Date} exportedAt - 書き出した日時としてファイルに書く
 * @returns {Object} JSON にして書き出す、蔵書ファイルの中身
 */
function createLibraryFileData(session, exportedAt) {
    const { bookshelves, notes, bookOrder, seriesOverrides, settings } = session.userData;
    return serializeLibraryFile({
        books: session.books,
        notes,
        bookshelves,
        bookOrder,
        seriesOverrides,
        bookshelfAutoAssign: getAutoAssign(session.userData),
        readingCorrections: getReadingCorrections(session.userData),
        settings
    }, exportedAt);
}

/**
 * 蔵書とユーザーデータを、読み込んだ蔵書ファイルの内容にまるごと入れ替える。
 * 表示の設定は、今の設定に、ファイルに書かれた設定を重ねる。
 * @param {import('./library-session.js').LibrarySession} session
 * @param {import('../domain/library-file.js').ParsedLibraryFile} libraryFile
 * @param {Date} appliedAt - ファイルに書き出した日時がないときに、ユーザーデータに書く日時
 * @returns {Promise<void>} シリーズ設定が正しい形でなければ InvalidSeriesOverrideError、
 *     設定の値が不正なら InvalidSettingsError、本棚か、自動の振り分けの決まりと覚えが正しい形でないか、決まりや覚えが、ない本棚を指していれば
 *     InvalidUserDataError で拒否する。そのとき状態は変わらない
 */
function applyLibraryFile(session, libraryFile, appliedAt) {
    return session.applyChange(snapshot => {
        // 不正な設定を保存すると、以後の起動がすべて失敗するため、保存より前に確かめる
        new SeriesManager().assertValidSeriesOverrides(libraryFile.seriesOverrides);
        const userData = createUserDataFromLibraryFile(libraryFile, appliedAt);
        const settings = normalizeSettings({ ...snapshot.userData.settings, ...userData.settings });
        return { library: createLibraryFromFile(libraryFile), userData: { ...userData, settings } };
    });
}

/**
 * 蔵書を空にし、本に付いていたデータ（本棚・メモ・並び順・シリーズ設定・読書の履歴への直し）もすべて消す。表示の設定は残す。
 * @param {import('./library-session.js').LibrarySession} session
 * @returns {Promise<void>}
 */
function clearAllLibraryData(session) {
    return session.applyChange(snapshot => ({
        library: createEmptyLibrary(),
        userData: clearBookData(snapshot.userData)
    }));
}

/**
 * 今の表示の設定から、設定ファイル（data/config.json）の中身を作る。
 * @param {import('./library-session.js').LibrarySession} session
 * @returns {Object} JSON にして書き出す、設定ファイルの中身。アフィリエイト ID は、利用者ごとに決めるものなので入れない
 */
function createConfigFileData(session) {
    const { settings } = session.userData;
    return Object.fromEntries(CONFIG_FILE_SETTINGS.map(name => [name, settings[name]]));
}

export { createLibraryFileData, createConfigFileData, applyLibraryFile, clearAllLibraryData };
