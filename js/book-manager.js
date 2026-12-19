import { buildAmazonCoverImageUrl, isAmazonProductCode } from './domain/book.js';
import { safeUrlOrNull } from './ui/html.js';

// Amazon は外部サイトへの埋め込み（iframe）を禁じているため、この URL へのリンクは別タブ（target="_blank"）で開くこと
const KINDLE_READER_BASE_URL = 'https://read.amazon.co.jp/';

/** 表紙画像の URL を作れない本に出す、代わりの画像 */
const NO_COVER_IMAGE_PATH = 'images/no-cover.png';

/**
 * 本の表紙の URL と、ストアや Kindle for Web へのリンクを組み立てる。
 */
class BookManager {
    /**
     * @param {import('./usecases/library-session.js').LibrarySession} session - 蔵書の状態を持つセッション。
     *     蔵書の読み書きは、すべてこれを通す
     */
    constructor(session) {
        this.session = session;
    }

    /** @returns {import('./domain/library.js').Library} 今の蔵書。書き換えられない */
    get library() {
        return this.session.library;
    }

    /**
     * 表示・リンク用の有効なbookIdを取得
     */
    getEffectiveBookId(book) {
        return book.updatedBookId || book.bookId;
    }

    /**
     * 本の表紙画像の URL を返す。
     * @param {Object} book - 書籍オブジェクト。productImage と、商品コードを参照する
     * @returns {string} 本に入っている画像の URL が https: か http: ならその URL。
     *     そうでなければ、商品コードが ASIN の形式なら Amazon の画像の URL、どちらでもなければ代わりの画像のパス
     */
    getProductImageUrl(book) {
        // 本のデータは蔵書ファイルから読むため、画像の読み込み先に使える URL かを確かめてから使う
        const productImageUrl = safeUrlOrNull(book.productImage);
        if (productImageUrl !== null) {
            return productImageUrl;
        }
        const effectiveId = this.getEffectiveBookId(book);
        if (this.isValidASIN(effectiveId)) {
            return buildAmazonCoverImageUrl(effectiveId);
        }
        return NO_COVER_IMAGE_PATH;
    }

    /**
     * AmazonアフィリエイトリンクURLを生成
     */
    getAmazonUrl(book, affiliateId = null) {
        const effectiveId = this.getEffectiveBookId(book);

        // ASINでない場合はnullを返す
        if (!this.isValidASIN(effectiveId)) {
            return null;
        }

        let url = `https://www.amazon.co.jp/dp/${effectiveId}`;

        if (affiliateId) {
            url += `?tag=${affiliateId}`;
        }

        return url;
    }

    /**
     * Google Books URLを生成
     */
    getGoogleBooksUrl(book) {
        const bookId = book.bookId;
        if (!bookId || book.source !== 'google_books') {
            return null;
        }
        // books.google.co.jp を使用（play.google.comは全ての本があるわけではない）
        return `https://books.google.co.jp/books/about/?id=${bookId}`;
    }

    /**
     * 書籍のソースに応じた適切なURLを生成
     * @param {Object} book - 書籍オブジェクト
     * @param {string} affiliateId - Amazonアフィリエイトタグ（オプション）
     * @returns {{url: string, label: string, icon: string}|null}
     */
    getBookUrl(book, affiliateId = null) {
        if (book.source === 'google_books') {
            const url = this.getGoogleBooksUrl(book);
            return url ? { url, label: 'Google Books', icon: '📖' } : null;
        }

        // Amazon/Kindle（デフォルト）
        const url = this.getAmazonUrl(book, affiliateId);
        return url ? { url, label: 'Amazon', icon: '📚' } : null;
    }

    /**
     * Kindle for Web でその本を開く URL を返す。
     *
     * 対象は Kindle インポートで取り込んだ本だけ。手動追加の本は紙の本として扱い、
     * Google Play Books の本は Kindle for Web で読めないため、どちらも対象外とする。
     * 一部の雑誌など Kindle for Web で読めない Kindle 本もあるが、事前に見分けられないため
     * URL は返す（そうした本でも、詳細画面から商品ページへ移動できる前提）。
     *
     * @param {Object} book - 書籍オブジェクト。source と bookId を参照する
     * @returns {string|null} Kindle インポートの本なら Kindle for Web の URL、対象外の本なら null
     * @throws {Error} Kindle インポートの本なのに bookId が ASIN の形式でない場合
     */
    findKindleReaderUrlOrNull(book) {
        if (book.source !== 'kindle_import') {
            return null;
        }

        // Kindle ライブラリは購入時の ASIN で本を管理しているため、変更後の ASIN（updatedBookId）は使わない
        if (!this.isValidASIN(book.bookId)) {
            throw new Error(`Kindle インポートの本の bookId が ASIN の形式ではありません: bookId=${book.bookId}, title=${book.title}`);
        }

        const readerUrl = new URL(KINDLE_READER_BASE_URL);
        readerUrl.searchParams.set('asin', book.bookId);
        return readerUrl.toString();
    }

    /**
     * ASINの妥当性チェック（Amazon専用）
     */
    isValidASIN(id) {
        return isAmazonProductCode(id);
    }

    /**
     * bookId で書籍を検索
     */
    findBookById(bookId) {
        return this.library.books.find(book => book.bookId === bookId);
    }

}

export { BookManager };
