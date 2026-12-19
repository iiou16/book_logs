import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
    addBooks, createEmptyLibrary, createLibrary, createLibraryFromFile, removeBook, updateBook
} from '../js/domain/library.js';
import { BookNotFoundError, DuplicateBookError, InvalidBookRecordError } from '../js/domain/errors.js';
import { parseLibraryFile } from '../js/domain/library-file.js';

const KINDLE_BOOK = Object.freeze({ bookId: 'B000000001', title: '取り込んだ本', source: 'kindle_import' });
const MANUAL_BOOK = Object.freeze({ bookId: 'B000000002', title: '手で足した本', source: 'manual_add' });
const IMPORTED_AT = 1700000000000;

/** 取り込んだ本と手で足した本を 1 冊ずつ持つ、凍結した蔵書 */
function createFrozenLibrary() {
    const library = createLibrary([KINDLE_BOOK, MANUAL_BOOK], IMPORTED_AT);
    Object.freeze(library.books);
    return Object.freeze(library);
}

describe('createLibrary', () => {
    test('冊数を、全体・手で足した本・取り込んだ本に分けて数える', () => {
        const googleBook = { bookId: 'G1', source: 'google_books' };

        const library = createLibrary([KINDLE_BOOK, MANUAL_BOOK, googleBook], IMPORTED_AT);

        assert.deepEqual(library.metadata, {
            totalBooks: 3, manuallyAdded: 1, importedFromKindle: 1, lastImportDate: IMPORTED_AT
        });
    });

    test('createEmptyLibrary は、1 冊もなく、取り込んだ日時のない蔵書を返す', () => {
        assert.deepEqual(createEmptyLibrary(), {
            books: [],
            metadata: { totalBooks: 0, manuallyAdded: 0, importedFromKindle: 0, lastImportDate: null }
        });
    });

    test('createLibraryFromFile は、ファイルの本を蔵書にし、書き出した日時を最後に取り込んだ日時にする', () => {
        const libraryFile = parseLibraryFile({
            books: { B000000001: { title: '本', source: 'kindle_import' } },
            exportDate: '2026-11-01T00:00:00.000Z',
            stats: { totalBooks: 5, notesCount: 0 }
        });

        const library = createLibraryFromFile(libraryFile);

        assert.deepEqual(library.books.map(book => book.bookId), ['B000000001']);
        assert.deepEqual(library.metadata, {
            totalBooks: 1, manuallyAdded: 0, importedFromKindle: 1, lastImportDate: '2026-11-01T00:00:00.000Z'
        });
    });
});

describe('addBooks', () => {
    test('本を最後に足し、冊数を数え直す', () => {
        const newBook = { bookId: 'B000000003', source: 'manual_add' };

        const library = addBooks(createFrozenLibrary(), [newBook], null);

        assert.deepEqual(library.books.map(book => book.bookId), ['B000000001', 'B000000002', 'B000000003']);
        assert.equal(library.metadata.manuallyAdded, 2);
    });

    test('取り込んだ日時を渡すと、最後に取り込んだ日時を書き換える。渡さなければ変えない', () => {
        const library = createFrozenLibrary();

        assert.equal(addBooks(library, [], IMPORTED_AT + 1).metadata.lastImportDate, IMPORTED_AT + 1);
        assert.equal(addBooks(library, [], null).metadata.lastImportDate, IMPORTED_AT);
    });

    test('蔵書にある ID の本を足そうとすると DuplicateBookError を投げる', () => {
        assert.throws(() => addBooks(createFrozenLibrary(), [{ bookId: 'B000000001' }], null), error =>
            error instanceof DuplicateBookError && error.message.includes('B000000001'));
    });

    test('足す本どうしで ID が重なると DuplicateBookError を投げる', () => {
        const sameIdBooks = [{ bookId: 'B000000003' }, { bookId: 'B000000003' }];

        assert.throws(() => addBooks(createFrozenLibrary(), sameIdBooks, null), DuplicateBookError);
    });
});

describe('updateBook', () => {
    test('渡した項目だけを書き換え、ほかの本は変えない', () => {
        const library = updateBook(createFrozenLibrary(), 'B000000001', { title: '新しい題' });

        assert.deepEqual(library.books, [{ ...KINDLE_BOOK, title: '新しい題' }, MANUAL_BOOK]);
    });

    test('値が undefined の項目は、本から消す', () => {
        const source = createLibrary([{ ...KINDLE_BOOK, updatedBookId: 'B0UPDATED1' }], null);

        const library = updateBook(source, 'B000000001', { updatedBookId: undefined });

        assert.equal(Object.hasOwn(library.books[0], 'updatedBookId'), false);
    });

    test('bookId を渡すと、本の ID を変える', () => {
        const library = updateBook(createFrozenLibrary(), 'B000000001', { bookId: 'B0RENAMED1' });

        assert.deepEqual(library.books.map(book => book.bookId), ['B0RENAMED1', 'B000000002']);
    });

    test('source を変えると、冊数を数え直す', () => {
        const library = updateBook(createFrozenLibrary(), 'B000000001', { source: 'manual_add' });

        assert.deepEqual([library.metadata.manuallyAdded, library.metadata.importedFromKindle], [2, 0]);
    });

    for (const invalidBookId of [undefined, null, '', 123]) {
        test(`bookId を ${JSON.stringify(invalidBookId)} にしようとすると InvalidBookRecordError を投げる`, () => {
            assert.throws(() => updateBook(createFrozenLibrary(), 'B000000001', { bookId: invalidBookId }), InvalidBookRecordError);
        });
    }

    test('蔵書にない本を書き換えようとすると BookNotFoundError を投げる', () => {
        assert.throws(() => updateBook(createFrozenLibrary(), 'NONE', { title: 'x' }), error =>
            error instanceof BookNotFoundError && error.message.includes('NONE'));
    });

    test('変えた後の ID がほかの本と重なると DuplicateBookError を投げる', () => {
        assert.throws(() => updateBook(createFrozenLibrary(), 'B000000001', { bookId: 'B000000002' }), DuplicateBookError);
    });
});

describe('removeBook', () => {
    test('本を消し、冊数を数え直す', () => {
        const library = removeBook(createFrozenLibrary(), 'B000000001');

        assert.deepEqual(library.books, [MANUAL_BOOK]);
        assert.deepEqual(library.metadata, {
            totalBooks: 1, manuallyAdded: 1, importedFromKindle: 0, lastImportDate: IMPORTED_AT
        });
    });

    test('蔵書にない本を消そうとすると BookNotFoundError を投げる', () => {
        assert.throws(() => removeBook(createFrozenLibrary(), 'NONE'), BookNotFoundError);
    });
});
