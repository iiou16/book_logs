// 本の表紙画像の URL と、ストアや Kindle for Web へのリンクの組み立て
import { buildAmazonCoverImageUrl, isAmazonProductCode } from '../domain/book.js';
import { safeUrlOrNull } from './html.js';

// Amazon は外部サイトへの埋め込み（iframe）を禁じているため、この URL へのリンクは別タブ（target="_blank"）で開くこと
const KINDLE_READER_BASE_URL = 'https://read.amazon.co.jp/';
const AMAZON_PRODUCT_PAGE_BASE_URL = 'https://www.amazon.co.jp/dp/';
// play.google.com にはない本があるため、どの本にもページのある books.google.co.jp を使う
const GOOGLE_BOOKS_PAGE_BASE_URL = 'https://books.google.co.jp/books/about/';

/** 表紙画像の URL を作れない本に出す、代わりの画像 */
const NO_COVER_IMAGE_PATH = 'images/no-cover.png';

/** ストアの URL を作れない本の詳細画面に出す、移動しないリンク */
const UNLINKED_STORE_LINK = Object.freeze({ url: '#', label: 'ストア', icon: '📖' });
/** ストアの URL を作れない本のカードの、ストアへのリンクの文字 */
const UNLINKED_STORE_LABEL = '詳細';

/**
 * @typedef {Object} StoreLink
 * @property {string} url - ストアの、その本のページの URL
 * @property {string} label - ストアの名前
 * @property {string} icon - リンクの前に出す絵文字
 */

/**
 * 表紙画像とストアのリンクに使う商品コードを返す。変更後商品コードがあれば、そちらを使う。
 * @param {Object} book - 書籍オブジェクト
 * @returns {string}
 */
function getEffectiveBookId(book) {
    return book.updatedBookId || book.bookId;
}

/**
 * 本の表紙画像の URL を作る。
 * @param {Object} book - 書籍オブジェクト。productImage と、商品コードを参照する
 * @returns {string} 本に入っている画像の URL が https: か http: ならその URL。
 *     そうでなければ、商品コードが ASIN の形式なら Amazon の画像の URL、どちらでもなければ代わりの画像のパス
 */
function buildCoverImageUrl(book) {
    // 本のデータは蔵書ファイルから読むため、画像の読み込み先に使える URL かを確かめてから使う
    const productImageUrl = safeUrlOrNull(book.productImage);
    if (productImageUrl !== null) {
        return productImageUrl;
    }
    const effectiveId = getEffectiveBookId(book);
    return isAmazonProductCode(effectiveId) ? buildAmazonCoverImageUrl(effectiveId) : NO_COVER_IMAGE_PATH;
}

/**
 * 本の表紙画像の URL を返す。
 * @param {Object} book - 書籍オブジェクト
 * @returns {string|null} 画像のない本（productImage が空）は null
 */
function findCoverImageUrlOrNull(book) {
    return book.productImage ? buildCoverImageUrl(book) : null;
}

/**
 * 本を手に入れた先に合わせた、ストアのページへのリンクを返す。
 * @param {Object} book - 書籍オブジェクト。source と、商品コードを参照する
 * @param {string} affiliateId - Amazon アソシエイトのタグ。空文字なら付けない
 * @returns {StoreLink|null} Google Play Books の本は Google Books、それ以外は Amazon のページ。
 *     Amazon のページは、商品コードが ASIN の形式でない本では作れないので null
 */
function findStoreLinkOrNull(book, affiliateId) {
    if (book.source === 'google_books') {
        return { url: `${GOOGLE_BOOKS_PAGE_BASE_URL}?id=${book.bookId}`, label: 'Google Books', icon: '📖' };
    }
    const effectiveId = getEffectiveBookId(book);
    if (!isAmazonProductCode(effectiveId)) {
        return null;
    }
    const productPageUrl = `${AMAZON_PRODUCT_PAGE_BASE_URL}${effectiveId}`;
    return { url: affiliateId ? `${productPageUrl}?tag=${affiliateId}` : productPageUrl, label: 'Amazon', icon: '📚' };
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
function findKindleReaderUrlOrNull(book) {
    if (book.source !== 'kindle_import') {
        return null;
    }

    // Kindle ライブラリは購入時の ASIN で本を管理しているため、変更後の ASIN（updatedBookId）は使わない
    if (!isAmazonProductCode(book.bookId)) {
        throw new Error(`Kindle インポートの本の bookId が ASIN の形式ではありません: bookId=${book.bookId}, title=${book.title}`);
    }

    const readerUrl = new URL(KINDLE_READER_BASE_URL);
    readerUrl.searchParams.set('asin', book.bookId);
    return readerUrl.toString();
}

/**
 * 本のカードの、表紙とリンク欄で使うリンク先を返す。
 * @param {Object} book - 書籍オブジェクト
 * @param {string} affiliateId - Amazon アソシエイトのタグ。空文字なら付けない
 * @returns {{coverUrl: string, readerUrl: string|null, storeUrl: string, storeLabel: string}}
 *   coverUrl は表紙を押したときの移動先。Kindle の本なら Kindle for Web、それ以外はストアのページ。
 *   readerUrl は Kindle の本以外では null。
 *   storeUrl はストアの URL を作れない本では '#'、storeLabel はそのとき '詳細'。
 * @throws {Error} Kindle インポートの本なのに bookId が ASIN の形式でない場合
 */
function describeCardLinkTargets(book, affiliateId) {
    const storeLink = findStoreLinkOrNull(book, affiliateId);
    const storeUrl = storeLink?.url ?? UNLINKED_STORE_LINK.url;
    const readerUrl = findKindleReaderUrlOrNull(book);
    return {
        coverUrl: readerUrl ?? storeUrl,
        readerUrl,
        storeUrl,
        storeLabel: storeLink?.label ?? UNLINKED_STORE_LABEL
    };
}

/**
 * 本の詳細画面に出す、表紙画像とリンクを返す。
 * @param {Object} book - 書籍オブジェクト
 * @param {string} affiliateId - Amazon アソシエイトのタグ。空文字なら付けない
 * @returns {{coverImageUrl: string|null, storeLink: StoreLink, readerUrl: string|null}}
 *   storeLink は、ストアの URL を作れない本では、移動しないリンク（'#'）になる
 * @throws {Error} Kindle インポートの本なのに bookId が ASIN の形式でない場合
 */
function describeDetailLinks(book, affiliateId) {
    return {
        coverImageUrl: findCoverImageUrlOrNull(book),
        storeLink: findStoreLinkOrNull(book, affiliateId) ?? UNLINKED_STORE_LINK,
        readerUrl: findKindleReaderUrlOrNull(book)
    };
}

/**
 * 本の、共有ページに載せるリンク先と表紙画像を返す。
 * @param {Object} book - 書籍オブジェクト
 * @param {string} affiliateId - Amazon アソシエイトのタグ。空文字なら付けない
 * @returns {{linkUrl: string, coverImageUrl: string}} linkUrl は、ストアの URL を作れない本では '#'。
 *     coverImageUrl は、画像のない本でも、商品コードから作った URL か代わりの画像のパスになる
 */
function describeSharedBookLinks(book, affiliateId) {
    return {
        linkUrl: (findStoreLinkOrNull(book, affiliateId) ?? UNLINKED_STORE_LINK).url,
        coverImageUrl: buildCoverImageUrl(book)
    };
}

export {
    buildCoverImageUrl, describeCardLinkTargets, describeDetailLinks, describeSharedBookLinks, findCoverImageUrlOrNull,
    findKindleReaderUrlOrNull, findStoreLinkOrNull
};
