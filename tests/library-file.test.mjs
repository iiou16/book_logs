import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLibraryFile, serializeLibraryFile } from '../js/domain/library-file.js';
import { InvalidBookRecordError, InvalidLibraryFileError } from '../js/domain/errors.js';

const EXPORTED_AT = new Date('2026-12-19T01:02:03.000Z');

/**
 * 全項目を持つ本を作る。
 * @param {string} bookId
 * @param {Object} overrides - 上書きする項目
 */
function createBook(bookId, overrides = {}) {
    return {
        bookId,
        title: `${bookId} のタイトル`,
        authors: '著者A',
        acquiredTime: 1700000000000,
        readStatus: 'READ',
        productImage: `https://example.com/${bookId}.jpg`,
        source: 'kindle_import',
        addedDate: 1700000001000,
        ...overrides
    };
}

/** 書き出せる項目をすべて持つデータ */
function createFullContent() {
    return {
        books: [createBook('B000000001', { updatedBookId: 'B000000009' }), createBook('-DFzEAAAQBAJ', { source: 'google_books' })],
        notes: { B000000001: { memo: 'よかった' } },
        bookshelves: [{ id: 'bookshelf_1', name: '技術書', emoji: '💻', description: '', isPublic: true, books: ['B000000001'], createdAt: '2026-01-01T00:00:00.000Z' }],
        bookOrder: { all: ['-DFzEAAAQBAJ', 'B000000001'], bookshelf_1: ['B000000001'] },
        seriesOverrides: { B000000001: { seriesName: 'シリーズ', volumeNumber: 1 }, '-DFzEAAAQBAJ': { excluded: true } },
        bookshelfAutoAssign: {
            rules: [{ id: 'rule_1', bookshelfId: 'bookshelf_1', clue: 'no-label' }],
            assignments: { B000000001: { bookshelfId: 'bookshelf_1', reason: 'rule', ruleId: 'rule_1' } },
            exclusions: { bookshelf_1: ['-DFzEAAAQBAJ'] }
        },
        settings: { defaultView: 'covers', booksPerPage: 100, sortOrder: 'custom' }
    };
}

describe('serializeLibraryFile', () => {
    test('蔵書ファイルの形で書き出す', () => {
        const content = createFullContent();

        const fileData = serializeLibraryFile(content, EXPORTED_AT);

        assert.deepEqual(fileData, {
            exportDate: '2026-12-19T01:02:03.000Z',
            books: {
                B000000001: {
                    title: 'B000000001 のタイトル',
                    authors: '著者A',
                    acquiredTime: 1700000000000,
                    readStatus: 'READ',
                    productImage: 'https://example.com/B000000001.jpg',
                    source: 'kindle_import',
                    addedDate: 1700000001000,
                    memo: 'よかった',
                    updatedBookId: 'B000000009'
                },
                '-DFzEAAAQBAJ': {
                    title: '-DFzEAAAQBAJ のタイトル',
                    authors: '著者A',
                    acquiredTime: 1700000000000,
                    readStatus: 'READ',
                    productImage: 'https://example.com/-DFzEAAAQBAJ.jpg',
                    source: 'google_books',
                    addedDate: 1700000001000,
                    memo: ''
                }
            },
            bookshelves: content.bookshelves,
            settings: content.settings,
            bookOrder: content.bookOrder,
            seriesOverrides: content.seriesOverrides,
            bookshelfAutoAssign: content.bookshelfAutoAssign,
            readingCorrections: content.readingCorrections,
            stats: { totalBooks: 2, notesCount: 1 },
            version: '2.0'
        });
    });

    test('affiliateId は書き出さない', () => {
        const content = { ...createFullContent(), settings: { defaultView: 'list', affiliateId: 'tag-22' } };

        assert.deepEqual(serializeLibraryFile(content, EXPORTED_AT).settings, { defaultView: 'list' });
    });

    test('表紙のない本（null）は、productImage を空文字で書き出す', () => {
        const content = { ...createFullContent(), books: [createBook('b1', { productImage: null })], notes: {} };

        assert.equal(serializeLibraryFile(content, EXPORTED_AT).books.b1.productImage, '');
    });

    test('渡したデータを書き換えない', () => {
        const content = createFullContent();
        const before = structuredClone(content);

        serializeLibraryFile(content, EXPORTED_AT);

        assert.deepEqual(content, before);
    });
});

describe('parseLibraryFile', () => {
    for (const [name, value] of [['bookshelves', {}], ['bookOrder', []], ['settings', 'covers']]) {
        test(`${name} が正しい形でない蔵書ファイルは、InvalidLibraryFileError にする`, () => {
            assert.throws(() => parseLibraryFile({ books: {}, [name]: value }), error =>
                error instanceof InvalidLibraryFileError && error.message.includes(name));
        });
    }

    test('bookshelves・bookOrder・settings が null の蔵書ファイルは、それらがないものとして読む', () => {
        const parsed = parseLibraryFile({ books: {}, bookshelves: null, bookOrder: null, settings: null });

        assert.deepEqual([parsed.bookshelves, parsed.bookOrder, parsed.settings], [[], {}, null]);
    });

    test('書き出したデータを読み込むと、元のデータに戻る', () => {
        const content = createFullContent();

        const parsed = parseLibraryFile(JSON.parse(JSON.stringify(serializeLibraryFile(content, EXPORTED_AT))));

        assert.deepEqual(parsed.books, content.books);
        assert.deepEqual(parsed.notes, content.notes);
        assert.deepEqual(parsed.bookshelves, content.bookshelves);
        assert.deepEqual(parsed.bookOrder, content.bookOrder);
        assert.deepEqual(parsed.seriesOverrides, content.seriesOverrides);
        assert.deepEqual(parsed.settings, content.settings);
        assert.equal(parsed.exportDate, '2026-12-19T01:02:03.000Z');
        assert.deepEqual(parsed.stats, { totalBooks: 2, notesCount: 1 });
        assert.equal(parsed.version, '2.0');
    });

    test('本の中の memo は notes に移し、本には残さない', () => {
        const parsed = parseLibraryFile({ books: { b1: { title: '本', memo: 'メモ' } } });

        assert.deepEqual(parsed.notes, { b1: { memo: 'メモ' } });
        assert.equal(Object.hasOwn(parsed.books[0], 'memo'), false);
    });

    test('メモのない本は notes に入らない', () => {
        const parsed = parseLibraryFile({ books: { b1: { memo: '' }, b2: {} } });

        assert.deepEqual(parsed.notes, {});
    });

    test('本の ID は books のキーから決まる', () => {
        const parsed = parseLibraryFile({ books: { B000000001: { title: '本' } } });

        assert.equal(parsed.books[0].bookId, 'B000000001');
    });

    test('古い形式（asin、updatedAsin）の本を読める', () => {
        const parsed = parseLibraryFile({ books: { key: { asin: 'B000000002', updatedAsin: 'B000000008', memo: 'メモ' } } });

        assert.equal(parsed.books[0].bookId, 'B000000002');
        assert.equal(parsed.books[0].updatedBookId, 'B000000008');
        assert.deepEqual(parsed.notes, { B000000002: { memo: 'メモ' } });
    });

    test('books のほかの項目がないファイルは、空の本棚・並び順・シリーズ設定として読み、振り分けの決まりと覚えはないとする', () => {
        const parsed = parseLibraryFile({ books: {} });

        assert.deepEqual(parsed, {
            books: [],
            notes: {},
            bookshelves: [],
            bookOrder: {},
            seriesOverrides: {},
            hasBookshelfAutoAssign: false,
            bookshelfAutoAssign: undefined,
            readingCorrections: undefined,
            settings: null,
            exportDate: null,
            stats: null,
            version: null
        });
    });

    test('seriesOverrides のキーがあれば、不正な値でもそのまま返す', () => {
        assert.equal(parseLibraryFile({ books: {}, seriesOverrides: null }).seriesOverrides, null);
    });

    for (const [label, fileData] of [['null', null], ['配列', []], ['文字列', 'x']]) {
        test(`中身が${label}なら InvalidLibraryFileError を投げる`, () => {
            assert.throws(() => parseLibraryFile(fileData), InvalidLibraryFileError);
        });
    }

    for (const [label, books] of [['ない', undefined], ['配列', []], ['null', null]]) {
        test(`books が${label}なら、books が不正だと分かる InvalidLibraryFileError を投げる`, () => {
            assert.throws(() => parseLibraryFile({ books }), error =>
                error instanceof InvalidLibraryFileError && error.message.includes('books'));
        });
    }

    test('本のデータがオブジェクトでなければ、どの本かが分かる InvalidLibraryFileError を投げる', () => {
        assert.throws(() => parseLibraryFile({ books: { B000000001: 'x' } }), error =>
            error instanceof InvalidLibraryFileError && error.message.includes('B000000001')
                && error.cause instanceof InvalidBookRecordError);
    });
});

describe('serializeLibraryFile: 蔵書にない本のメモ', () => {
    test('蔵書にない本のメモは本の中に書き出さないが、notesCount には数える', () => {
        const content = { ...createFullContent(), notes: { B000000001: { memo: 'ある本' }, GONE000001: { memo: 'ない本' } } };

        const fileData = serializeLibraryFile(content, EXPORTED_AT);

        assert.equal(Object.hasOwn(fileData.books, 'GONE000001'), false);
        assert.equal(fileData.stats.notesCount, 2);
    });
});

describe('serializeLibraryFile: 項目の足りない本', () => {
    test('本にない項目を、作った値で埋めて書き出さない', () => {
        const content = { ...createFullContent(), books: [{ bookId: 'B000000001', title: '題だけの本' }], notes: {} };

        const fileBook = serializeLibraryFile(content, EXPORTED_AT).books.B000000001;

        assert.deepEqual(JSON.parse(JSON.stringify(fileBook)), { title: '題だけの本', productImage: '', memo: '' });
    });
});

describe('蔵書ファイル: Amazon が漫画としているかの値（R-データ-3）', () => {
    test('値を持つ本は、書き出して読み込むと、同じ値を持つ。値のない本は、項目を持たない', () => {
        const content = {
            ...createFullContent(),
            books: [createBook('B000000001', { mangaOrComic: true }), createBook('-DFzEAAAQBAJ', { mangaOrComic: false }), createBook('B000000003')],
            bookOrder: {},
            bookshelfAutoAssign: { rules: [], assignments: {}, exclusions: {} }
        };

        const fileData = JSON.parse(JSON.stringify(serializeLibraryFile(content, EXPORTED_AT)));
        const parsedBooks = new Map(parseLibraryFile(fileData).books.map(book => [book.bookId, book]));

        assert.equal(parsedBooks.get('B000000001').mangaOrComic, true);
        assert.equal(parsedBooks.get('-DFzEAAAQBAJ').mangaOrComic, false);
        assert.equal(Object.hasOwn(fileData.books.B000000003, 'mangaOrComic'), false);
        assert.equal(Object.hasOwn(parsedBooks.get('B000000003'), 'mangaOrComic'), false);
    });
});
