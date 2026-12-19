/**
 * 本の詳細画面の、本の情報を書き換える欄の読み取りと確かめ。
 */
import { buildAmazonCoverImageUrl } from '../domain/book.js';

/** 著者の欄を空にして保存したときに入れる著者 */
const UNKNOWN_AUTHORS_LABEL = '著者未設定';

/**
 * 編集欄に入っている値。どれも前後の空白を除いてある。
 * @typedef {Object} BookEditValues
 * @property {string} title
 * @property {string} authors
 * @property {string} acquiredDate - 購入日。YYYY-MM-DD。入っていなければ空
 * @property {string} bookId - オリジナル商品コード
 * @property {string} updatedBookId - 変更後商品コード。入っていなければ空
 */

/**
 * 編集欄に入っている値を読む。
 * @param {HTMLElement} editSection - 詳細画面の編集欄（class="book-edit-section"）
 * @returns {BookEditValues}
 */
function readBookEditForm(editSection) {
    const readValue = className => editSection.querySelector(`.${className}`).value.trim();
    return {
        title: readValue('edit-title'),
        authors: readValue('edit-authors'),
        acquiredDate: readValue('edit-acquired-time'),
        bookId: readValue('edit-original-asin'),
        updatedBookId: readValue('edit-updated-asin')
    };
}

/**
 * 編集欄の値に、保存できない点があれば、利用者に知らせる文を返す。
 * @param {BookEditValues} values
 * @param {{currentBookId: string, isValidBookId: function(string): boolean, hasBook: function(string): boolean}} context -
 *     currentBookId は書き換える前の商品コード。isValidBookId は商品コードの形を確かめる。
 *     hasBook は、その商品コードの本が蔵書にあるかを返す
 * @returns {string|null} 保存できない理由。保存できるなら null
 */
function findBookEditProblemOrNull(values, { currentBookId, isValidBookId, hasBook }) {
    if (values.title === '') {
        return '📖 タイトルは必須です';
    }
    if (!isValidBookId(values.bookId)) {
        return '🔖 オリジナル商品コードは10桁の英数字で入力してください（例: B07ABC1234 または 4798121967）';
    }
    if (values.updatedBookId !== '' && !isValidBookId(values.updatedBookId)) {
        return '🔗 変更後商品コードは10桁の英数字で入力してください（例: B07ABC1234 または 4798121967）';
    }
    if (values.bookId !== currentBookId && hasBook(values.bookId)) {
        return '🔖 この商品コードは既に使用されています';
    }
    return null;
}

/**
 * 編集欄の値から、本の書き換える項目を作る。
 *
 * 表紙の画像は、変更後商品コードがあればその商品のもの、なければオリジナル商品コードのものにする。
 * Amazon が商品コードを変えると、元のコードでは画像を引けなくなるためである。
 *
 * @param {BookEditValues} values - findBookEditProblemOrNull が null を返した値
 * @param {string} currentBookId - 書き換える前の商品コード
 * @returns {Object} LibrarySession.updateBook に渡す項目。updatedBookId が undefined なら、その項目を消す
 */
function buildBookUpdates(values, currentBookId) {
    const updates = {
        title: values.title,
        authors: values.authors === '' ? UNKNOWN_AUTHORS_LABEL : values.authors,
        updatedBookId: values.updatedBookId === '' ? undefined : values.updatedBookId,
        productImage: buildAmazonCoverImageUrl(values.updatedBookId === '' ? values.bookId : values.updatedBookId)
    };
    if (values.bookId !== currentBookId) {
        updates.bookId = values.bookId;
    }
    if (values.acquiredDate !== '') {
        updates.acquiredTime = new Date(values.acquiredDate).getTime();
    }
    return updates;
}

export { readBookEditForm, findBookEditProblemOrNull, buildBookUpdates };
