// 本 1 冊のデータの形。どの本も持つ項目は、このファイルの BOOK_FIELDS にだけ並べる。あるときだけ付く項目（updatedBookId、mangaOrComic）は、個別に扱う
import { InvalidBookRecordError } from './errors.js';

/**
 * @typedef {Object} BookRecord
 * @property {string} bookId - 本を見分ける ID（ASIN、ISBN-10、Google Books のボリューム ID）
 * @property {string} title
 * @property {string} authors - 著者名。共著は 1 本の文字列にまとめて持つ
 * @property {number} acquiredTime - 購入日（1970 年からのミリ秒）
 * @property {string} readStatus - Kindle が持つ読書の状態（'READ' 'UNREAD' 'UNKNOWN'）
 * @property {string|null} productImage - 表紙画像の URL。なければ空文字か null
 * @property {string} source - 蔵書に入った経路（'kindle_import' 'manual_add' 'google_books'）
 * @property {number} addedDate - 蔵書に足した日時（1970 年からのミリ秒）
 * @property {string} [updatedBookId] - 変更後商品コード。リンクと表紙画像に bookId の代わりに使う。あるときだけ付く
 * @property {boolean} [mangaOrComic] - Amazon が、漫画としている本か。Amazon から値を受け取れた本にだけ付く
 */

/** bookId、updatedBookId、mangaOrComic のほかに、本が持つ項目。値はそのまま写す */
const BOOK_FIELDS = Object.freeze([
    'title',
    'authors',
    'acquiredTime',
    'readStatus',
    'productImage',
    'source',
    'addedDate'
]);

/** 画面に文字として出す項目。文字列でない値が入っていると、検索や表示の途中で止まる */
const TEXT_FIELDS = Object.freeze(['title', 'authors']);

/**
 * 保存済みのデータや取り込んだデータから、本 1 冊のデータを作る。
 *
 * BOOK_FIELDS と、updatedBookId、mangaOrComic のほかの項目は写さない。古い形式の項目名（asin、updatedAsin）は、今の項目名に読み替える。
 * 元のデータにない項目は undefined のままにする。項目の値は、画面に文字として出すタイトルと著者と、
 * 振り分けの決まりが真偽として読む mangaOrComic だけを確かめる。
 *
 * @param {Object} source - 本のデータ。bookId（古い形式では asin）のほか、BOOK_FIELDS の項目と、あれば updatedBookId、mangaOrComic を持つ
 * @param {string|null} fallbackBookId - source に bookId も asin もないときに使う ID。
 *     蔵書ファイルのように、本の ID をキーにして本を持つ形式のためにある。使わないなら null
 * @returns {BookRecord}
 * @throws {InvalidBookRecordError} source がオブジェクトでないとき、本の ID が決まらないとき、
 *     タイトルか著者が文字列でないとき（ない場合は除く）、mangaOrComic が真偽値でないとき
 *     （ない場合と、Amazon の一覧になかったことを表す null は除く。どちらも、項目を付けない）
 */
function createBookRecord(source, fallbackBookId) {
    if (source === null || typeof source !== 'object' || Array.isArray(source)) {
        throw new InvalidBookRecordError(`本のデータがオブジェクトではありません: ${JSON.stringify(source)}`);
    }

    const bookId = source.bookId || source.asin || fallbackBookId;
    if (typeof bookId !== 'string' || bookId === '') {
        throw new InvalidBookRecordError(`本の ID（bookId）がありません: title=${source.title}`);
    }

    TEXT_FIELDS.forEach(field => {
        const value = source[field];
        if (value !== undefined && value !== null && typeof value !== 'string') {
            throw new InvalidBookRecordError(`本の ${field} が文字列ではありません（${JSON.stringify(value)}）: bookId=${bookId}`);
        }
    });

    const record = { bookId };
    BOOK_FIELDS.forEach(field => {
        record[field] = source[field];
    });

    const updatedBookId = source.updatedBookId || source.updatedAsin;
    if (updatedBookId) {
        record.updatedBookId = updatedBookId;
    }
    const { mangaOrComic } = source;
    if (typeof mangaOrComic === 'boolean') {
        record.mangaOrComic = mangaOrComic;
    } else if (mangaOrComic !== undefined && mangaOrComic !== null) {
        throw new InvalidBookRecordError(`本の mangaOrComic が真偽値ではありません（${JSON.stringify(mangaOrComic)}）: bookId=${bookId}`);
    }
    return record;
}

/**
 * Amazon が商品コードごとに置いている、表紙画像の URL を作る。
 * @param {string} bookId - Amazon の商品コード（ASIN か ISBN-10）
 * @returns {string}
 */
function buildAmazonCoverImageUrl(bookId) {
    return `https://images-na.ssl-images-amazon.com/images/P/${bookId}.01.L.jpg`;
}

/** Amazon の商品コード（ASIN か ISBN-10）の形 */
const AMAZON_PRODUCT_CODE_PATTERN = /^[A-Z0-9]{10}$/;
/** Google Books のボリューム ID の形。多くは 12 文字だが、長さに幅があるため、5〜20 文字を認める */
const GOOGLE_VOLUME_ID_PATTERN = /^[A-Za-z0-9_-]{5,20}$/;
/** 著者の分からない本（著者を入れずに足した本と、編集で著者を空にした本）が、著者名の代わりに持つ文 */
const UNSET_AUTHORS = '著者未設定';

/**
 * Amazon の商品コード（ASIN か ISBN-10）の形かを返す。
 * @param {unknown} value
 * @returns {boolean} 英大文字と数字の 10 文字なら true
 */
function isAmazonProductCode(value) {
    return typeof value === 'string' && AMAZON_PRODUCT_CODE_PATTERN.test(value);
}

/**
 * Google Books のボリューム ID の形かを返す。
 * @param {unknown} value
 * @returns {boolean} 英数字・ハイフン・アンダースコアの 5〜20 文字なら true。URL や空白を含む文字列は false
 */
function isGoogleVolumeId(value) {
    return typeof value === 'string' && GOOGLE_VOLUME_ID_PATTERN.test(value);
}

/**
 * 利用者が手で足す本の、足した時点の項目を作る。
 * @param {{bookId: string, title: string, authors: string}} fields - 利用者が入れた値。authors は空文字でもよい
 * @param {number} addedAt - 足した日時（1970 年からのミリ秒）。購入日にも使う
 * @returns {{authors: string, acquiredTime: number, readStatus: string, addedDate: number}} authors は、空なら「著者未設定」
 */
function describeAddedBook(fields, addedAt) {
    return { authors: fields.authors || UNSET_AUTHORS, acquiredTime: addedAt, readStatus: 'UNKNOWN', addedDate: addedAt };
}

/**
 * 商品コードを入れて手で足す本を作る。
 * @param {{bookId: string, title: string, authors: string}} fields - 利用者が入れた値。authors は空文字でもよい
 * @param {number} addedAt - 足した日時（1970 年からのミリ秒）
 * @returns {BookRecord} 表紙は、商品コードが Amazon の形なら Amazon の画像の URL、そうでなければなし（null）
 */
function createManualBookRecord(fields, addedAt) {
    return {
        bookId: fields.bookId,
        title: fields.title,
        ...describeAddedBook(fields, addedAt),
        productImage: isAmazonProductCode(fields.bookId) ? buildAmazonCoverImageUrl(fields.bookId) : null,
        source: 'manual_add'
    };
}

/**
 * Google Play Books の本として足す本を作る。
 * @param {{bookId: string, title: string, authors: string, coverImageUrl: string|null}} fields - bookId はボリューム ID。
 *     coverImageUrl は、Google Books から取得できた表紙の URL。取得していなければ null
 * @param {number} addedAt - 足した日時（1970 年からのミリ秒）
 * @returns {BookRecord}
 */
function createGoogleBookRecord(fields, addedAt) {
    return {
        bookId: fields.bookId,
        title: fields.title,
        ...describeAddedBook(fields, addedAt),
        productImage: fields.coverImageUrl,
        source: 'google_books'
    };
}

/**
 * Kindle のファイルから取り込む本を作る。
 * @param {BookRecord} book - ファイルから読んだ本
 * @param {number} importedAt - 取り込んだ日時（1970 年からのミリ秒）
 * @returns {BookRecord}
 */
function createKindleImportRecord(book, importedAt) {
    return { ...book, source: 'kindle_import', addedDate: importedAt };
}

export {
    BOOK_FIELDS, UNSET_AUTHORS, createBookRecord, buildAmazonCoverImageUrl, isAmazonProductCode, isGoogleVolumeId,
    createManualBookRecord, createGoogleBookRecord, createKindleImportRecord
};
