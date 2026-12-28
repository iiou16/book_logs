// 起動中の表示と、起動に失敗したときの表示
import {
    CorruptStoredDataError, DataFileReadError, StoredDataReadError, StoredDataWriteError
} from '../adapters/errors.js';
import { StorageKeyConflictError } from '../adapters/storage-keys.js';
import { InvalidLibraryFileError, InvalidSettingsError, InvalidUserDataError } from '../domain/errors.js';
import { InvalidSeriesOverrideError } from '../domain/series.js';
import { html, setHtml } from './html.js';

/** 起動時にデータを読めないか、中身が不正なときの例外。理由をメッセージに持つ */
const STARTUP_DATA_ERRORS = [
    DataFileReadError, StoredDataReadError, InvalidLibraryFileError, InvalidUserDataError, InvalidSettingsError,
    InvalidSeriesOverrideError
];

/**
 * 起動に失敗した理由を、画面に出す文にする。
 * @param {unknown} error - 起動の途中で投げられた例外
 * @returns {string} 利用者に見せる文
 */
function describeStartupError(error) {
    // キーの衝突は利用者が自分で直すしかないため、直し方を含むメッセージをそのまま見せる
    if (error instanceof StorageKeyConflictError) {
        return error.message;
    }
    // ブラウザに残っているデータは、利用者が開発者ツールで直すしかないため、直し方を添える
    if (error instanceof CorruptStoredDataError) {
        return `ブラウザに残っているデータを、データベースへ取り込めませんでした。${error.message}。`
            + 'ブラウザの開発者ツールで、このキーの値を控えてからキーを削除し、ページを再読み込みしてください。'
            + '削除したデータは、data/library.json があればそこから読み直します。';
    }
    // 起動の途中で書くのは、最初の取り込み（ブラウザへの取り込み済みの印と、データベースへの保存）だけである。元のデータが残っていることを伝える
    if (error instanceof StoredDataWriteError) {
        return `データベースへの取り込みに失敗しました。${error.message}。`
            + 'ブラウザに残っているデータと data/library.json は、そのまま残っています。原因を直してから、ページを再読み込みしてください。';
    }
    // データのどこが不正かが分からないと直せないため、理由を添える
    if (STARTUP_DATA_ERRORS.some(errorClass => error instanceof errorClass)) {
        return `データの読み込みに失敗しました。${error.message}`;
    }
    return 'データの読み込みに失敗しました。';
}

/**
 * 起動に失敗したことを、本の一覧の場所に出す。
 * @param {unknown} error - 起動の途中で投げられた例外
 */
function showStartupError(error) {
    setHtml(document.getElementById('bookshelf'), html`<div class="error-message">❌ ${describeStartupError(error)}</div>`);
}

/** 読み込み中の表示を消す。起動が終わったときと、起動に失敗したときに呼ぶ。 */
function hideLoading() {
    document.getElementById('loading').style.display = 'none';
}

export { hideLoading, showStartupError };
