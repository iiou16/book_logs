/**
 * データベースへ取り込んでいないデータが、このブラウザに残っていることの知らせ。
 * データベースを、このブラウザのデータで置き換えるか、取り込まないかを、利用者が選ぶ。
 */
import { CorruptStoredDataError, DataFileReadError, StoredDataWriteError } from '../adapters/errors.js';
import { StorageKeyConflictError } from '../adapters/storage-keys.js';
import { IncompleteLegacyDataError, InvalidSettingsError, InvalidUserDataError } from '../domain/errors.js';
import { InvalidSeriesOverrideError } from '../domain/series.js';
import { confirmAction, showMessage } from './dialogs.js';

/** 置き換えられないときに投げられる例外。ブラウザのデータか設定ファイルを読めない、そろっていない、形や値が正しくない、保存できない、のいずれか */
const REPLACE_FAILURE_ERRORS = [
    CorruptStoredDataError, StorageKeyConflictError, DataFileReadError, IncompleteLegacyDataError, InvalidUserDataError,
    InvalidSettingsError, InvalidSeriesOverrideError, StoredDataWriteError
];

const REPLACE_CONFIRM_MESSAGE = `このブラウザに残っているデータで、データベースを置き換えますか？

この操作により以下が行われます：
• データベースの蔵書・メモ・本棚・並び順・シリーズ設定を、このブラウザのデータで上書き
• 今データベースにある内容は失われます

このブラウザのデータのほうが新しい場合に使用してください。`;

const DISMISS_CONFIRM_MESSAGE = `このブラウザに残っているデータを、取り込まないままにしますか？

データは消しませんが、この知らせは今後出なくなります。`;

/**
 * 知らせが、ほかの部品から受け取るもの。
 * @typedef {Object} LegacyDataNoticeViewDependencies
 * @property {import('../usecases/legacy-data.js').LegacyStorage} legacyStorage - ブラウザに残っているデータ
 * @property {function(): Promise<void>} replaceWithLegacyData - データベースを、ブラウザに残っているデータで置き換える。
 *     置き換えたら、取り込み済みの印も付ける
 * @property {function(): Date} getNow - 今の時刻を返す。取り込まないと決めた日時に使う
 * @property {function(): void} reloadPage - ページを読み込み直す。置き換えた後に呼ぶ
 */

class LegacyDataNoticeView {
    /**
     * @param {LegacyDataNoticeViewDependencies} dependencies
     */
    constructor(dependencies) {
        Object.assign(this, dependencies);
        this.notice = document.getElementById('legacy-data-notice');
    }

    /** ボタンの処理を登録する。起動時に 1 度だけ呼ぶ。 */
    bindControls() {
        document.getElementById('legacy-data-replace').addEventListener('click', () => this.replace());
        document.getElementById('legacy-data-dismiss').addEventListener('click', () => this.dismiss());
    }

    /** 取り込んでいないデータがブラウザに残っていれば、知らせを出す。 */
    showIfNeeded() {
        if (this.legacyStorage.hasUnimportedData()) {
            this.notice.style.display = 'flex';
        }
    }

    /**
     * 確かめたうえで、データベースを、このブラウザのデータで置き換え、ページを読み込み直す。
     * 置き換えられないときは、理由を知らせる。ブラウザのデータは変わらない。
     * データベースは、サーバーが置き換えを断ったときは変わらない（通信が途中で切れたときは、置き換わっている場合がある）。
     */
    async replace() {
        if (!confirmAction(REPLACE_CONFIRM_MESSAGE)) {
            return;
        }
        try {
            await this.replaceWithLegacyData();
        } catch (error) {
            if (!REPLACE_FAILURE_ERRORS.some(errorClass => error instanceof errorClass)) {
                throw error;
            }
            showMessage(`❌ データベースを置き換えられませんでした:\n${error.message}`);
            return;
        }
        showMessage('✅ このブラウザのデータで、データベースを置き換えました。ページを読み込み直します。');
        this.reloadPage();
    }

    /** 確かめたうえで、ブラウザに残っているデータを取り込まないと決め、知らせを消す。 */
    dismiss() {
        if (!confirmAction(DISMISS_CONFIRM_MESSAGE)) {
            return;
        }
        this.legacyStorage.markImported(this.getNow());
        this.notice.style.display = 'none';
    }
}

export { LegacyDataNoticeView };
