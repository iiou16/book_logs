/**
 * 一覧とシリーズ詳細に並べる、本とシリーズのカード。
 */
import { formatDate } from './date-text.js';
import { html, setHtml } from './html.js';
import { renderMemo } from './memo-html.js';

/** カードに出すメモの最大文字数（表示モード別）。超えた分は「...」にする */
const COVER_VIEW_MEMO_MAX_LENGTH = 300;
const LIST_VIEW_MEMO_MAX_LENGTH = 400;
/** メモを途中で切るとき、行の残りがこの文字数以下なら、その行は出さずに「...」だけにする */
const MIN_TRUNCATED_LINE_LENGTH = 10;
/** 購入日を持たない本のカードに、日付の代わりに出す文字 */
const UNKNOWN_ACQUIRED_DATE_LABEL = '不明';

/**
 * 本のリンク先。
 * @typedef {Object} BookLinkTargets
 * @property {string} coverUrl - 表紙を押したときの移動先。Kindle の本なら Kindle for Web、それ以外はストアのページ
 * @property {string|null} readerUrl - Kindle for Web の URL。Kindle の本以外では null
 * @property {string} storeUrl - ストアのページの URL。作れない本では '#'
 * @property {string} storeLabel - ストアへのリンクに出す文字
 */

/**
 * 本のカードに出すもの。
 * @typedef {Object} BookCardContent
 * @property {import('../domain/book.js').BookRecord} book
 * @property {{memo?: string}|undefined} note - 本のメモ。なければ undefined
 * @property {BookLinkTargets} linkTargets
 * @property {string|null} coverImageUrl - 表紙画像の URL。画像のない本は null
 */

function isCoverView(displayType) {
    return displayType === 'cover' || displayType === 'covers';
}

/**
 * メモを、カードに収まる長さに切って HTML にする。
 * @param {string} memo
 * @param {number} maxLength - 出す最大の文字数
 * @returns {import('./html.js').SafeHtml}
 */
function renderTruncatedMemo(memo, maxLength) {
    let text = '';
    let length = 0;
    for (const line of memo.split('\n')) {
        if (length + line.length > maxLength) {
            const remainingLength = maxLength - length;
            text += remainingLength > MIN_TRUNCATED_LINE_LENGTH ? `${line.substring(0, remainingLength)}...` : '...';
            break;
        }
        text += `${line}\n`;
        length += line.length + 1;
    }
    return renderMemo(text.trim());
}

function renderCover(coverImageUrl, displayType, { name, placeholderIcon }) {
    if (coverImageUrl !== null) {
        return html`<img class="book-cover lazy" data-src="${coverImageUrl}" alt="${name}">`;
    }
    return html`<div class="book-cover-placeholder">${isCoverView(displayType) ? name : placeholderIcon}</div>`;
}

/**
 * 購入日の行。
 * 蔵書ファイルや Kindle のファイルから読んだ本は、購入日を持たないことがある。
 * そのときは、日付に見える文字を作らずに、分からないことをそのまま出す。
 */
function renderAcquiredDate(acquiredTime) {
    const dateText = Number.isFinite(acquiredTime) ? formatDate(acquiredTime) : UNKNOWN_ACQUIRED_DATE_LABEL;
    return html`<div class="book-acquired-date">購入日: ${dateText}</div>`;
}

/**
 * リンク欄の先頭に置くリンク。
 * 本棚の Kindle の本はすべて購入済みなので、カードには「読む」だけを置く。商品ページへは詳細画面から移動できる。
 */
function renderPrimaryLink(linkTargets) {
    if (linkTargets.readerUrl) {
        return html`<a href="${linkTargets.readerUrl}" target="_blank" rel="noopener noreferrer" class="book-link reader-link">📖 読む</a>`;
    }
    return html`<a href="${linkTargets.storeUrl}" target="_blank" rel="noopener noreferrer" class="book-link store-link">${linkTargets.storeLabel}</a>`;
}

/**
 * 本のカードを作る。
 *
 * 表紙は遅延読み込み（class="lazy" と data-src）で出すので、文書に入れた後で、遅延読み込みの監視を始めること。
 *
 * @param {BookCardContent} content
 * @param {string} displayType - 'covers'（または 'cover'）なら表紙表示、それ以外はリスト表示
 * @param {function(): void} onShowDetail - 「詳細」を押したときに呼ぶ処理
 * @returns {HTMLElement} class="book-item" の要素
 */
function createBookCardElement({ book, note, linkTargets, coverImageUrl }, displayType, onShowDetail) {
    const bookElement = document.createElement('div');
    bookElement.className = 'book-item';
    bookElement.dataset.bookId = book.bookId;
    const memoMaxLength = isCoverView(displayType) ? COVER_VIEW_MEMO_MAX_LENGTH : LIST_VIEW_MEMO_MAX_LENGTH;

    setHtml(bookElement, html`
        <div class="book-cover-container">
            <a href="${linkTargets.coverUrl}" target="_blank" rel="noopener noreferrer" class="book-cover-link">
                ${renderCover(coverImageUrl, displayType, { name: book.title, placeholderIcon: '📖' })}
            </a>
        </div>
        <div class="book-info">
            <div class="book-title">${book.title}</div>
            <div class="book-author">${book.authors}</div>
            ${renderAcquiredDate(book.acquiredTime)}
            <div class="book-links">
                ${renderPrimaryLink(linkTargets)}
                <a href="#" class="book-link detail-link">詳細</a>
            </div>
            ${note?.memo ? html`<div class="book-memo">📝 ${renderTruncatedMemo(note.memo, memoMaxLength)}</div>` : ''}
        </div>
    `);

    bookElement.querySelector('.detail-link').addEventListener('click', event => {
        event.preventDefault();
        onShowDetail();
    });
    return bookElement;
}

/**
 * シリーズのカードを作る。
 *
 * 表紙を押すとシリーズ詳細を開く。どの巻を読むかは詳細画面で選ぶので、特定の巻へのリンクは置かない。
 *
 * @param {{series: Object, latestVolumeBook: import('../domain/book.js').BookRecord, coverImageUrl: string|null}} content -
 *     series は一覧のシリーズ（絞り込みに残った巻 filteredVolumes を持つ）。
 *     latestVolumeBook は、シリーズの最新刊。カードには、この本の購入日を出す。
 *     coverImageUrl は、シリーズの表紙に出す巻の表紙画像の URL。画像がなければ null
 * @param {string} displayType - 'covers'（または 'cover'）なら表紙表示、それ以外はリスト表示
 * @param {function(): void} onShowDetail - 表紙を押したときに呼ぶ処理
 * @returns {HTMLElement} class="book-item series-item" の要素
 */
function createSeriesCardElement({ series, latestVolumeBook, coverImageUrl }, displayType, onShowDetail) {
    const seriesElement = document.createElement('div');
    seriesElement.className = 'book-item series-item';
    seriesElement.dataset.seriesId = series.seriesId;
    const totalVolumes = series.filteredVolumes ? series.filteredVolumes.length : series.totalVolumes;

    setHtml(seriesElement, html`
        <div class="book-cover-container series-cover-container">
            <div class="series-badge">全${totalVolumes}巻</div>
            <a href="#" class="book-cover-link series-cover-link" title="シリーズ詳細を開く">
                ${renderCover(coverImageUrl, displayType, { name: series.seriesName, placeholderIcon: '📚' })}
            </a>
        </div>
        <div class="book-info">
            <div class="book-title">${series.seriesName}</div>
            <div class="book-author">${series.authors}</div>
            ${renderAcquiredDate(latestVolumeBook.acquiredTime)}
        </div>
    `);

    seriesElement.querySelector('.series-cover-link').addEventListener('click', event => {
        event.preventDefault();
        onShowDetail();
    });
    return seriesElement;
}

export { createBookCardElement, createSeriesCardElement };
