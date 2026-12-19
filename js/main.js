// アプリの起動。部品を作ってつなぐだけにして、処理は各モジュールに置く
import { StoredDataWriteError } from './adapters/errors.js';
import {
    BookNotFoundError, BookshelfNotFoundError, DuplicateBookError, InvalidBookRecordError, InvalidSettingsError,
    SeriesNotFoundError
} from './domain/errors.js';
import { InvalidSeriesOverrideError } from './domain/series.js';
import { SnapshotListenerError } from './usecases/library-session.js';
import { showMessage } from './ui/dialogs.js';
import { InvalidHtmlValueError } from './ui/html.js';
import { STORAGE_KEYS } from './adapters/storage-keys.js';
import { BookLogApp, LazyLoader } from './bookshelf.js';

// E2E テストが保存先のキー名を読むために置く
window.STORAGE_KEYS = STORAGE_KEYS;

/** 蔵書やユーザーデータを変える操作が、変えられなかったときに投げる例外 */
const REJECTED_OPERATION_ERRORS = [
    BookNotFoundError, BookshelfNotFoundError, DuplicateBookError, InvalidBookRecordError, InvalidSettingsError,
    InvalidSeriesOverrideError, SeriesNotFoundError
];

/**
 * 蔵書やユーザーデータを変える操作の失敗を、どの操作から起きても利用者に知らせる。
 * 操作は画面のあちこちから呼ばれるため、呼び出し元で受けられなかった失敗をここで受ける。
 * 知らせないと、画面の入力だけが変わり、データは変わっていないことに気づけない。
 * @param {unknown} error - 画面のどこにも受けられずに届いた例外
 */
function notifyIfOperationFailed(error) {
    if (error instanceof StoredDataWriteError) {
        showMessage(`❌ ${error.message}\n\n今の変更は保存されていません。ページを再読み込みすると、最後に保存できた状態に戻ります。`);
    } else if (error instanceof SnapshotListenerError) {
        showMessage(`❌ ${error.message}`);
    } else if (error instanceof InvalidHtmlValueError) {
        showMessage(`❌ 画面を表示できませんでした: ${error.message}\n\n蔵書のデータに、文字や数でない値が入っている可能性があります。`);
    } else if (REJECTED_OPERATION_ERRORS.some(errorClass => error instanceof errorClass)) {
        showMessage(`❌ 操作を反映できませんでした: ${error.message}\n\nページを再読み込みすると、保存されている状態に戻ります。`);
    }
}

window.addEventListener('error', event => notifyIfOperationFailed(event.error));
window.addEventListener('unhandledrejection', event => notifyIfOperationFailed(event.reason));

document.addEventListener('DOMContentLoaded', () => {
    // E2E テストが、アプリの本体をこの名前で参照する
    window.bookshelf = new BookLogApp();
    window.lazyLoader = new LazyLoader();

    // 本のカードは後から足されるため、足されるたびに遅延読み込みの対象に加える
    const mutationObserver = new MutationObserver(() => {
        window.lazyLoader.observe();
    });

    mutationObserver.observe(document.getElementById('bookshelf'), {
        childList: true,
        subtree: true
    });
});
