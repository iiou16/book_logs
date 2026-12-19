/**
 * 蔵書と設定をまるごと出し入れする操作（エクスポート、サーバーデータの適用、蔵書のクリア）のボタン。
 */
import { fetchLibraryFileOrNull } from '../adapters/data-file-source.js';
import { DataFileReadError, StoredDataWriteError } from '../adapters/errors.js';
import { downloadTextFile } from '../adapters/file-download.js';
import {
    InvalidBookRecordError, InvalidLibraryFileError, InvalidSettingsError, InvalidUserDataError
} from '../domain/errors.js';
import { InvalidSeriesOverrideError } from '../domain/series.js';
import {
    applyLibraryFile, clearAllLibraryData, createConfigFileData, createLibraryFileData
} from '../usecases/transfer-library.js';
import { confirmAction, showMessage } from './dialogs.js';

const JSON_INDENT = 2;
const JSON_MIME_TYPE = 'application/json';

/** サーバーの蔵書ファイルを適用できないときに投げられる例外。ファイルを読めない、中身が正しくない、保存できない、のいずれか */
const APPLY_FAILURE_ERRORS = [
    DataFileReadError, InvalidLibraryFileError, InvalidBookRecordError, InvalidUserDataError, InvalidSettingsError,
    InvalidSeriesOverrideError, StoredDataWriteError
];

const APPLY_CONFIRM_MESSAGE = `🔄 サーバーデータを適用しますか？

この操作により以下が行われます：
• library.json の内容でローカルデータを上書き
• 現在のブラウザに保存されている変更は失われます

別の端末で編集・エクスポートしたデータを
このブラウザに反映する場合に使用してください。`;

const CLEAR_CONFIRM_MESSAGE = `🗑️ 全データを完全にクリアしますか？

この操作により以下のデータが削除されます：
• 全ての書籍データ
• 全ての本棚設定
• 全ての評価・メモ
• 全ての並び順設定

この操作は元に戻せません。`;

/**
 * データの出し入れのボタンが、ほかの部品から受け取るもの。
 * @typedef {Object} DataTransferViewDependencies
 * @property {import('../usecases/library-session.js').LibrarySession} session - 蔵書とユーザーデータを読み、入れ替える
 * @property {function(): Date} getNow - 今の時刻を返す。書き出した日時と、適用した日時に使う
 * @property {function(): void} onServerDataApplied - サーバーデータを適用した後に呼ぶ処理。適用は、表示の設定も書き換える
 * @property {function(): void} onLibraryCleared - 蔵書をクリアした後に呼ぶ処理
 */

class DataTransferView {
    /**
     * @param {DataTransferViewDependencies} dependencies
     */
    constructor(dependencies) {
        Object.assign(this, dependencies);
    }

    /** ボタンの処理を登録する。起動時に 1 度だけ呼ぶ。 */
    bindControls() {
        document.getElementById('export-unified').addEventListener('click', () => this.exportLibrary());
        document.getElementById('export-settings').addEventListener('click', () => this.exportSettings());
        document.getElementById('sync-from-server').addEventListener('click', () => this.applyServerData());
        document.getElementById('clear-library').addEventListener('click', () => this.clearLibrary());
    }

    /** 蔵書とユーザーデータを、蔵書ファイル（library.json）として書き出す。 */
    exportLibrary() {
        const content = JSON.stringify(createLibraryFileData(this.session, this.getNow()), null, JSON_INDENT);
        downloadTextFile({ filename: 'library.json', content, mimeType: JSON_MIME_TYPE });
        showMessage('📦 library.json をエクスポートしました！');
    }

    /** 表示の設定を、設定ファイル（config.json）として書き出す。 */
    exportSettings() {
        const content = JSON.stringify(createConfigFileData(this.session), null, JSON_INDENT);
        downloadTextFile({ filename: 'config.json', content, mimeType: JSON_MIME_TYPE });
        showMessage('⚙️ config.json をエクスポートしました！\nこのファイルをdata/config.jsonとして配置すると、デフォルト設定として適用されます。');
    }

    /**
     * 確かめたうえで、蔵書とユーザーデータを、サーバーの蔵書ファイル（data/library.json）の内容に入れ替える。
     * 適用できないときは、理由を知らせる。そのとき、蔵書もユーザーデータも変わらない。
     */
    async applyServerData() {
        if (!confirmAction(APPLY_CONFIRM_MESSAGE)) {
            return;
        }

        try {
            const libraryFile = await fetchLibraryFileOrNull({ useCache: false });
            if (libraryFile === null) {
                throw new DataFileReadError('data/library.json がないか、中身が空です');
            }
            await applyLibraryFile(this.session, libraryFile, this.getNow());
        } catch (error) {
            if (!APPLY_FAILURE_ERRORS.some(errorClass => error instanceof errorClass)) {
                throw error;
            }
            showMessage(`❌ サーバーデータの適用に失敗しました:\n${error.message}`);
            return;
        }
        this.onServerDataApplied();
        showMessage(`✅ サーバーデータを適用しました！\n\n📚 ${this.session.books.length}冊の書籍データを読み込みました。`);
    }

    /** 確かめたうえで、蔵書と、本に付いていたデータをすべて消す。 */
    async clearLibrary() {
        if (!confirmAction(CLEAR_CONFIRM_MESSAGE)) {
            return;
        }
        await clearAllLibraryData(this.session);
        this.onLibraryCleared();
        showMessage('✅ 全データを完全にクリアしました');
    }
}

export { DataTransferView };
