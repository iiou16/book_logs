import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { GoogleBooksRequestError, KindleFileFormatError } from '../js/adapters/errors.js';
import { GoogleBooksClient } from '../js/adapters/google-books-client.js';
import { parseKindleFile, readKindleFile } from '../js/adapters/kindle-file-parser.js';
import {
    createGoogleBookRecord, createManualBookRecord, isAmazonProductCode, isGoogleVolumeId
} from '../js/domain/book.js';
import { createLibrary } from '../js/domain/library.js';
import { createExistingBookChecker, importKindleBooks } from '../js/usecases/import-books.js';
import { LibrarySession } from '../js/usecases/library-session.js';

const IMPORTED_AT = Date.UTC(2026, 11, 1);
const BOOK_A = Object.freeze({ bookId: 'A', title: '本 A', authors: '著者', source: 'kindle_import' });
const BOOK_B = Object.freeze({ bookId: 'B', title: '本 B', authors: '著者', source: 'manual_add' });

/** 本 A・B を持ち、保存された状態を覚えておくだけの保存先につないだセッションを作る。 */
function createSession() {
    const repository = { saved: [], load: async () => ({ library: null, userData: null }), save: async snapshot => {
        repository.saved.push(snapshot);
    } };
    const snapshot = { library: createLibrary([BOOK_A, BOOK_B], null), userData: { bookshelves: [], notes: {} } };
    return { session: new LibrarySession(repository, snapshot), repository };
}

/**
 * 決まった答えを返す fetch の代わりを作る。
 * @param {Object<string, {ok?: boolean, status?: number, json: unknown}>} responses - URL ごとの答え
 * @returns {{fetch: function(string): Promise<Object>, requestedUrls: string[]}}
 */
function createFetchStub(responses) {
    const requestedUrls = [];
    return {
        requestedUrls,
        fetch: async url => {
            requestedUrls.push(url);
            const { ok = true, status = 200, json } = responses[url];
            return { ok, status, json: async () => json };
        }
    };
}

describe('parseKindleFile', () => {
    test('本の配列を、ファイルにある順の本に変える', () => {
        const books = parseKindleFile(JSON.stringify([
            { bookId: 'K1', title: '本 1', authors: '著者', acquiredTime: 1, extra: '写さない項目' },
            { bookId: 'K2', title: '本 2', authors: '著者' }
        ]));

        assert.deepEqual(books.map(book => [book.bookId, book.title, book.acquiredTime]), [['K1', '本 1', 1], ['K2', '本 2', undefined]]);
        assert.equal(Object.hasOwn(books[0], 'extra'), false);
    });

    test('bookId の代わりに asin を持つ古い形式の本は、asin を ID にする', () => {
        assert.equal(parseKindleFile(JSON.stringify([{ asin: 'K1', title: '本 1' }]))[0].bookId, 'K1');
    });

    for (const [name, text, messagePattern] of [
        ['JSON でない', 'これは JSON ではない', /JSON として読めません/],
        ['配列でない', '{"books": []}', /本の配列ではありません/],
        ['ID のない本がある', JSON.stringify([{ bookId: 'K1' }, { title: 'ID のない本' }]), /2 件目を本として読めません/],
        ['本がオブジェクトでない', '["K1"]', /1 件目を本として読めません/]
    ]) {
        test(`${name}ファイルは、KindleFileFormatError にする`, () => {
            assert.throws(() => parseKindleFile(text), error =>
                error instanceof KindleFileFormatError && messagePattern.test(error.message));
        });
    }
});

describe('readKindleFile', () => {
    test('選んだファイルの中身を、本に変える', async () => {
        const file = new Blob([JSON.stringify([{ bookId: 'K1', title: '本 1' }])]);

        assert.deepEqual((await readKindleFile(file)).map(book => book.bookId), ['K1']);
    });

    test('ファイルを開けないときは、KindleFileFormatError にする', async () => {
        const unreadableFile = { text: async () => {
            throw new DOMException('A requested file or directory could not be found.', 'NotFoundError');
        } };

        await assert.rejects(readKindleFile(unreadableFile), error =>
            error instanceof KindleFileFormatError && /ファイルを開けません/.test(error.message));
    });
});

describe('importKindleBooks', () => {
    test('保存できなかったときは、拒否して、蔵書を変えない', async () => {
        const { session, repository } = createSession();
        repository.save = async () => {
            throw new Error('保存できません');
        };

        await assert.rejects(importKindleBooks(session, [{ bookId: 'C', title: '本 C' }], IMPORTED_AT), /保存できません/);

        assert.deepEqual(session.books.map(book => book.bookId), ['A', 'B']);
    });

    test('蔵書にない本だけを、Kindle から取り込んだ本として足し、足さなかった数を数える', async () => {
        const { session } = createSession();

        const result = await importKindleBooks(session, [{ bookId: 'A', title: '本 A' }, { bookId: 'C', title: '本 C' }], IMPORTED_AT);

        assert.deepEqual(result, { total: 2, added: 1, skipped: 1, assigned: 0 });
        assert.deepEqual(session.books.map(book => book.bookId), ['A', 'B', 'C']);
        assert.deepEqual(session.books[2], { bookId: 'C', title: '本 C', source: 'kindle_import', addedDate: IMPORTED_AT });
    });

    test('選んだ本どうしで ID が重なるときは、1 冊だけ足す', async () => {
        const { session } = createSession();

        const result = await importKindleBooks(session, [{ bookId: 'C', title: '本 C' }, { bookId: 'C', title: '本 C' }], IMPORTED_AT);

        assert.deepEqual(result, { total: 2, added: 1, skipped: 1, assigned: 0 });
    });

    test('取り込んだ日時を、蔵書の最後に取り込んだ日時にする', async () => {
        const { session } = createSession();

        await importKindleBooks(session, [{ bookId: 'C', title: '本 C' }], IMPORTED_AT);

        assert.equal(session.library.metadata.lastImportDate, IMPORTED_AT);
    });

    test('createExistingBookChecker は、同じ ID の本が蔵書にあるかを答える', () => {
        const isExisting = createExistingBookChecker([BOOK_A]);

        assert.deepEqual([isExisting({ bookId: 'A' }), isExisting({ bookId: 'C' })], [true, false]);
    });
});

describe('GoogleBooksClient', () => {
    const VOLUME = { volumeInfo: { title: '本', authors: ['著者X', '著者Y'], imageLinks: { thumbnail: 't.jpg', large: 'l.jpg' } } };
    const ISBN_URL = 'https://www.googleapis.com/books/v1/volumes?q=isbn%3AB012345678';
    const KEYWORD_URL = 'https://www.googleapis.com/books/v1/volumes?q=B012345678';

    test('商品コードを ISBN として探して見つかれば、その本を返し、語としては探さない', async () => {
        const stub = createFetchStub({ [ISBN_URL]: { json: { items: [VOLUME] } } });

        const volume = await new GoogleBooksClient(stub.fetch).findVolumeByProductCodeOrNull('B012345678');

        assert.deepEqual(volume, { title: '本', authors: '著者X, 著者Y', coverImageUrl: 'l.jpg' });
        assert.deepEqual(stub.requestedUrls, [ISBN_URL]);
    });

    test('ISBN として見つからなければ、語として探す', async () => {
        const stub = createFetchStub({ [ISBN_URL]: { json: { totalItems: 0 } }, [KEYWORD_URL]: { json: { items: [VOLUME] } } });

        const volume = await new GoogleBooksClient(stub.fetch).findVolumeByProductCodeOrNull('B012345678');

        assert.equal(volume.title, '本');
    });

    test('どちらの探し方でも見つからなければ、null を返す', async () => {
        const stub = createFetchStub({ [ISBN_URL]: { json: {} }, [KEYWORD_URL]: { json: { items: [] } } });

        assert.equal(await new GoogleBooksClient(stub.fetch).findVolumeByProductCodeOrNull('B012345678'), null);
    });

    test('タイトル・著者・表紙のない本は、それぞれ null にする', async () => {
        const url = 'https://www.googleapis.com/books/v1/volumes/-DFzEAAAQBAJ';
        const stub = createFetchStub({ [url]: { json: { volumeInfo: {} } } });

        const volume = await new GoogleBooksClient(stub.fetch).getVolume('-DFzEAAAQBAJ');

        assert.deepEqual(volume, { title: null, authors: null, coverImageUrl: null });
    });

    for (const [name, response] of [
        ['サーバーが失敗を返した', { ok: false, status: 404, json: {} }],
        ['答えに本の情報がない', { json: { kind: 'books#volume' } }],
        ['答えがオブジェクトでない', { json: [] }]
    ]) {
        test(`${name}ときは、GoogleBooksRequestError にする`, async () => {
            const stub = createFetchStub({ 'https://www.googleapis.com/books/v1/volumes/abcde': response });

            await assert.rejects(new GoogleBooksClient(stub.fetch).getVolume('abcde'), GoogleBooksRequestError);
        });
    }

    test('通信できないときは、GoogleBooksRequestError にする', async () => {
        const failingFetch = async () => {
            throw new TypeError('Failed to fetch');
        };

        await assert.rejects(new GoogleBooksClient(failingFetch).getVolume('abcde'), GoogleBooksRequestError);
    });

    test('答えを受け取る途中で通信が切れたときは、GoogleBooksRequestError にする', async () => {
        const cutOffFetch = async () => ({ ok: true, status: 200, json: async () => {
            throw new TypeError('network error');
        } });

        await assert.rejects(new GoogleBooksClient(cutOffFetch).getVolume('abcde'), GoogleBooksRequestError);
    });

    test('ISBN として見つからず、語として探す問い合わせが失敗したときは、GoogleBooksRequestError にする', async () => {
        const stub = createFetchStub({ [ISBN_URL]: { json: {} }, [KEYWORD_URL]: { ok: false, status: 500, json: {} } });

        await assert.rejects(
            new GoogleBooksClient(stub.fetch).findVolumeByProductCodeOrNull('B012345678'), GoogleBooksRequestError);
    });

    test('答えが JSON でないときは、GoogleBooksRequestError にする', async () => {
        const htmlFetch = async () => ({ ok: true, status: 200, json: async () => JSON.parse('<html>') });

        await assert.rejects(new GoogleBooksClient(htmlFetch).getVolume('abcde'), GoogleBooksRequestError);
    });
});

describe('手で足す本', () => {
    test('商品コードが Amazon の形なら、Amazon の表紙の URL を持つ、手で足した本を作る', () => {
        const book = createManualBookRecord({ bookId: 'B012345678', title: '本', authors: '著者' }, IMPORTED_AT);

        assert.deepEqual(book, {
            bookId: 'B012345678', title: '本', authors: '著者', acquiredTime: IMPORTED_AT, readStatus: 'UNKNOWN',
            addedDate: IMPORTED_AT, source: 'manual_add',
            productImage: 'https://images-na.ssl-images-amazon.com/images/P/B012345678.01.L.jpg'
        });
    });

    test('商品コードが Amazon の形でなければ、表紙なしにする', () => {
        assert.equal(createManualBookRecord({ bookId: 'abc', title: '本', authors: '著者' }, IMPORTED_AT).productImage, null);
    });

    test('著者が空なら「著者未設定」にする', () => {
        assert.equal(createManualBookRecord({ bookId: 'abc', title: '本', authors: '' }, IMPORTED_AT).authors, '著者未設定');
    });

    test('Google Play Books の本は、受け取った表紙の URL を持つ', () => {
        const fields = { bookId: '-DFzEAAAQBAJ', title: '本', authors: '', coverImageUrl: 'https://books.example/l.jpg' };

        const book = createGoogleBookRecord(fields, IMPORTED_AT);

        assert.deepEqual([book.source, book.productImage, book.authors], ['google_books', 'https://books.example/l.jpg', '著者未設定']);
    });

    for (const [value, expected] of [['B012345678', true], ['4798121967', true], ['b012345678', false], ['B01234567', false], [null, false]]) {
        test(`isAmazonProductCode(${JSON.stringify(value)}) は ${expected}`, () => {
            assert.equal(isAmazonProductCode(value), expected);
        });
    }

    for (const [value, expected] of [
        ['-DFzEAAAQBAJ', true], ['abcde', true], ['abcd', false], ['a b c d e', false],
        ['https://books.google.co.jp/books?id=abc', false], ['', false], [undefined, false]
    ]) {
        test(`isGoogleVolumeId(${JSON.stringify(value)}) は ${expected}`, () => {
            assert.equal(isGoogleVolumeId(value), expected);
        });
    }
});
