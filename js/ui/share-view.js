/**
 * 共有ページを作る画面と、作った共有ページを開く操作。
 */
import { fetchSharedPageTemplate } from '../adapters/data-file-source.js';
import { DataFileReadError } from '../adapters/errors.js';
import { downloadTextFile } from '../adapters/file-download.js';
import { listBookshelfBooks } from '../domain/book-list.js';
import { getBookshelf } from '../domain/user-data.js';
import { ALL_BOOKS_BOOKSHELF_ID } from './book-list-view.js';
import { formatBookshelfLabel } from './bookshelf-label.js';
import { showMessage } from './dialogs.js';
import { html, safeUrlOrNull, setHtml } from './html.js';
import { InvalidSharedPageTemplateError, buildSharedPageHtml } from './static-page-html.js';

const GENERATE_BUTTON_LABELS = { idle: '📄 静的ページを生成', generating: '生成中...' };

/**
 * アプリを置いている場所の URL を返す。共有ページは、この下の static/ に置いて公開する。
 * @returns {string} 末尾が「/」の URL
 */
function getAppBaseUrl() {
    return window.location.origin + window.location.pathname.replace('index.html', '');
}

/**
 * 本棚の共有ページを公開したときの URL を返す。
 * @param {string} bookshelfId
 * @returns {string}
 */
function buildSharedPageUrl(bookshelfId) {
    return `${getAppBaseUrl()}static/${bookshelfId}.html`;
}

/**
 * 共有ページの画面が、ほかの部品から受け取るもの。
 * @typedef {Object} ShareViewDependencies
 * @property {import('../usecases/library-session.js').LibrarySession} session - 本棚・本・メモを読み、作った共有ページの情報を本棚に保存する
 * @property {function(Object): {linkUrl: string, coverImageUrl: string}} describeSharedBook - 本の、共有ページに載せる
 *     ストアの URL（作れない本では '#'）と、表紙の画像の URL を返す
 * @property {function(): Date} getNow - 今の時刻を返す。共有ページを作った日時に使う
 */

class ShareView {
    /**
     * @param {ShareViewDependencies} dependencies
     */
    constructor(dependencies) {
        Object.assign(this, dependencies);
        this.modal = document.getElementById('static-share-modal');
        this.form = document.getElementById('share-generation-form');
        this.results = document.getElementById('share-results');
        this.resultsContent = this.results.querySelector('.share-result-content');
        this.generateButton = document.getElementById('generate-static-page');
        this.openButton = document.getElementById('view-static-page');
        /** @type {string|null} 共有ページを作る画面を開いている本棚の ID。画面を閉じている間は null */
        this.bookshelfId = null;
    }

    /** 画面のボタンの処理を登録する。起動時に 1 度だけ呼ぶ。 */
    bindControls() {
        document.getElementById('static-share-modal-close').addEventListener('click', () => this.close());
        document.getElementById('cancel-static-share').addEventListener('click', () => this.close());
        this.generateButton.addEventListener('click', () => this.generate());
        this.openButton.addEventListener('click', () => {
            this.openSharedPage(document.getElementById('bookshelf-selector').value);
        });
        this.resultsContent.addEventListener('click', event => {
            if (event.target.classList.contains('close-static-share')) {
                this.close();
            } else if (event.target.classList.contains('retry-static-share')) {
                this.showForm();
            }
        });
    }

    /**
     * 本棚の共有ページを作る画面を開き、そのまま共有ページを作る。
     * @param {string} bookshelfId
     * @returns {Promise<void>} 本棚がなければ BookshelfNotFoundError で拒否する
     */
    async open(bookshelfId) {
        // ない本棚の画面を開かないよう、本棚があることを先に確かめる
        getBookshelf(this.session.userData, bookshelfId);
        this.bookshelfId = bookshelfId;
        this.showForm();
        this.modal.classList.add('show');
        await this.generate();
    }

    close() {
        this.modal.classList.remove('show');
        this.bookshelfId = null;
    }

    /** 作るボタンのある欄を出して、結果の表示を消す。 */
    showForm() {
        this.resultsContent.replaceChildren();
        this.results.style.display = 'none';
        this.form.style.display = 'block';
    }

    /**
     * 結果の欄に内容を出して、作るボタンのある欄を隠す。
     * @param {import('./html.js').SafeHtml} content
     */
    showResults(content) {
        setHtml(this.resultsContent, content);
        this.form.style.display = 'none';
        this.results.style.display = 'block';
    }

    /**
     * 本棚の本を、共有ページに載せる形にする。
     * @param {import('../domain/user-data.js').Bookshelf} bookshelf
     * @returns {import('./static-page-html.js').SharedPageBook[]}
     */
    describeBooks(bookshelf) {
        const { notes, bookOrder } = this.session.userData;
        // 並び順は、利用者が並べた本棚にだけある
        const customOrder = bookOrder[bookshelf.id] ?? [];
        return listBookshelfBooks(this.session.books, bookshelf, customOrder)
            .map(book => ({ book, note: notes[book.bookId], ...this.describeSharedBook(book) }));
    }

    /**
     * 開いている本棚の共有ページを作って、ファイルとして書き出し、作ったページの情報を本棚に保存する。
     * テンプレートを読めないときと、テンプレートが正しくないときは、理由と、やり直すボタンを出す。
     * @returns {Promise<void>} 本棚がなくなっていれば BookshelfNotFoundError、保存できなければ StoredDataWriteError で拒否する
     */
    async generate() {
        const bookshelf = getBookshelf(this.session.userData, this.bookshelfId);
        const filename = `${bookshelf.id}.html`;
        const pageUrl = buildSharedPageUrl(bookshelf.id);
        const generatedAt = this.getNow();

        this.generateButton.disabled = true;
        this.generateButton.textContent = GENERATE_BUTTON_LABELS.generating;
        try {
            const books = this.describeBooks(bookshelf);
            const content = buildSharedPageHtml(await fetchSharedPageTemplate(), {
                bookshelf, books, pageUrl, generatedAt,
                emptyBookshelfImageUrl: `${getAppBaseUrl()}images/default-bookshelf-cover.png`
            });
            downloadTextFile({ filename, content, mimeType: 'text/html' });
            await this.session.updateBookshelf(bookshelf.id, {
                staticPageInfo: { filename, lastGenerated: generatedAt.toISOString(), url: pageUrl }
            });
            this.showGenerated({ bookshelf, bookCount: books.length, filename, pageUrl });
        } catch (error) {
            if (!(error instanceof DataFileReadError || error instanceof InvalidSharedPageTemplateError)) {
                throw error;
            }
            this.showGenerationError(error.message);
        } finally {
            this.generateButton.disabled = false;
            this.generateButton.textContent = GENERATE_BUTTON_LABELS.idle;
        }
    }

    /**
     * 共有ページを作れたことと、作ったページの情報を出す。
     * @param {{bookshelf: import('../domain/user-data.js').Bookshelf, bookCount: number, filename: string, pageUrl: string}} generated
     */
    showGenerated({ bookshelf, bookCount, filename, pageUrl }) {
        const safePageUrl = safeUrlOrNull(pageUrl);
        this.showResults(html`
            <div class="success-message">
                <h3>✅ 静的ページが生成されました！</h3>
                <div class="generation-info">
                    <p><strong>本棚:</strong> ${formatBookshelfLabel(bookshelf)}</p>
                    <p><strong>書籍数:</strong> ${bookCount}冊</p>
                    <p><strong>ファイル名:</strong> ${filename}</p>
                    <p><strong>公開URL:</strong> ${safePageUrl === null ? pageUrl : html`<a href="${safePageUrl}" target="_blank">${pageUrl}</a>`}</p>
                    <p><strong>注意:</strong> GitHubにpushした後にURLが有効になります</p>
                </div>

                <div class="form-actions">
                    <button class="btn btn-primary copy-static-page-url">📋 URLをコピー</button>
                    <button class="btn btn-secondary close-static-share">閉じる</button>
                </div>
            </div>
        `);
        this.resultsContent.querySelector('.copy-static-page-url').addEventListener('click', () => {
            navigator.clipboard.writeText(pageUrl);
        });
    }

    /**
     * 共有ページを作れなかったことと、やり直すボタンを出す。
     * @param {string} reason - 作れなかった理由
     */
    showGenerationError(reason) {
        this.showResults(html`
            <div class="error-message">
                <h3>❌ 生成に失敗しました</h3>
                <p>エラー: ${reason}</p>
                <button class="btn btn-secondary retry-static-share">再試行</button>
            </div>
        `);
    }

    /**
     * 共有ページを開くボタンを、公開する本棚を表示しているときだけ出す。
     * @param {string} bookshelfId - 表示している本棚の ID。全ての本を表示しているときは ALL_BOOKS_BOOKSHELF_ID
     */
    updateOpenButton(bookshelfId) {
        const isPublic = bookshelfId !== ALL_BOOKS_BOOKSHELF_ID && getBookshelf(this.session.userData, bookshelfId).isPublic;
        this.openButton.style.display = isPublic ? 'inline-block' : 'none';
    }

    /**
     * 本棚の共有ページを、別のタブで開く。公開しない本棚なら、そのことを知らせて開かない。
     * @param {string} bookshelfId
     * @throws {import('../domain/errors.js').BookshelfNotFoundError} 本棚がないとき
     */
    openSharedPage(bookshelfId) {
        if (!getBookshelf(this.session.userData, bookshelfId).isPublic) {
            showMessage('この本棚は公開されていません');
            return;
        }
        window.open(buildSharedPageUrl(bookshelfId), '_blank');
    }
}

export { ShareView };
