import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchConfig, fetchLibraryFileOrNull } from '../js/adapters/data-file-source.js';
import { DataFileReadError } from '../js/adapters/errors.js';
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
        assert.deepEqual(libraryFile.notes, { B000000001: { memo: 'メモ', rating: 0 } });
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
