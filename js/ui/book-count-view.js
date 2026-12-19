// 蔵書の冊数の表示
/**
 * 蔵書の冊数を、サイドバーの統計に出す。
 * @param {number} bookCount - 蔵書の冊数
 */
function showBookCount(bookCount) {
    document.getElementById('total-books').textContent = bookCount.toLocaleString();
}

export { showBookCount };
