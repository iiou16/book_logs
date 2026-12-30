// Kindle for Web の本の一覧から、Amazon が漫画としているかの値を集める部品のテスト
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { KindleRequestTimeoutError, KindleResponseFormatError, KindleSignInRequiredError } from '../scripts/kindle-fetch/errors.mjs';
import { addMangaFields } from '../scripts/kindle-fetch/manga-flags.mjs';
import { parseRecencyPage } from '../scripts/kindle-fetch/reading-data.mjs';

/**
 * 書き出す本を作る。
 * @param {string} asin
 * @param {Object} overrides - 上書きする項目
 */
function createEntry(asin, overrides = {}) {
    return { title: `本 ${asin}`, authors: '著者', acquiredTime: 1, readStatus: 'UNKNOWN', asin, productImage: '', ...overrides };
}

/**
 * 「最近の順」の 1 回分の応答の本文を作る。
 * @param {[string, *][]} items - 本の asin と、mangaOrComicAsin の値
 * @param {string|null} paginationToken - 続きの印。なければ null
 */
function createPageText(items, paginationToken) {
    const itemsList = items.map(([asin, mangaOrComicAsin]) => ({ asin, mangaOrComicAsin }));
    return JSON.stringify(paginationToken === null ? { itemsList } : { itemsList, paginationToken });
}

/**
 * 決めた応答を順に返す、Kindle for Web の代わりを作る。呼ばれたことを calls に残す。
 * @param {(string|Error)[]} responses - 問い合わせるたびに、先頭から返す本文。Error なら、それを投げる
 */
function createReader(responses) {
    const calls = [];
    const remaining = [...responses];
    return {
        calls,
        openLibrary: async () => {
            calls.push('open');
        },
        requestPage: async paginationToken => {
            calls.push(paginationToken);
            const response = remaining.shift();
            if (response instanceof Error) {
                throw response;
            }
            return response;
        },
        waitBeforeNextPage: async () => {
            calls.push('wait');
        }
    };
}

describe('parseRecencyPage（R-決まり-8）', () => {
    test('本の asin と、漫画かどうかの値と、続きの印を返す', () => {
        assert.deepEqual(parseRecencyPage(createPageText([['B000000001', true], ['B000000002', false]], '32')), {
            items: [{ asin: 'B000000001', mangaOrComic: true }, { asin: 'B000000002', mangaOrComic: false }],
            nextPaginationToken: '32'
        });
    });

    test('続きの印がないか null なら、続きなしとして返す', () => {
        assert.equal(parseRecencyPage(createPageText([], null)).nextPaginationToken, null);
        assert.equal(parseRecencyPage(JSON.stringify({ itemsList: [], paginationToken: null })).nextPaginationToken, null);
    });

    for (const [label, value] of [['文字列', 'true'], ['ない', undefined], ['null', null]]) {
        test(`漫画かどうかの値が${label}本があれば、KindleResponseFormatError を投げる`, () => {
            assert.throws(
                () => parseRecencyPage(createPageText([['B000000001', true], ['B000000002', value]], null)), KindleResponseFormatError
            );
        });
    }

    for (const [label, token] of [['数', 32], ['空の文字列', '']]) {
        test(`続きの印が${label}なら、KindleResponseFormatError を投げる`, () => {
            assert.throws(
                () => parseRecencyPage(JSON.stringify({ itemsList: [], paginationToken: token })), KindleResponseFormatError
            );
        });
    }

    test('本の一覧のない応答は、KindleResponseFormatError を投げる', () => {
        assert.throws(() => parseRecencyPage('{}'), KindleResponseFormatError);
        assert.throws(() => parseRecencyPage('<html>'), KindleResponseFormatError);
    });
});

describe('addMangaFields: 値のない本がないとき（R-決まり-8）', () => {
    test('どの本も値を持っていれば、Kindle for Web を開かない', async () => {
        const entries = [createEntry('A', { mangaOrComic: true }), createEntry('B', { mangaOrComic: null })];
        const reader = createReader([]);

        const result = await addMangaFields(entries, [], reader);

        assert.deepEqual(result, { entries, notices: [] });
        assert.deepEqual(reader.calls, []);
    });

    test('すべてを問い合わせ直した本にも、前の一覧の値（一覧になかったことを表す null も）を写して、問い合わせない', async () => {
        const previousEntries = [createEntry('A', { mangaOrComic: false }), createEntry('B', { mangaOrComic: null })];
        const reader = createReader([]);

        const result = await addMangaFields([createEntry('A'), createEntry('B')], previousEntries, reader);

        assert.deepEqual(result.entries.map(entry => entry.mangaOrComic), [false, null]);
        assert.deepEqual(reader.calls, []);
    });
});

describe('addMangaFields: 値のない本があるとき（R-決まり-8）', () => {
    test('値のない本がすべて見つかったところで、たどるのをやめる。並びは変えない', async () => {
        const entries = [createEntry('NEW'), createEntry('OLD', { mangaOrComic: false })];
        const reader = createReader([createPageText([['NEW', true], ['OLD', false]], '32')]);

        const result = await addMangaFields(entries, [], reader);

        assert.deepEqual(result.entries.map(entry => [entry.asin, entry.mangaOrComic]), [['NEW', true], ['OLD', false]]);
        assert.deepEqual(result.notices, []);
        assert.deepEqual(reader.calls, ['open', null]);
    });

    test('見つかるまで、続きの印を渡して、間を空けながらたどる', async () => {
        const reader = createReader([
            createPageText([['X', true]], '32'), createPageText([['Y', true]], '82'), createPageText([['A', false]], '132')
        ]);

        const result = await addMangaFields([createEntry('A')], [], reader);

        assert.equal(result.entries[0].mangaOrComic, false);
        assert.deepEqual(reader.calls, ['open', null, 'wait', '32', 'wait', '82']);
    });

    test('終わりまでたどっても一覧にない本には、null を付ける', async () => {
        const reader = createReader([createPageText([['A', true]], '32'), createPageText([['X', false]], null)]);

        const result = await addMangaFields([createEntry('A'), createEntry('MISSING')], [], reader);

        assert.deepEqual(result.entries.map(entry => entry.mangaOrComic), [true, null]);
        assert.deepEqual(result.notices, []);
    });

    test('一覧にあっても、値が真偽値でない本があれば、一覧になかったことにせず、値なしのままにして、知らせを返す', async () => {
        const reader = createReader([createPageText([['A', 'yes']], null)]);

        const result = await addMangaFields([createEntry('A')], [], reader);

        assert.equal(Object.hasOwn(result.entries[0], 'mangaOrComic'), false);
        assert.match(result.notices[0], /1 冊について受け取れませんでした/);
        assert.match(result.notices[0], /真偽値でない本があります/);
    });

    test('たどる途中で受け取った値は、前に null を付けた本にも付ける', async () => {
        const entries = [createEntry('NEW'), createEntry('LATE', { mangaOrComic: null })];
        const reader = createReader([createPageText([['LATE', true], ['NEW', false]], '32')]);

        const result = await addMangaFields(entries, [], reader);

        assert.deepEqual(result.entries.map(entry => entry.mangaOrComic), [false, true]);
    });
});

describe('addMangaFields: 前の一覧に、真偽値でも null でもない値があるとき（R-決まり-8）', () => {
    test('その値を持ったままの本と、前の一覧から引き継ぐ本の、どちらも、値のない本として探し直す', async () => {
        const previousEntries = [createEntry('KEPT', { mangaOrComic: 'true' }), createEntry('REFETCHED', { mangaOrComic: 1 })];
        const reader = createReader([createPageText([['KEPT', true], ['REFETCHED', false]], null)]);

        const result = await addMangaFields([previousEntries[0], createEntry('REFETCHED')], previousEntries, reader);

        assert.deepEqual(result.entries.map(entry => entry.mangaOrComic), [true, false]);
    });

    test('探し直しに失敗しても、誤った値は書き出さない', async () => {
        const entries = [createEntry('A', { mangaOrComic: 'true' })];
        const reader = createReader([new KindleRequestTimeoutError('応答しませんでした')]);

        const result = await addMangaFields(entries, entries, reader);

        assert.equal(Object.hasOwn(result.entries[0], 'mangaOrComic'), false);
        assert.equal(result.notices.length, 1);
    });
});

describe('addMangaFields: 途中で失敗したとき（R-決まり-8）', () => {
    const failures = [
        ['応答がない', new KindleRequestTimeoutError('応答しませんでした')],
        ['応答の形が違う', new KindleResponseFormatError('形が違います')]
    ];
    for (const [label, failure] of failures) {
        test(`2 回目の問い合わせで${label}ときは、それまでの値を付け、残りは値なしのままにして、知らせを返す`, async () => {
            const reader = createReader([createPageText([['A', true]], '32'), failure]);

            const result = await addMangaFields([createEntry('A'), createEntry('B'), createEntry('C')], [], reader);

            assert.equal(result.entries[0].mangaOrComic, true);
            assert.equal(Object.hasOwn(result.entries[1], 'mangaOrComic'), false);
            assert.equal(Object.hasOwn(result.entries[2], 'mangaOrComic'), false);
            assert.equal(result.notices.length, 1);
            assert.match(result.notices[0], /2 冊について受け取れませんでした/);
            assert.ok(result.notices[0].includes(failure.message));
        });
    }

    test('Kindle for Web がサインインを求めたときは、どの本も値なしのままにして、知らせを返す', async () => {
        const reader = createReader([]);
        reader.openLibrary = async () => {
            throw new KindleSignInRequiredError('サインインしていません');
        };

        const result = await addMangaFields([createEntry('A')], [], reader);

        assert.equal(Object.hasOwn(result.entries[0], 'mangaOrComic'), false);
        assert.match(result.notices[0], /1 冊について受け取れませんでした（サインインしていません）/);
    });

    test('続きの印が前と同じなら、たどるのをやめて、知らせを返す', async () => {
        const reader = createReader([
            createPageText([['X', true]], '32'), createPageText([['Y', true]], '32'), createPageText([['Z', true]], '32')
        ]);

        const result = await addMangaFields([createEntry('A')], [], reader);

        assert.match(result.notices[0], /続きの印が、前と同じでした/);
        assert.deepEqual(reader.calls, ['open', null, 'wait', '32']);
    });

    test('1 冊も受け取らないまま一覧が終わったら、一覧になかったことにせず、値なしのままにして、知らせを返す', async () => {
        const reader = createReader([createPageText([], null)]);

        const result = await addMangaFields([createEntry('A'), createEntry('B')], [], reader);

        assert.deepEqual(result.entries.map(entry => Object.hasOwn(entry, 'mangaOrComic')), [false, false]);
        assert.match(result.notices[0], /2 冊について受け取れませんでした/);
        assert.match(result.notices[0], /本が 1 冊もありませんでした/);
    });

    test('知らせを返した回の値なしの本は、次の取得で、値を受け取り直す', async () => {
        const failed = await addMangaFields([createEntry('A')], [], createReader([createPageText([], null)]));

        const retried = await addMangaFields(failed.entries, failed.entries, createReader([createPageText([['A', true]], null)]));

        assert.equal(retried.entries[0].mangaOrComic, true);
        assert.deepEqual(retried.notices, []);
    });

    test('知らない種類の例外は、そのまま投げる', async () => {
        const failure = new TypeError('プログラムの誤り');
        const reader = createReader([failure]);

        await assert.rejects(addMangaFields([createEntry('A')], [], reader), error => error === failure);
    });
});
