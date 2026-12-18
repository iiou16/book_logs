// アプリの起動。部品を作ってつなぐだけにして、処理は各モジュールに置く
import { STORAGE_KEYS } from './adapters/storage-keys.js';
import { BookLogApp, LazyLoader } from './bookshelf.js';

// E2E テストが保存先のキー名を読むために置く
window.STORAGE_KEYS = STORAGE_KEYS;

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
