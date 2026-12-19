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

/**
 * 保存済みのデータや取り込んだデータから、本 1 冊のデータを作る。
 *
 * BOOK_FIELDS にない項目は写さない。古い形式の項目名（asin、updatedAsin）は、今の項目名に読み替える。
 * 項目の値が正しいかどうかは確かめず、元のデータにない項目は undefined のままにする。
 *
 * @param {Object} source - 本のデータ。bookId（古い形式では asin）のほか、BOOK_FIELDS の項目を持つ
 * @param {string|null} fallbackBookId - source に bookId も asin もないときに使う ID。
 *     蔵書ファイルのように、本の ID をキーにして本を持つ形式のためにある。使わないなら null
 * @returns {BookRecord}
 * @throws {InvalidBookRecordError} source がオブジェクトでないとき、本の ID が決まらないとき
 */
function createBookRecord(source, fallbackBookId) {
    if (source === null || typeof source !== 'object' || Array.isArray(source)) {
        throw new InvalidBookRecordError(`本のデータがオブジェクトではありません: ${JSON.stringify(source)}`);
    }

    const bookId = source.bookId || source.asin || fallbackBookId;
    if (typeof bookId !== 'string' || bookId === '') {
        throw new InvalidBookRecordError(`本の ID（bookId）がありません: title=${source.title}`);
    }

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

export { BOOK_FIELDS, createBookRecord };
