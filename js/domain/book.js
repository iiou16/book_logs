// 本 1 冊のデータの形。本の項目は、このファイルの BOOK_FIELDS にだけ並べる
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
 */

/** bookId と updatedBookId のほかに、本が持つ項目。値はそのまま写す */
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
 * BOOK_FIELDS にない項目は写さない。古い形式の項目名（asin、updatedAsin）は、今の項目名に読み替える。
 * 元のデータにない項目は undefined のままにする。項目の値は、画面に文字として出すタイトルと著者だけを確かめる。
 *
 * @param {Object} source - 本のデータ。bookId（古い形式では asin）のほか、BOOK_FIELDS の項目を持つ
 * @param {string|null} fallbackBookId - source に bookId も asin もないときに使う ID。
 *     蔵書ファイルのように、本の ID をキーにして本を持つ形式のためにある。使わないなら null
 * @returns {BookRecord}
 * @throws {InvalidBookRecordError} source がオブジェクトでないとき、本の ID が決まらないとき、
 *     タイトルか著者が文字列でないとき（ない場合は除く）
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

export { BOOK_FIELDS, createBookRecord, buildAmazonCoverImageUrl };
