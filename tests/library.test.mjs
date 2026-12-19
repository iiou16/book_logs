import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyLibrary, createLibraryFromFile } from '../js/book-manager.js';
import { parseLibraryFile } from '../js/domain/library-file.js';

const FILE_BOOKS = Object.freeze({
    B000000001: { title: '本 1' },
    B000000002: { title: '本 2' }
});

describe('createLibraryFromFile', () => {
    test('蔵書ファイルの本をそのまま蔵書にし、すべて取り込んだ本として数える', () => {
        const libraryFile = parseLibraryFile({ books: FILE_BOOKS, exportDate: '2026-11-01T00:00:00.000Z' });

        const library = createLibraryFromFile(libraryFile);

        assert.deepEqual(library.books.map(book => book.bookId), ['B000000001', 'B000000002']);
        assert.deepEqual(library.metadata, {
            totalBooks: 2, manuallyAdded: 0, importedFromKindle: 2, lastImportDate: '2026-11-01T00:00:00.000Z'
        });
    });

    test('ファイルに書かれた冊数が本の数と違えば、totalBooks はファイルの値、importedFromKindle は本の数にする', () => {
        const libraryFile = parseLibraryFile({ books: FILE_BOOKS, stats: { totalBooks: 5, notesCount: 0 } });

        const { metadata } = createLibraryFromFile(libraryFile);

        assert.equal(metadata.totalBooks, 5);
        assert.equal(metadata.importedFromKindle, 2);
    });

    test('エクスポート日時のないファイルなら、lastImportDate は null にする', () => {
        const libraryFile = parseLibraryFile({ books: FILE_BOOKS });

        assert.equal(createLibraryFromFile(libraryFile).metadata.lastImportDate, null);
    });
});

describe('createEmptyLibrary', () => {
    test('1 冊もなく、集計がすべて 0 の蔵書を返す', () => {
        assert.deepEqual(createEmptyLibrary(), {
            books: [],
            metadata: { totalBooks: 0, manuallyAdded: 0, importedFromKindle: 0, lastImportDate: null }
        });
    });
});
