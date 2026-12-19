/**
 * 共有ページ（公開する本棚を 1 枚の HTML にしたもの）の組み立て。
 */
import { DEFAULT_BOOKSHELF_EMOJI } from './bookshelf-label.js';
import { html } from './html.js';
import { renderMemoWithoutLineBreaks } from './memo-html.js';

/**
 * 共有ページのテンプレートに、知らない名前の置き換え箇所があることを表す。
 */
class InvalidSharedPageTemplateError extends Error {
    /**
     * @param {string} message - どの置き換え箇所が知らないものかを含むメッセージ
     */
    constructor(message) {
        super(message);
        this.name = 'InvalidSharedPageTemplateError';
    }
}

/**
 * 共有ページに載せる本。
 * @typedef {Object} SharedPageBook
 * @property {import('../domain/book.js').BookRecord} book
 * @property {import('../domain/library-file.js').BookNote|undefined} note - 本のメモと星評価。付けていなければ undefined
 * @property {string} linkUrl - 表紙を押したときに開く、ストアの URL。URL を作れない本では、移動しないリンク（'#'）
 * @property {string} coverImageUrl - 表紙の画像の URL
 */

/**
 * 共有ページに載せるもの。
 * @typedef {Object} SharedPageContent
 * @property {import('../domain/user-data.js').Bookshelf} bookshelf - 共有する本棚
 * @property {SharedPageBook[]} books - 本棚の本。この順に並べる
 * @property {string} pageUrl - 共有ページを公開したときの URL
 * @property {string} emptyBookshelfImageUrl - 本が 1 冊もない本棚の、代表の画像に使う URL
 * @property {Date} generatedAt - 共有ページを作った日時。作った日のない本棚（古い版で作った本棚）の日付に使う
 */

/**
 * 日付を「2026年1月5日」の形にする。
 * @param {Date} date
 * @returns {string} ブラウザのタイムゾーンでの日付
 */
function formatDate(date) {
    return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
}

/**
 * 本の一覧の HTML を作る。
 * @param {SharedPageBook[]} books
 * @returns {import('./html.js').SafeHtml}
 */
function renderBooks(books) {
    return html`${books.map(({ book, note, linkUrl, coverImageUrl }) => {
        // 星評価とメモは、付けていない本にはない
        const rating = note?.rating ?? 0;
        const memo = note?.memo ?? '';
        return html`
            <div class="static-book-item">
                <a href="${linkUrl}" target="_blank" rel="noopener noreferrer">
                    <img class="static-book-cover"
                         src="${coverImageUrl}"
                         alt="${book.title}"
                         loading="lazy">
                </a>
                <div class="static-book-info">
                    <div class="static-book-title">${book.title}</div>
                    <div class="static-book-author">${book.authors}</div>
                    ${rating > 0 ? html`<div class="static-book-rating">${'⭐'.repeat(rating)}</div>` : ''}
                    ${memo === '' ? '' : html`<div class="static-book-memo">${renderMemoWithoutLineBreaks(memo)}</div>`}
                </div>
            </div>
        `;
    })}`;
}

/**
 * テンプレートの置き換え箇所に、本棚と本の値を埋め込んで、共有ページの HTML を作る。
 * @param {string} template - 共有ページのテンプレート。{{名前}} の形の置き換え箇所を持つ
 * @param {SharedPageContent} content
 * @returns {string} 共有ページの HTML。本棚と本の値は、エスケープして埋め込む
 * @throws {InvalidSharedPageTemplateError} テンプレートに、知らない名前の置き換え箇所があるとき
 */
function buildSharedPageHtml(template, { bookshelf, books, pageUrl, emptyBookshelfImageUrl, generatedAt }) {
    // 古い版で作った本棚には、作った日時がない
    const createdAt = bookshelf.createdAt === undefined ? generatedAt : new Date(bookshelf.createdAt);
    const replacements = {
        BOOKSHELF_NAME: html`${bookshelf.name}`,
        BOOKSHELF_DESCRIPTION: html`${bookshelf.description || `${bookshelf.name}の本棚です`}`,
        BOOKSHELF_EMOJI: html`${bookshelf.emoji || DEFAULT_BOOKSHELF_EMOJI}`,
        BOOKSHELF_URL: html`${pageUrl}`,
        BOOKSHELF_COVER_IMAGE: html`${books.length === 0 ? emptyBookshelfImageUrl : books[0].coverImageUrl}`,
        TOTAL_BOOKS: html`${books.length}`,
        CREATED_DATE: html`${formatDate(createdAt)}`,
        BOOKS_HTML: renderBooks(books)
    };

    // 入れた値に {{名前}} や $ が含まれていても、もう一度置き換えないよう、テンプレートを 1 回だけ走査する
    return template.replace(/\{\{([A-Z_]+)\}\}/g, (placeholder, name) => {
        if (!Object.hasOwn(replacements, name)) {
            throw new InvalidSharedPageTemplateError(`共有ページのテンプレートに、知らない置き換え箇所があります: ${placeholder}`);
        }
        return String(replacements[name]);
    });
}

export { InvalidSharedPageTemplateError, buildSharedPageHtml };
