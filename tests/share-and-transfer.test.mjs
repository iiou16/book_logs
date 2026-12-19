import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { listBookshelfBooks } from '../js/domain/book-list.js';
import { createLibrary } from '../js/domain/library.js';
import { InvalidSharedPageTemplateError, buildSharedPageHtml } from '../js/ui/static-page-html.js';
import { LibrarySession } from '../js/usecases/library-session.js';
import { createConfigFileData } from '../js/usecases/transfer-library.js';

// 共有ページの日付は、実行する環境のタイムゾーンで出すので、その環境のタイムゾーンでの日時から作る
const GENERATED_AT = new Date(2026, 11, 1, 12);
const BOOKSHELF = Object.freeze({
    id: 'shelf1', name: '棚', emoji: '🚀', description: '説明', isPublic: true, books: ['A'],
    createdAt: new Date(2026, 0, 15, 12).toISOString()
});
const BOOK_A = Object.freeze({ bookId: 'A', title: '本 A', authors: '著者 A' });
const BOOK_B = Object.freeze({ bookId: 'B', title: '本 B', authors: '著者 B' });
const BOOK_C = Object.freeze({ bookId: 'C', title: '本 C', authors: '著者 C' });

/**
 * 共有ページに載せるものを作る。
 * @param {Object} overrides - 既定から変える項目
 */
function createContent(overrides = {}) {
    return {
        bookshelf: BOOKSHELF,
        books: [{ book: BOOK_A, note: undefined, linkUrl: 'https://store.example/A', coverImageUrl: 'https://img.example/A.jpg' }],
        pageUrl: 'https://app.example/static/shelf1.html',
        emptyBookshelfImageUrl: 'https://app.example/images/default.png',
        generatedAt: GENERATED_AT,
        ...overrides
    };
}

describe('listBookshelfBooks', () => {
    const books = [BOOK_A, BOOK_B, BOOK_C];

    test('本棚に足した順に並べる', () => {
        assert.deepEqual(listBookshelfBooks(books, { books: ['C', 'A'] }, []), [BOOK_C, BOOK_A]);
    });

    test('手で並べた順があれば、その順に並べ、並べていない本を、足した順のまま後ろに置く', () => {
        assert.deepEqual(listBookshelfBooks(books, { books: ['C', 'A', 'B'] }, ['B']), [BOOK_B, BOOK_C, BOOK_A]);
    });

    test('本棚にあっても蔵書にない本は、載せない', () => {
        assert.deepEqual(listBookshelfBooks(books, { books: ['A', 'none'] }, ['none']), [BOOK_A]);
    });
});

describe('buildSharedPageHtml', () => {
    test('本棚の名前・絵文字・説明・冊数・URL を、置き換え箇所に入れる', () => {
        const template = '{{BOOKSHELF_EMOJI}}|{{BOOKSHELF_NAME}}|{{BOOKSHELF_DESCRIPTION}}|{{TOTAL_BOOKS}}|{{BOOKSHELF_URL}}';

        assert.equal(buildSharedPageHtml(template, createContent()), '🚀|棚|説明|1|https://app.example/static/shelf1.html');
    });

    test('同じ置き換え箇所が何度あっても、すべてに入れる', () => {
        assert.equal(buildSharedPageHtml('{{BOOKSHELF_NAME}}・{{BOOKSHELF_NAME}}', createContent()), '棚・棚');
    });

    test('絵文字と説明のない本棚には、既定の絵文字と、名前から作った説明を入れる', () => {
        const content = createContent({ bookshelf: { ...BOOKSHELF, emoji: '', description: '' } });

        assert.equal(buildSharedPageHtml('{{BOOKSHELF_EMOJI}}|{{BOOKSHELF_DESCRIPTION}}', content), '📚|棚の本棚です');
    });

    test('本棚を作った日を入れる', () => {
        assert.equal(buildSharedPageHtml('{{CREATED_DATE}}', createContent()), '2026年1月15日');
    });

    test('作った日のない本棚には、共有ページを作った日を入れる', () => {
        const { createdAt, ...bookshelfWithoutDate } = BOOKSHELF;

        assert.equal(buildSharedPageHtml('{{CREATED_DATE}}', createContent({ bookshelf: bookshelfWithoutDate })), '2026年12月1日');
    });

    test('代表の画像は、最初の本の表紙にする', () => {
        assert.equal(buildSharedPageHtml('{{BOOKSHELF_COVER_IMAGE}}', createContent()), 'https://img.example/A.jpg');
    });

    test('本のない本棚の代表の画像は、本のない本棚用の画像にする', () => {
        const content = createContent({ books: [] });

        assert.equal(buildSharedPageHtml('{{BOOKSHELF_COVER_IMAGE}}|{{TOTAL_BOOKS}}', content), 'https://app.example/images/default.png|0');
    });

    test('本のタイトル・著者・リンク・表紙を載せる', () => {
        const page = buildSharedPageHtml('{{BOOKS_HTML}}', createContent());

        assert.match(page, /<a href="https:\/\/store\.example\/A" target="_blank" rel="noopener noreferrer">/);
        assert.match(page, /src="https:\/\/img\.example\/A\.jpg"/);
        assert.match(page, /<div class="static-book-title">本 A<\/div>/);
        assert.match(page, /<div class="static-book-author">著者 A<\/div>/);
    });

    test('星評価とメモのある本には、星とメモを載せる', () => {
        const [sharedBook] = createContent().books;
        const content = createContent({ books: [{ ...sharedBook, note: { rating: 2, memo: 'メモ' } }] });

        const page = buildSharedPageHtml('{{BOOKS_HTML}}', content);

        assert.match(page, /<div class="static-book-rating">⭐⭐<\/div>/);
        assert.match(page, /<div class="static-book-memo">メモ<\/div>/);
    });

    test('星評価もメモもない本には、星とメモの欄を作らない', () => {
        assert.doesNotMatch(buildSharedPageHtml('{{BOOKS_HTML}}', createContent()), /static-book-rating|static-book-memo/);
    });

    test('本棚と本の値は、エスケープして入れる', () => {
        const content = createContent({ bookshelf: { ...BOOKSHELF, name: '<b>棚</b>' } });

        assert.equal(buildSharedPageHtml('{{BOOKSHELF_NAME}}', content), '&lt;b&gt;棚&lt;/b&gt;');
    });

    test('入れた値に置き換え箇所の形の文字があっても、もう一度は置き換えない', () => {
        const content = createContent({ bookshelf: { ...BOOKSHELF, name: '{{TOTAL_BOOKS}}' } });

        assert.equal(buildSharedPageHtml('{{BOOKSHELF_NAME}}', content), '{{TOTAL_BOOKS}}');
    });

    test('入れた値に $& のような、置き換えで特別な意味を持つ文字があっても、そのまま入れる', () => {
        const content = createContent({ bookshelf: { ...BOOKSHELF, name: '$& と $1' } });

        assert.equal(buildSharedPageHtml('[{{BOOKSHELF_NAME}}]', content), '[$&amp; と $1]');
    });

    test('知らない置き換え箇所のあるテンプレートは、InvalidSharedPageTemplateError にする', () => {
        assert.throws(() => buildSharedPageHtml('{{UNKNOWN_NAME}}', createContent()), error =>
            error instanceof InvalidSharedPageTemplateError && error.message.includes('{{UNKNOWN_NAME}}'));
    });
});

describe('createConfigFileData', () => {
    test('表示の設定だけを書き出し、アフィリエイト ID は入れない', () => {
        const settings = {
            affiliateId: 'someone-22', defaultView: 'list', coverSize: 'large', booksPerPage: 50,
            enableSeriesGrouping: false, showImagesInOverview: false, sortOrder: 'title', sortDirection: 'asc'
        };
        const repository = { load: async () => ({ library: null, userData: null }), save: async () => {} };
        const session = new LibrarySession(repository, { library: createLibrary([], null), userData: { settings } });

        const { affiliateId, ...displaySettings } = settings;
        assert.deepEqual(createConfigFileData(session), displaySettings);
    });
});
