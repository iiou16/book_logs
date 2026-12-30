/**
 * 画面の状態（開いている画面、表示している月）を、URL の問い合わせの部分に持つための読み書き。
 * 読み込み直しても、同じ状態に戻れるようにする。
 */

/**
 * @param {string} name
 * @returns {string|null} URL にある値。なければ null
 */
function readUrlParam(name) {
    return new URLSearchParams(window.location.search).get(name);
}

/**
 * URL の値を 1 つ書き換える。ページは読み込み直さない。
 * @param {string} name
 * @param {string|null} value - null なら、その値を URL から消す
 * @param {{addHistory: boolean}} options - addHistory が true なら、ブラウザの「戻る」で前の値に戻れるように、履歴に足す
 */
function writeUrlParam(name, value, { addHistory }) {
    const url = new URL(window.location.href);
    if (value === null) {
        url.searchParams.delete(name);
    } else {
        url.searchParams.set(name, value);
    }
    if (addHistory) {
        window.history.pushState(null, '', url);
    } else {
        window.history.replaceState(null, '', url);
    }
}

export { readUrlParam, writeUrlParam };
