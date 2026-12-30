// 日時を、このブラウザの時刻での日付にする
const DATE_PART_LENGTH = 2;

/**
 * @param {Date} date
 * @returns {string} このブラウザのタイムゾーンでの日付（YYYY-MM-DD）
 */
function toLocalDay(date) {
    const pad = value => String(value).padStart(DATE_PART_LENGTH, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export { toLocalDay };
