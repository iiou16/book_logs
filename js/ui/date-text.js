/**
 * 時刻を、画面に出す日付の文字にする。
 */

/**
 * 時刻を、日本の書き方の日付にする。
 * @param {number} time - 1970 年からのミリ秒。数でない値を渡すと、日付でない文字や誤った日付になるので、呼ぶ側で確かめておく
 * @returns {string} ブラウザの時間帯での日付。例: 2025/9/3
 */
function formatDate(time) {
    return new Date(time).toLocaleDateString('ja-JP');
}

export { formatDate };
