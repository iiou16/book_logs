import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBookUpdates, findBookEditProblemOrNull, toDateInputValue } from '../js/ui/book-edit-form.js';

const CURRENT_BOOK_ID = 'B000000001';
/** 2020-01-02 の、0 時ちょうどでない時刻（UTC） */
const CURRENT_ACQUIRED_TIME = Date.UTC(2020, 0, 2, 13, 30);
const CURRENT_BOOK = { bookId: CURRENT_BOOK_ID, acquiredTime: CURRENT_ACQUIRED_TIME };
const OTHER_BOOK_ID = 'B000000002';

/**
 * 保存できる編集欄の値を作る。
 * @param {Partial<import('../js/ui/book-edit-form.js').BookEditValues>} overrides - 書き換える項目
 */
function createValues(overrides = {}) {
    return { title: '本', authors: '著者', acquiredDate: '2020-01-02', bookId: CURRENT_BOOK_ID, updatedBookId: '', ...overrides };
}

const CONTEXT = {
    currentBookId: CURRENT_BOOK_ID,
    isValidBookId: bookId => /^[A-Z0-9]{10}$/.test(bookId),
    hasBook: bookId => bookId === CURRENT_BOOK_ID || bookId === OTHER_BOOK_ID
};

describe('findBookEditProblemOrNull', () => {
    test('保存できる値なら null を返す', () => {
        assert.equal(findBookEditProblemOrNull(createValues(), CONTEXT), null);
    });

    test('商品コードを、蔵書にないものへ変えるのは保存できる', () => {
        assert.equal(findBookEditProblemOrNull(createValues({ bookId: 'B000000009' }), CONTEXT), null);
    });

    for (const [label, overrides, expectedText] of [
        ['タイトルが空', { title: '' }, 'タイトルは必須'],
        ['オリジナル商品コードが空', { bookId: '' }, 'オリジナル商品コードは10桁'],
        ['オリジナル商品コードの形が違う', { bookId: 'abc' }, 'オリジナル商品コードは10桁'],
        ['変更後商品コードの形が違う', { updatedBookId: 'abc' }, '変更後商品コードは10桁'],
        ['オリジナル商品コードが、ほかの本と同じ', { bookId: OTHER_BOOK_ID }, '既に使用されています']
    ]) {
        test(`${label}なら、その理由を返す`, () => {
            assert.ok(findBookEditProblemOrNull(createValues(overrides), CONTEXT).includes(expectedText));
        });
    }
});

describe('toDateInputValue', () => {
    test('購入日を、UTC での日付にする', () => {
        assert.equal(toDateInputValue(CURRENT_ACQUIRED_TIME), '2020-01-02');
    });

    test('購入日を持たない本と、日時にできない数は、欄を空にする', () => {
        assert.equal(toDateInputValue(undefined), '');
        assert.equal(toDateInputValue(null), '');
        assert.equal(toDateInputValue(1e16), '');
    });
});

describe('buildBookUpdates', () => {
    test('購入日を持たない本に、購入日を入れると、その日付を UTC の 0 時として含める', () => {
        const updates = buildBookUpdates(createValues({ acquiredDate: '2021-03-04' }), { bookId: CURRENT_BOOK_ID, acquiredTime: undefined });

        assert.equal(updates.acquiredTime, Date.UTC(2021, 2, 4));
    });

    test('購入日を持たない本の、購入日の欄が空のままなら、購入日を含めない', () => {
        const updates = buildBookUpdates(createValues({ acquiredDate: '' }), { bookId: CURRENT_BOOK_ID, acquiredTime: undefined });

        assert.equal('acquiredTime' in updates, false);
    });

    test('商品コードを変えないときは、bookId を含めず、表紙をオリジナル商品コードの画像にする', () => {
        assert.deepEqual(buildBookUpdates(createValues(), CURRENT_BOOK), {
            title: '本',
            authors: '著者',
            updatedBookId: undefined,
            productImage: `https://images-na.ssl-images-amazon.com/images/P/${CURRENT_BOOK_ID}.01.L.jpg`
        });
    });

    test('オリジナル商品コードを変えたときは、bookId を含め、表紙を新しい商品コードの画像にする', () => {
        const updates = buildBookUpdates(createValues({ bookId: 'B000000009' }), CURRENT_BOOK);

        assert.equal(updates.bookId, 'B000000009');
        assert.ok(updates.productImage.includes('/B000000009.'));
    });

    test('変更後商品コードがあるときは、表紙を変更後商品コードの画像にする', () => {
        const updates = buildBookUpdates(createValues({ updatedBookId: 'B00UPDATED' }), CURRENT_BOOK);

        assert.equal(updates.updatedBookId, 'B00UPDATED');
        assert.ok(updates.productImage.includes('/B00UPDATED.'));
    });

    test('著者が空なら、著者未設定にする', () => {
        assert.equal(buildBookUpdates(createValues({ authors: '' }), CURRENT_BOOK).authors, '著者未設定');
    });

    test('購入日を別の日に変えたら、その日の 0 時（UTC）にする', () => {
        const updates = buildBookUpdates(createValues({ acquiredDate: '2021-03-04' }), CURRENT_BOOK);

        assert.equal(updates.acquiredTime, Date.UTC(2021, 2, 4));
    });

    for (const [label, acquiredDate] of [['変えていない', '2020-01-02'], ['空', '']]) {
        test(`購入日が${label}なら、購入日を書き換えない`, () => {
            assert.equal(Object.hasOwn(buildBookUpdates(createValues({ acquiredDate }), CURRENT_BOOK), 'acquiredTime'), false);
        });
    }
});
