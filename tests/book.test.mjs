import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { BOOK_FIELDS, createBookRecord } from '../js/domain/book.js';
import { InvalidBookRecordError } from '../js/domain/errors.js';

/** 全項目を持つ本のデータ */
const FULL_SOURCE = Object.freeze({
    bookId: 'B000000001',
    title: '冒険譚 1',
    authors: '著者A',
    acquiredTime: 1700000000000,
    readStatus: 'READ',
    productImage: 'https://example.com/cover.jpg',
    source: 'kindle_import',
    addedDate: 1700000001000,
    updatedBookId: 'B000000009'
});

describe('createBookRecord', () => {
    test('全項目を持つデータは、同じ内容の本になる', () => {
        assert.deepEqual(createBookRecord(FULL_SOURCE, null), { ...FULL_SOURCE });
    });

    test('BOOK_FIELDS の項目は、すべて本に写る', () => {
        const source = { bookId: 'b1', ...Object.fromEntries(BOOK_FIELDS.map(field => [field, `${field} の値`])) };

        const record = createBookRecord(source, null);

        BOOK_FIELDS.forEach(field => assert.equal(record[field], `${field} の値`));
    });

    test('本の項目でないもの（メモなど）は写さない', () => {
        const record = createBookRecord({ ...FULL_SOURCE, memo: 'メモ', extra: 'x' }, null);

        assert.deepEqual(record, { ...FULL_SOURCE });
    });

    test('変更後商品コードがなければ、updatedBookId のキーを持たない', () => {
        const { updatedBookId, ...sourceWithoutUpdatedBookId } = FULL_SOURCE;

        const record = createBookRecord(sourceWithoutUpdatedBookId, null);

        assert.equal(Object.hasOwn(record, 'updatedBookId'), false);
    });

    test('古い形式の asin を bookId として読む', () => {
        const record = createBookRecord({ asin: 'B000000002', title: '旧形式の本' }, null);

        assert.equal(record.bookId, 'B000000002');
        assert.equal(Object.hasOwn(record, 'asin'), false);
    });

    test('bookId と asin の両方があれば bookId を使う', () => {
        assert.equal(createBookRecord({ bookId: 'new', asin: 'old' }, 'key').bookId, 'new');
    });

    test('bookId も asin もなければ、渡された ID を使う', () => {
        assert.equal(createBookRecord({ title: 'ID のない本' }, 'B000000003').bookId, 'B000000003');
    });

    test('古い形式の updatedAsin を updatedBookId として読む', () => {
        const record = createBookRecord({ bookId: 'b1', updatedAsin: 'B000000008' }, null);

        assert.equal(record.updatedBookId, 'B000000008');
        assert.equal(Object.hasOwn(record, 'updatedAsin'), false);
    });

    test('updatedBookId と updatedAsin の両方があれば updatedBookId を使う', () => {
        const record = createBookRecord({ bookId: 'b1', updatedBookId: 'new', updatedAsin: 'old' }, null);

        assert.equal(record.updatedBookId, 'new');
    });

    test('元のデータにない項目は undefined のままにする', () => {
        assert.equal(createBookRecord({ bookId: 'b1' }, null).acquiredTime, undefined);
    });

    test('本の ID が決まらなければ InvalidBookRecordError を投げる', () => {
        assert.throws(() => createBookRecord({ title: 'ID のない本' }, null), InvalidBookRecordError);
    });

    test('本の ID が文字列でなければ InvalidBookRecordError を投げる', () => {
        assert.throws(() => createBookRecord({ bookId: 123 }, null), InvalidBookRecordError);
    });

    for (const [label, source] of [['null', null], ['配列', []], ['文字列', 'b1']]) {
        test(`データが${label}なら InvalidBookRecordError を投げる`, () => {
            assert.throws(() => createBookRecord(source, 'key'), InvalidBookRecordError);
        });
    }
});

describe('createBookRecord: 文字として出す項目', () => {
    for (const field of ['title', 'authors']) {
        for (const value of [true, 12, { text: '題' }, ['著者A']]) {
            test(`${field} が ${JSON.stringify(value)} のときは InvalidBookRecordError を投げる`, () => {
                assert.throws(
                    () => createBookRecord({ bookId: 'B000000001', title: '題', authors: '著者', [field]: value }, null),
                    error => error instanceof InvalidBookRecordError && error.message.includes(field)
                );
            });
        }

        test(`${field} がない本は、そのまま受け付ける`, () => {
            const source = { bookId: 'B000000001', title: '題', authors: '著者' };
            delete source[field];

            assert.equal(createBookRecord(source, null)[field], undefined);
        });
    }
});

describe('createBookRecord: Amazon が漫画としているかの値（R-決まり-9）', () => {
    for (const mangaOrComic of [true, false]) {
        test(`mangaOrComic が ${mangaOrComic} のデータは、その値を持つ本になる`, () => {
            assert.equal(createBookRecord({ ...FULL_SOURCE, mangaOrComic }, null).mangaOrComic, mangaOrComic);
        });
    }

    test('mangaOrComic のないデータと、一覧になかったことを表す null のデータは、項目を持たない本になる', () => {
        assert.equal(Object.hasOwn(createBookRecord(FULL_SOURCE, null), 'mangaOrComic'), false);
        assert.equal(Object.hasOwn(createBookRecord({ ...FULL_SOURCE, mangaOrComic: null }, null), 'mangaOrComic'), false);
    });

    test('mangaOrComic が真偽値でないデータは、InvalidBookRecordError を投げる', () => {
        assert.throws(() => createBookRecord({ ...FULL_SOURCE, mangaOrComic: 'true' }, null), InvalidBookRecordError);
    });
});
