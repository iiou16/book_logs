import { createBookRecord } from './domain/book.js';
import { safeUrlOrNull } from './ui/html.js';

// Amazon は外部サイトへの埋め込み（iframe）を禁じているため、この URL へのリンクは別タブ（target="_blank"）で開くこと
const KINDLE_READER_BASE_URL = 'https://read.amazon.co.jp/';

/** 表紙画像の URL を作れない本に出す、代わりの画像 */
const NO_COVER_IMAGE_PATH = 'images/no-cover.png';

/**
 * BookManager - 蔵書の CRUD 管理を担当するクラス
 * kindle.json からのインポート、手動追加、削除機能を提供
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
     * 取り込むファイルの本が、蔵書のどの本にあたるかを見分ける ID を返す。
     *
     * 古い形式のファイルは bookId の代わりに asin を持つため、bookId が無ければ asin を使う。
     * 取り込む本を選ぶ画面と取り込み処理で同じ見分け方をするために、ここにまとめている。
     * @param {object} importedBook - 取り込むファイルに入っている 1 冊分の記録
     * @returns {string|undefined} bookId、無ければ asin。どちらも無ければ undefined
     */
    tryGetImportedBookId(importedBook) {
        return importedBook.bookId || importedBook.asin;
    }

    async importSelectedBooks(selectedBooks) {
        const importedBooks = [];
        const duplicateBooks = [];
        const errorBooks = [];

        // 既存の本のbookIdを取得
        const existingBookIds = new Set(this.library.books.map(book => book.bookId));

        for (const book of selectedBooks) {
            try {
                const bookId = this.tryGetImportedBookId(book);
                // 重複チェック
                if (existingBookIds.has(bookId)) {
                    duplicateBooks.push({
                        title: book.title,
                        bookId: bookId,
                        reason: '既に存在'
                    });
                    continue;
                }

                // 本を追加
                const bookToAdd = {
                    ...createBookRecord(book, bookId),
                    source: 'kindle_import',
                    addedDate: Date.now()
                };

                existingBookIds.add(bookId);
                importedBooks.push(bookToAdd);

            } catch (error) {
                console.error(`本の処理エラー: ${book.title}`, error);
                errorBooks.push({
                    title: book.title,
                    bookId: this.tryGetImportedBookId(book),
                    reason: error.message
                });
            }
        }

        await this.session.addBooks(importedBooks, Date.now());

        console.log(`選択インポート完了: ${importedBooks.length}件追加`);

        return {
            success: true,
            total: selectedBooks.length,
            added: importedBooks.length,
            updated: 0, // 選択インポートでは更新なし
            skipped: duplicateBooks.length + errorBooks.length,
            imported: importedBooks,
            duplicates: duplicateBooks,
            errors: errorBooks
        };
    }


    /**
     * AmazonリンクからASINを抽出
     */
    extractASINFromUrl(url) {
        const patterns = [
            /amazon\.co\.jp\/dp\/([A-Z0-9]{10})/,
            /amazon\.co\.jp\/.*\/dp\/([A-Z0-9]{10})/,
            /amazon\.com\/dp\/([A-Z0-9]{10})/,
            /amazon\.com\/.*\/dp\/([A-Z0-9]{10})/,
            /\/([A-Z0-9]{10})(?:\/|\?|$)/
        ];

        for (const pattern of patterns) {
            const match = url.match(pattern);
            if (match) return match[1];
        }
        return null;
    }

    /**
     * ASIN から書籍情報を自動取得（複数APIの組み合わせ）
     */
    async fetchBookDataFromAmazon(asin) {
        console.log(`書籍情報取得開始: ${asin}`);

        try {
            // Google Books APIで検索（実際に動作）
            const googleBooksData = await this.fetchFromGoogleBooks(asin);
            if (googleBooksData && googleBooksData.title && googleBooksData.title !== 'タイトル未取得') {
                console.log('Google Books で取得成功:', googleBooksData);
                return googleBooksData;
            }
        } catch (error) {
            console.log('Google Books 検索失敗:', error.message);
        }

        // Google Books で見つからない場合はテンプレートを返す
        console.log('自動取得失敗、テンプレートで代替');
        return this.generateSmartBookData(asin);
    }

    /**
     * Google Books APIから書籍情報を取得（ISBN/ASIN検索）
     */
    async fetchFromGoogleBooks(asin) {
        try {
            console.log(`Google Books API検索: ${asin}`);

            // ISBNとして検索
            let url = `https://www.googleapis.com/books/v1/volumes?q=isbn:${asin}`;
            let response = await fetch(url);
            let data = await response.json();

            console.log('Google Books ISBN検索結果:', data);

            if (data.items && data.items.length > 0) {
                const book = data.items[0].volumeInfo;
                console.log('見つかった書籍:', book);

                return {
                    bookId: asin,
                    title: book.title || 'タイトル未取得',
                    authors: book.authors ? book.authors.join(', ') : '著者未取得',
                    acquiredTime: Date.now(),
                    readStatus: 'UNKNOWN',
                    productImage: book.imageLinks ?
                        (book.imageLinks.large || book.imageLinks.medium || book.imageLinks.thumbnail) :
                        `https://images-na.ssl-images-amazon.com/images/P/${asin}.01.L.jpg`
                };
            }

            // ISBNで見つからない場合、一般検索を試行
            url = `https://www.googleapis.com/books/v1/volumes?q=${asin}`;
            response = await fetch(url);
            data = await response.json();

            console.log('Google Books 一般検索結果:', data);

            if (data.items && data.items.length > 0) {
                const book = data.items[0].volumeInfo;
                console.log('一般検索で見つかった書籍:', book);

                return {
                    bookId: asin,
                    title: book.title || 'タイトル未取得',
                    authors: book.authors ? book.authors.join(', ') : '著者未取得',
                    acquiredTime: Date.now(),
                    readStatus: 'UNKNOWN',
                    productImage: book.imageLinks ?
                        (book.imageLinks.large || book.imageLinks.medium || book.imageLinks.thumbnail) :
                        `https://images-na.ssl-images-amazon.com/images/P/${asin}.01.L.jpg`
                };
            }

            throw new Error('書籍が見つかりませんでした');

        } catch (error) {
            console.warn('Google Books API エラー:', error);
            throw error;
        }
    }


    /**
     * スマートな書籍データを生成（実用的なアプローチ）
     */
    generateSmartBookData(bookId) {
        // bookId形式で本の種類を推測し、より実用的な情報を提供
        let title, authors;

        if (this.isValidASIN(bookId) && bookId.startsWith('B') && bookId.length === 10) {
            // Kindle本の場合
            title = '';  // 空にして手動入力を促す
            authors = '';
        } else if (/^\d{9}[\dX]$/.test(bookId)) {
            // ISBN-10の場合
            title = '';
            authors = '';
        } else {
            // その他
            title = '';
            authors = '';
        }

        return {
            bookId: bookId,
            title: title,
            authors: authors,
            acquiredTime: Date.now(),
            readStatus: 'UNKNOWN',
            productImage: this.isValidASIN(bookId) ?
                `https://images-na.ssl-images-amazon.com/images/P/${bookId}.01.L.jpg` : null
        };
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
            return `https://images-na.ssl-images-amazon.com/images/P/${effectiveId}.01.L.jpg`;
        }
        return NO_COVER_IMAGE_PATH;
    }

    /**
     * Amazonリンク生成可否
     */
    canGenerateAmazonLink(book) {
        const effectiveId = this.getEffectiveBookId(book);
        return this.isValidASIN(effectiveId);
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
     * 手動で書籍を追加
     */
    async addBookManually(bookData) {
        const bookId = bookData.bookId || bookData.asin;

        if (!bookId || !this.isValidBookId(bookId)) {
            throw new Error('有効な識別子が必要です');
        }

        // 重複チェック
        if (this.library.books.find(book => book.bookId === bookId)) {
            throw new Error('この本は既に蔵書に追加されています');
        }

        const newBook = {
            bookId: bookId,
            title: bookData.title || 'タイトル未設定',
            authors: bookData.authors || '著者未設定',
            acquiredTime: bookData.acquiredTime || Date.now(),
            readStatus: bookData.readStatus || 'UNKNOWN',
            productImage: bookData.productImage || (this.isValidASIN(bookId) ? `https://images-na.ssl-images-amazon.com/images/P/${bookId}.01.L.jpg` : null),
            source: bookData.source || 'manual_add',
            addedDate: Date.now()
        };

        await this.session.addBooks([newBook], null);
        return newBook;
    }

    /**
     * Amazonリンクから書籍を追加
     */
    async addBookFromAmazonUrl(url) {
        const asin = this.extractASINFromUrl(url);
        if (!asin) {
            throw new Error('有効なAmazonリンクではありません');
        }

        // Amazon APIから書籍情報を取得（簡易版）
        const bookData = await this.fetchBookDataFromAmazon(asin);
        return await this.addBookManually(bookData);
    }

    /**
     * ASINの妥当性チェック（Amazon専用）
     */
    isValidASIN(id) {
        return /^[A-Z0-9]{10}$/.test(id);
    }

    /**
     * bookIdの妥当性チェック（汎用 - 空でなければOK）
     */
    isValidBookId(bookId) {
        return bookId && bookId.trim().length > 0;
    }

    /**
     * 統計情報を取得
     */
    getStatistics() {
        const books = this.library.books;
        return {
            total: books.length,
            read: books.filter(book => book.readStatus === 'READ').length,
            unread: books.filter(book => book.readStatus === 'UNKNOWN').length,
            manuallyAdded: books.filter(book => book.source === 'manual_add').length,
            importedFromKindle: books.filter(book => book.source === 'kindle_import').length,
            lastImportDate: this.library.metadata.lastImportDate
        };
    }

    /**
     * 全ての書籍を取得
     */
    getAllBooks() {
        return this.library.books;
    }

    /**
     * bookId で書籍を検索
     */
    findBookById(bookId) {
        return this.library.books.find(book => book.bookId === bookId);
    }

    /**
     * タイトルまたは著者で書籍を検索
     */
    searchBooks(query) {
        const lowercaseQuery = query.toLowerCase();
        return this.library.books.filter(book =>
            book.title.toLowerCase().includes(lowercaseQuery) ||
            book.authors.toLowerCase().includes(lowercaseQuery)
        );
    }

    // ========================================
    // Google Play Books 連携機能（Step 2）
    // ========================================

    /**
     * Google BooksのボリュームIDが有効かチェック
     * @param {string} volumeId - チェック対象の文字列
     * @returns {boolean} 有効な場合true
     */
    isValidGoogleVolumeId(volumeId) {
        if (!volumeId || typeof volumeId !== 'string') {
            return false;
        }

        // URLが入力された場合は無効
        if (volumeId.includes('://') || volumeId.includes('.com') || volumeId.includes('.co.jp')) {
            return false;
        }

        // 空白を含む場合は無効
        if (/\s/.test(volumeId)) {
            return false;
        }

        // Google BooksのボリュームIDは英数字、ハイフン、アンダースコアで構成
        // 通常12文字だが、バリエーションがあるため5-20文字を許容
        const volumeIdPattern = /^[A-Za-z0-9_-]{5,20}$/;
        return volumeIdPattern.test(volumeId);
    }

    /**
     * Google BooksのボリュームIDから書籍情報を取得
     * @param {string} volumeId - Google BooksのボリュームID
     * @returns {Promise<Object>} 書籍情報
     */
    async fetchFromGoogleBooksById(volumeId) {
        const url = `https://www.googleapis.com/books/v1/volumes/${volumeId}`;
        const response = await fetch(url);

        if (!response.ok) {
            throw new Error('書籍情報の取得に失敗しました');
        }

        const data = await response.json();
        const volumeInfo = data.volumeInfo;

        return {
            bookId: volumeId,
            title: volumeInfo.title || 'タイトル未取得',
            authors: volumeInfo.authors?.join(', ') || '著者未取得',
            productImage: this.getBestGoogleBooksImage(volumeInfo.imageLinks),
            source: 'google_books',
            acquiredTime: Date.now(),
            readStatus: 'UNKNOWN',
            addedDate: Date.now()
        };
    }

    /**
     * Google Books画像URLから最適なものを選択
     * @param {Object} imageLinks - Google Books APIのimageLinksオブジェクト
     * @returns {string} 画像URL
     */
    getBestGoogleBooksImage(imageLinks) {
        if (!imageLinks) return null;
        // 大きい順に優先
        return imageLinks.extraLarge ||
               imageLinks.large ||
               imageLinks.medium ||
               imageLinks.small ||
               imageLinks.thumbnail;
    }

    /**
     * Google Books URLからボリュームIDを抽出
     * @param {string} url - Google BooksまたはGoogle Play BooksのURL
     * @returns {string|null} ボリュームID
     */
    extractVolumeIdFromGoogleUrl(url) {
        // 対応するURLパターン:
        // https://play.google.com/store/books/details?id=XXXXX
        // https://books.google.co.jp/books?id=XXXXX
        // https://www.google.co.jp/books/edition/TITLE/XXXXX

        const patterns = [
            /[?&]id=([^&]+)/,
            /\/books\/edition\/[^/]+\/([^/?]+)/
        ];

        for (const pattern of patterns) {
            const match = url.match(pattern);
            if (match) return match[1];
        }
        return null;
    }

    /**
     * Google Play Booksから書籍を追加
     * @param {string} urlOrId - Google Books URLまたはボリュームID
     * @returns {Promise<Object>} 追加された書籍
     */
    async addBookFromGoogleBooks(urlOrId) {
        let volumeId = urlOrId;

        // URLの場合はIDを抽出
        if (urlOrId.includes('google.com') || urlOrId.includes('play.google.com')) {
            volumeId = this.extractVolumeIdFromGoogleUrl(urlOrId);
            if (!volumeId) {
                throw new Error('有効なGoogle BooksのURLではありません');
            }
        }

        // 重複チェック
        if (this.library.books.find(book => book.bookId === volumeId)) {
            throw new Error('この本は既に蔵書に追加されています');
        }

        // 書籍情報を取得
        const bookData = await this.fetchFromGoogleBooksById(volumeId);

        await this.session.addBooks([bookData], null);
        return bookData;
    }
}

export { BookManager };
