import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
    fetchConfig, fetchHighlightFile, fetchHighlightIndexOrNull, fetchKindleBooksOrNull, fetchKindleFetchStatusOrNull,
    fetchLibraryFileOrNull
} from '../js/adapters/data-file-source.js';
import { DataFileReadError, KindleFileFormatError } from '../js/adapters/errors.js';
import { InvalidLibraryFileError } from '../js/domain/errors.js';

/**
 * このテストの間だけ、fetch が決めた応答を返すようにする。呼ばれたときの引数を記録して返す。
 * @param {import('node:test').TestContext} t
 * @param {{status: number, body: string}} response
 * @returns {Array<[string, RequestInit]>} fetch が受け取った引数の記録
 */
function stubFetch(t, { status, body }) {
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        calls.push([url, options]);
        return new Response(body, { status });
    });
    return calls;
}

describe('fetchLibraryFileOrNull', () => {
    test('蔵書ファイルを読み込み、アプリの中で使う形で返す', async t => {
        stubFetch(t, { status: 200, body: JSON.stringify({ books: { B000000001: { title: '本', memo: 'メモ' } } }) });

        const libraryFile = await fetchLibraryFileOrNull({ useCache: true });

        assert.equal(libraryFile.books[0].bookId, 'B000000001');
        assert.deepEqual(libraryFile.notes, { B000000001: { memo: 'メモ' } });
    });

    test('ファイルが置かれていなければ null を返す', async t => {
        stubFetch(t, { status: 404, body: 'Not Found' });

        assert.equal(await fetchLibraryFileOrNull({ useCache: true }), null);
    });

    for (const [label, body] of [['空', ''], ['空白だけ', ' \n']]) {
        test(`中身が${label}なら null を返す`, async t => {
            stubFetch(t, { status: 200, body });

            assert.equal(await fetchLibraryFileOrNull({ useCache: true }), null);
        });
    }

    test('サーバーが 404 以外の失敗を返したら DataFileReadError を投げる', async t => {
        stubFetch(t, { status: 500, body: '' });

        await assert.rejects(fetchLibraryFileOrNull({ useCache: true }), error =>
            error instanceof DataFileReadError && error.message.includes('500'));
    });

    test('JSON として読めなければ DataFileReadError を投げる', async t => {
        stubFetch(t, { status: 200, body: '{"books": ' });

        await assert.rejects(fetchLibraryFileOrNull({ useCache: true }), error =>
            error instanceof DataFileReadError && error.cause instanceof SyntaxError);
    });

    test('蔵書ファイルの形でなければ InvalidLibraryFileError を投げる', async t => {
        stubFetch(t, { status: 200, body: '{"bookshelves": []}' });

        await assert.rejects(fetchLibraryFileOrNull({ useCache: true }), InvalidLibraryFileError);
    });

    test('サーバーに届かなければ DataFileReadError を投げる', async t => {
        t.mock.method(globalThis, 'fetch', async () => {
            throw new TypeError('Failed to fetch');
        });

        await assert.rejects(fetchLibraryFileOrNull({ useCache: true }), DataFileReadError);
    });

    test('useCache が false なら、キャッシュを使わずに取得する', async t => {
        const calls = stubFetch(t, { status: 404, body: '' });

        await fetchLibraryFileOrNull({ useCache: false });

        assert.deepEqual(calls, [['data/library.json', { cache: 'no-store' }]]);
    });
});

describe('fetchConfig', () => {
    test('設定ファイルの項目と値を返す', async t => {
        stubFetch(t, { status: 200, body: '{"affiliateId": "", "booksPerPage": 100}' });

        assert.deepEqual(await fetchConfig(), { affiliateId: '', booksPerPage: 100 });
    });

    test('ファイルが置かれていなければ DataFileReadError を投げる', async t => {
        stubFetch(t, { status: 404, body: '' });

        await assert.rejects(fetchConfig(), error =>
            error instanceof DataFileReadError && error.message.includes('data/config.json'));
    });

    test('JSON として読めなければ DataFileReadError を投げる', async t => {
        stubFetch(t, { status: 200, body: 'not json' });

        await assert.rejects(fetchConfig(), DataFileReadError);
    });
});

describe('fetchHighlightIndexOrNull', () => {
    test('一覧表を、キャッシュを使わずに取得して返す', async t => {
        const calls = stubFetch(t, { status: 200, body: JSON.stringify({ B000000001: 'book.md' }) });

        assert.deepEqual(await fetchHighlightIndexOrNull(), { B000000001: 'book.md' });
        assert.deepEqual(calls, [['data/highlights-index.json', { cache: 'no-store' }]]);
    });

    test('一覧表が置かれていなければ null を返す', async t => {
        stubFetch(t, { status: 404, body: 'Not Found' });

        assert.equal(await fetchHighlightIndexOrNull(), null);
    });

    test('サーバーが 404 以外の失敗を返したら DataFileReadError を投げる', async t => {
        stubFetch(t, { status: 500, body: '' });

        await assert.rejects(fetchHighlightIndexOrNull(), error =>
            error instanceof DataFileReadError && error.message.includes('500'));
    });

    test('JSON として読めなければ DataFileReadError を投げる', async t => {
        stubFetch(t, { status: 200, body: '{' });

        await assert.rejects(fetchHighlightIndexOrNull(), DataFileReadError);
    });

    for (const [label, body] of [['配列', '[]'], ['null', 'null'], ['ファイル名が文字列でない', '{"B000000001": 1}'],
        ['ファイル名が空', '{"B000000001": ""}']]) {
        test(`中身が${label}なら DataFileReadError を投げる`, async t => {
            stubFetch(t, { status: 200, body });

            await assert.rejects(fetchHighlightIndexOrNull(), error =>
                error instanceof DataFileReadError && error.message.includes('一覧表'));
        });
    }
});

describe('fetchKindleBooksOrNull', () => {
    test('一覧を、キャッシュを使わずに取得して、本の配列で返す', async t => {
        const calls = stubFetch(t, { status: 200, body: JSON.stringify([{ asin: 'B000000001', title: '本', authors: '著者' }]) });

        const books = await fetchKindleBooksOrNull();

        assert.deepEqual(books.map(book => book.bookId), ['B000000001']);
        assert.deepEqual(calls, [['data/kindle.json', { cache: 'no-store' }]]);
    });

    test('一覧が置かれていなければ null を返す', async t => {
        stubFetch(t, { status: 404, body: 'Not Found' });

        assert.equal(await fetchKindleBooksOrNull(), null);
    });

    test('サーバーが 404 以外の失敗を返したら DataFileReadError を投げる', async t => {
        stubFetch(t, { status: 500, body: '' });

        await assert.rejects(fetchKindleBooksOrNull(), error =>
            error instanceof DataFileReadError && error.message.includes('data/kindle.json'));
    });

    for (const [label, body] of [['JSON でない', '{'], ['本の配列でない', '{}'], ['空', '']]) {
        test(`中身が${label}なら KindleFileFormatError を投げる`, async t => {
            stubFetch(t, { status: 200, body });

            await assert.rejects(fetchKindleBooksOrNull(), KindleFileFormatError);
        });
    }
});

describe('fetchKindleBooksOrNull: 通信が切れたとき', () => {
    test('中身を受け取る途中で通信が切れたら、ファイルの場所を含む DataFileReadError を投げる', async t => {
        t.mock.method(globalThis, 'fetch', async () => ({
            status: 200,
            ok: true,
            text: async () => {
                throw new TypeError('network error');
            }
        }));

        await assert.rejects(fetchKindleBooksOrNull(), error =>
            error instanceof DataFileReadError && error.message.includes('data/kindle.json'));
    });
});

describe('fetchKindleFetchStatusOrNull', () => {
    test('取得の記録を、キャッシュを使わずに取得して返す', async t => {
        const status = { attemptedAt: '2026-12-24T04:00:00.000Z', succeeded: false, bookCount: null, errorMessage: '理由', notices: [] };
        const calls = stubFetch(t, { status: 200, body: JSON.stringify(status) });

        assert.deepEqual(await fetchKindleFetchStatusOrNull(), status);
        assert.deepEqual(calls, [['data/kindle-fetch-status.json', { cache: 'no-store' }]]);
    });

    test('記録が置かれていなければ null を返す', async t => {
        stubFetch(t, { status: 404, body: 'Not Found' });

        assert.equal(await fetchKindleFetchStatusOrNull(), null);
    });

    for (const [label, body] of [['JSON でない', '{'], ['記録の形でない', '{"succeeded": true}']]) {
        test(`中身が${label}なら、ファイルの場所を含む DataFileReadError を投げる`, async t => {
            stubFetch(t, { status: 200, body });

            await assert.rejects(fetchKindleFetchStatusOrNull(), error =>
                error instanceof DataFileReadError && error.message.includes('data/kindle-fetch-status.json'));
        });
    }
});

describe('fetchHighlightFile', () => {
    test('ハイライトのファイルの中身を返す', async t => {
        const calls = stubFetch(t, { status: 200, body: '## Highlights\n' });

        assert.equal(await fetchHighlightFile('book.md'), '## Highlights\n');
        assert.equal(calls[0][0], 'data/HighlightsASCII/book.md');
    });

    test('ファイルが置かれていなければ DataFileReadError を投げる', async t => {
        stubFetch(t, { status: 404, body: 'Not Found' });

        await assert.rejects(fetchHighlightFile('book.md'), error =>
            error instanceof DataFileReadError && error.message.includes('data/HighlightsASCII/book.md'));
    });
});
