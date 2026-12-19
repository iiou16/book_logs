import { html } from './ui/html.js';
import { renderMemoWithoutLineBreaks } from './ui/memo-html.js';

/**
 * StaticBookshelfGenerator - 静的本棚ページ生成機能
 * 公開本棚を静的HTMLファイルとして書き出す。出力はアプリの CSS を相対パスで読むため、
 * アプリと同じ場所の static/ に置いて GitHub Pages などで配信する
 */
class StaticBookshelfGenerator {
    /**
     * @param {import('./book-manager.js').BookManager} bookManager - 本の検索と、本のリンク・表紙画像の URL に使う
     * @param {import('./usecases/library-session.js').LibrarySession} session - 本棚とメモを読むセッション
     */
    constructor(bookManager, session) {
        this.bookManager = bookManager;
        this.session = session;
        this.baseUrl = window.location.origin + window.location.pathname.replace('index.html', '');
    }

    /** @returns {import('./domain/user-data.js').UserData} 今のユーザーデータ */
    get userData() {
        return this.session.userData;
    }

    /**
     * 静的本棚ページを生成
     */
    async generateStaticBookshelf(bookshelfId, options = {}) {
        try {
            // 本棚情報を取得
            const bookshelf = this.userData.bookshelves?.find(b => b.id === bookshelfId);
            if (!bookshelf) {
                throw new Error('指定された本棚が見つかりません');
            }

            // 本棚に含まれる書籍を取得（getBookshelfBooksWithUserDataではなく、getBookshelfBooksを使う）
            const books = this.getBookshelfBooks(bookshelfId);

            // HTMLテンプレートを取得
            const template = await this.loadTemplate();

            // テンプレートに値を埋め込み
            const htmlContent = this.populateTemplate(template, bookshelf, books);

            // 静的ファイルとして保存
            const filename = `${bookshelfId}.html`;
            const url = await this.saveStaticFile(filename, htmlContent);

            return {
                success: true,
                filename: filename,
                url: url,
                bookshelf: bookshelf,
                totalBooks: books.length
            };

        } catch (error) {
            console.error('静的本棚生成エラー:', error);
            return {
                success: false,
                error: error.message
            };
        }
    }

    /**
     * 本棚の書籍を取得
     */
    getBookshelfBooks(bookshelfId) {
        const latestUserData = this.userData;

        const bookshelf = latestUserData.bookshelves?.find(b => b.id === bookshelfId);
        if (!bookshelf || !bookshelf.books) return [];

        // 本棚の書籍順序に従って取得
        let books = bookshelf.books
            .map(bookId => this.bookManager.findBookById(bookId))
            .filter(book => book !== undefined);

        // カスタム順序がある場合は適用
        const customOrder = latestUserData.bookOrder?.[bookshelfId];
        if (customOrder && customOrder.length > 0) {
            books.sort((a, b) => {
                const aIndex = customOrder.indexOf(a.bookId);
                const bIndex = customOrder.indexOf(b.bookId);
                
                if (aIndex === -1 && bIndex === -1) return 0; // Both not in custom order
                if (aIndex === -1) return 1; // a not in custom order, put at end
                if (bIndex === -1) return -1; // b not in custom order, put at end
                return aIndex - bIndex; // Both in custom order, use custom order
            });
        }

        return books;
    }



    /**
     * テンプレートファイルを読み込み
     */
    async loadTemplate() {
        try {
            const response = await fetch('templates/bookshelf-template.html');
            if (!response.ok) {
                throw new Error('テンプレートファイルの読み込みに失敗しました');
            }
            return await response.text();
        } catch (error) {
            // フォールバック: 基本的なテンプレートを返す
            return this.getBasicTemplate();
        }
    }

    /**
     * テンプレートの置き換え箇所に、本棚の値を埋め込む。
     * @param {string} template - 共有ページのテンプレート。{{名前}} の形の置き換え箇所を持つ
     * @param {Object} bookshelf - 共有する本棚
     * @param {Object[]} books - 本棚の本。この順に並べる
     * @returns {string} 共有ページの HTML。本棚と本の値は、エスケープして埋め込む
     * @throws {Error} テンプレートに、知らない名前の置き換え箇所があるとき
     */
    populateTemplate(template, bookshelf, books) {
        const now = new Date();
        const replacements = {
            BOOKSHELF_NAME: html`${bookshelf.name}`,
            BOOKSHELF_DESCRIPTION: html`${bookshelf.description || `${bookshelf.name}の本棚です`}`,
            BOOKSHELF_EMOJI: html`${bookshelf.emoji || '📚'}`,
            BOOKSHELF_URL: html`${this.baseUrl}static/${bookshelf.id}.html`,
            BOOKSHELF_COVER_IMAGE: html`${this.generateBookshelfCoverImage(books)}`,
            TOTAL_BOOKS: html`${books.length}`,
            CREATED_DATE: html`${this.formatDate(bookshelf.createdDate || now)}`,
            BOOKS_HTML: this.generateBooksHtml(books)
        };

        // 入れた値に {{名前}} や $ が含まれていても、もう一度置き換えないよう、テンプレートを 1 回だけ走査する
        return template.replace(/\{\{([A-Z_]+)\}\}/g, (placeholder, name) => {
            if (!Object.hasOwn(replacements, name)) {
                throw new Error(`共有ページのテンプレートに、知らない置き換え箇所があります: ${placeholder}`);
            }
            return String(replacements[name]);
        });
    }

    /**
     * 本の一覧の HTML を作る。
     * @param {Object[]} books - 並べる本
     * @returns {import('./ui/html.js').SafeHtml}
     */
    generateBooksHtml(books) {
        return html`${books.map(book => {
            const userNote = this.userData.notes?.[book.bookId];
            const rating = userNote?.rating || 0;
            const memo = userNote?.memo || '';
            const bookUrlInfo = this.bookManager.getBookUrl(book, this.userData.settings.affiliateId);
            const bookUrl = bookUrlInfo?.url || '#';

            return html`
                <div class="static-book-item">
                    <a href="${bookUrl}" target="_blank" rel="noopener noreferrer">
                        <img class="static-book-cover"
                             src="${this.bookManager.getProductImageUrl(book)}"
                             alt="${book.title}"
                             loading="lazy">
                    </a>
                    <div class="static-book-info">
                        <div class="static-book-title">${book.title}</div>
                        <div class="static-book-author">${book.authors}</div>
                        ${rating > 0 ? html`<div class="static-book-rating">${'⭐'.repeat(rating)}</div>` : ''}
                        ${memo ? html`<div class="static-book-memo">${renderMemoWithoutLineBreaks(memo)}</div>` : ''}
                    </div>
                </div>
            `;
        })}`;
    }

    /**
     * 本棚のカバー画像を生成（最初の数冊の表紙を使用）
     */
    generateBookshelfCoverImage(books) {
        if (books.length === 0) {
            return `${this.baseUrl}images/default-bookshelf-cover.png`;
        }

        // 最初の本の画像を代表として使用
        const firstBook = books[0];
        return this.bookManager.getProductImageUrl(firstBook);
    }

    /**
     * 静的ファイルとして保存（ダウンロード）
     */
    async saveStaticFile(filename, content) {
        const blob = new Blob([content], { type: 'text/html' });
        const url = URL.createObjectURL(blob);

        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.click();

        // URLを一定時間後に解放
        setTimeout(() => URL.revokeObjectURL(url), 5000);

        // 公開URLを返す（実際のデプロイ時のURL）
        return `${this.baseUrl}static/${filename}`;
    }

    /**
     * 基本的なテンプレート（フォールバック用）
     */
    getBasicTemplate() {
        return `<!DOCTYPE html>
<html lang="ja">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>{{BOOKSHELF_NAME}} - book_log</title>
    <meta property="og:title" content="{{BOOKSHELF_NAME}} - book_log">
    <meta property="og:description" content="{{BOOKSHELF_DESCRIPTION}}">
    <meta property="og:url" content="{{BOOKSHELF_URL}}">
    <link rel="stylesheet" href="../css/bookshelf.css">
</head>
<body>
    <div class="container">
        <h1>{{BOOKSHELF_EMOJI}} {{BOOKSHELF_NAME}}</h1>
        <p>{{BOOKSHELF_DESCRIPTION}}</p>
        <div class="books-grid">{{BOOKS_HTML}}</div>
    </div>
</body>
</html>`;
    }

    /**
     * 日付フォーマット
     */
    formatDate(date) {
        const d = new Date(date);
        return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
    }

    /**
     * 公開中の本棚一覧を取得
     */
    getPublicBookshelves() {
        return this.userData.bookshelves
            ?.filter(bookshelf => bookshelf.isPublic)
            .map(bookshelf => ({
                ...bookshelf,
                url: `${this.baseUrl}static/${bookshelf.id}.html`
            })) || [];
    }
}

export { StaticBookshelfGenerator };
