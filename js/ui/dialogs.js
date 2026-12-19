/**
 * 利用者への通知と確認の窓口。
 * 画面のコードがブラウザのダイアログを直接呼ばないことで、出し方を変えるときに直す場所を 1 つにする。
 */

/**
 * 利用者に知らせ、閉じられるまで待つ。
 * @param {string} message - 知らせる内容
 */
function showMessage(message) {
    window.alert(message);
}

/**
 * 利用者に、操作を続けてよいかを尋ねる。
 * @param {string} message - 尋ねる内容
 * @returns {boolean} 続けてよいと答えたら true、やめると答えたら false
 */
function confirmAction(message) {
    return window.confirm(message);
}

export { confirmAction, showMessage };
