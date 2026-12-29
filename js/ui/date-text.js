/**
 * 時刻を、画面に出す日付の文字にする。
 */

/** 購入日を持たない本に、日付の代わりに出す文字 */
const UNKNOWN_ACQUIRED_DATE_LABEL = '不明';

/**
 * 本の購入日を、画面に出す文字にする。
 *
 * 蔵書ファイルや Kindle のファイルから読んだ本は、購入日を持たないことがある。
 * そのときは、日付に見える文字を作らずに、分からないことをそのまま返す。
 *
 * @param {number|null|undefined} acquiredTime - 本の購入日（1970 年からのミリ秒）
 * @returns {string} ブラウザの時間帯での、日本の書き方の日付。例: 2025/9/3。有限の数でなければ「不明」
 */
function formatAcquiredDate(acquiredTime) {
    if (!Number.isFinite(acquiredTime)) {
        return UNKNOWN_ACQUIRED_DATE_LABEL;
    }
    return new Date(acquiredTime).toLocaleDateString('ja-JP');
}

export { formatAcquiredDate };
