// 画面のどこにも受けられなかった、操作の失敗の知らせ
import { StoredDataWriteError } from '../adapters/errors.js';
import {
    BookNotFoundError, BookshelfNotFoundError, BookshelfRuleNotFoundError, DuplicateBookError,
    DuplicateBookshelfRuleError, InvalidBookRecordError, InvalidSettingsError, SeriesNotFoundError
} from '../domain/errors.js';
import { InvalidSeriesOverrideError } from '../domain/series.js';
import { SnapshotListenerError } from '../usecases/library-session.js';
import { showMessage } from './dialogs.js';
import { InvalidHtmlValueError } from './html.js';

/** 蔵書やユーザーデータを変える操作が、変えられなかったときに投げる例外 */
const REJECTED_OPERATION_ERRORS = [
    BookNotFoundError, BookshelfNotFoundError, BookshelfRuleNotFoundError, DuplicateBookError,
    DuplicateBookshelfRuleError, InvalidBookRecordError, InvalidSettingsError, InvalidSeriesOverrideError,
    SeriesNotFoundError
];

/**
 * 蔵書やユーザーデータを変える操作の失敗を、どの操作から起きても利用者に知らせる。
 * 操作は画面のあちこちから呼ばれるため、呼び出し元で受けられなかった失敗をここで受ける。
 * 知らせないと、画面の入力だけが変わり、データは変わっていないことに気づけない。
 * @param {unknown} error - 画面のどこにも受けられずに届いた例外。ここに挙げていない種類の例外には、何も出さない
 */
function notifyIfOperationFailed(error) {
    if (error instanceof StoredDataWriteError) {
        showMessage(`❌ ${error.message}\n\n今の変更は、画面には反映していません。ページを再読み込みすると、データベースに保存されている状態に戻ります。`);
    } else if (error instanceof SnapshotListenerError) {
        showMessage(`❌ ${error.message}`);
    } else if (error instanceof InvalidHtmlValueError) {
        showMessage(`❌ 画面を表示できませんでした: ${error.message}\n\n蔵書のデータに、文字や数でない値が入っている可能性があります。`);
    } else if (REJECTED_OPERATION_ERRORS.some(errorClass => error instanceof errorClass)) {
        showMessage(`❌ 操作を反映できませんでした: ${error.message}\n\nページを再読み込みすると、保存されている状態に戻ります。`);
    }
}

export { notifyIfOperationFailed };
