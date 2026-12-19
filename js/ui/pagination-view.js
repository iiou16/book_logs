/**
 * 一覧のページ送り。
 */
import { html, setHtml } from './html.js';

/** 今のページの前後に、番号のボタンを何ページ分出すか */
const NEIGHBOR_PAGE_COUNT = 2;

/**
 * ページ送りのボタンを描く。
 * @param {HTMLElement} container - ボタンを置く要素。中身を置き換える
 * @param {{currentPage: number, totalPages: number}} pages - 今のページ（1 から数える）と、全部のページ数。
 *     1 ページしかないときは、何も出さない
 * @param {function(number): void} onSelectPage - ボタンを押したときに、移る先のページを渡して呼ぶ処理
 */
function renderPagination(container, { currentPage, totalPages }, onSelectPage) {
    if (totalPages === 1) {
        container.replaceChildren();
        return;
    }

    const pageNumbers = [];
    const lastNumber = Math.min(totalPages, currentPage + NEIGHBOR_PAGE_COUNT);
    for (let page = Math.max(1, currentPage - NEIGHBOR_PAGE_COUNT); page <= lastNumber; page++) {
        pageNumbers.push(page);
    }

    setHtml(container, html`
        <button class="previous-page" data-page="${currentPage - 1}">前へ</button>
        ${pageNumbers.map(page => html`
            <button class="${page === currentPage ? 'current-page' : ''}" data-page="${page}">${page}</button>
        `)}
        <button class="next-page" data-page="${currentPage + 1}">次へ</button>
    `);
    container.querySelector('.previous-page').disabled = currentPage === 1;
    container.querySelector('.next-page').disabled = currentPage === totalPages;
    container.querySelectorAll('button').forEach(button => {
        button.addEventListener('click', () => onSelectPage(Number(button.dataset.page)));
    });
}

export { renderPagination };
