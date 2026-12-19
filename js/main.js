// アプリの起動。部品を作ってつなぐだけにして、処理は各モジュールに置く
import { StoredDataWriteError } from './adapters/errors.js';
import { STORAGE_KEYS } from './adapters/storage-keys.js';
import { BookLogApp, LazyLoader } from './bookshelf.js';

// E2E テストが保存先のキー名を読むために置く
window.STORAGE_KEYS = STORAGE_KEYS;

/**
 * 保存の失敗を、どの操作から起きても利用者に知らせる。
 * 保存は画面のあちこちの操作から呼ばれるため、呼び出し元で受けられなかった失敗をここで受ける。
 * @param {unknown} error - 画面のどこにも受けられずに届いた例外
 */
function notifyIfSaveFailed(error) {
    if (error instanceof StoredDataWriteError) {
        alert(`❌ ${error.message}\n\n今の変更は保存されていません。ページを再読み込みすると、最後に保存できた状態に戻ります。`);
    }
}

window.addEventListener('error', event => notifyIfSaveFailed(event.error));
window.addEventListener('unhandledrejection', event => notifyIfSaveFailed(event.reason));

document.addEventListener('DOMContentLoaded', () => {
    // 画面に埋め込んだ onclick 属性と E2E テストが、アプリの本体をこの名前で参照する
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
