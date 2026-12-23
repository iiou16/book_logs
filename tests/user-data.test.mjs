import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
    addBooksToBookshelf, addBookshelf, clearBookData, createDefaultUserData, createUserDataFromLibraryFile,
    findKnownKindleBookIdsOrNull, getBookshelf, moveBookInOrder, moveBookshelf, readStoredUserData, removeBookReferences,
    removeBooksFromBookshelf, removeBookshelf, renameBookReferences, setBookOrder, setKnownKindleBookIds, setMemo,
    updateBookshelf
} from '../js/domain/user-data.js';
import { BookshelfNotFoundError, InvalidUserDataError } from '../js/domain/errors.js';
import { parseLibraryFile } from '../js/domain/library-file.js';

const CREATED_AT = new Date('2026-12-01T00:00:00.000Z');

/**
 * 中身まで書き換えられないようにする。操作が元のデータを書き換えたら、テストが例外で落ちる。
 * @param {*} value
 */
function deepFreeze(value) {
    if (value !== null && typeof value === 'object') {
        Object.values(value).forEach(deepFreeze);
        Object.freeze(value);
    }
    return value;
}

/** 本 A・B・C に、メモ、本棚、並び順、シリーズ設定、隠す本がある、凍結したユーザーデータ */
function createUserData() {
    return deepFreeze({
        exportDate: '2026-11-01T00:00:00.000Z',
        bookshelves: [
            { id: 'shelf1', name: '棚 1', books: ['A', 'B'] },
            { id: 'shelf2', name: '棚 2', books: ['B', 'C'] },
            { id: 'shelf3', name: '棚 3', books: [] }
        ],
        notes: { A: { memo: 'A のメモ' }, B: { memo: 'B のメモ' } },
        settings: { coverSize: 'large' },
        bookOrder: { all: ['C', 'A', 'B'], shelf1: ['B', 'A'] },
        seriesOverrides: { A: { seriesName: '物語', volumeNumber: 1 }, B: { excluded: true } },
        hiddenBooks: ['A'],
        stats: { totalBooks: 3, notesCount: 2 },
        version: '2.0'
    });
}

describe('ユーザーデータを作る', () => {
    test('createDefaultUserData は、本棚もメモもない、作った日時を持つユーザーデータを返す', () => {
        assert.deepEqual(createDefaultUserData(CREATED_AT), {
            exportDate: '2026-12-01T00:00:00.000Z',
            bookshelves: [],
            notes: {},
            settings: {},
            bookOrder: {},
            seriesOverrides: {},
            stats: { totalBooks: 0, notesCount: 0 },
            version: '2.0'
        });
    });

    test('createUserDataFromLibraryFile は、蔵書ファイルの本棚・メモ・並び順・シリーズ設定・設定を写す', () => {
        const libraryFile = parseLibraryFile({
            exportDate: '2026-11-01T00:00:00.000Z',
            books: { A: { title: '本', memo: 'メモ' } },
            bookshelves: [{ id: 'shelf1', books: ['A'] }],
            bookOrder: { all: ['A'] },
            seriesOverrides: { A: { excluded: true } },
            settings: { coverSize: 'small' },
            stats: { totalBooks: 1, notesCount: 1 },
            version: '2.0'
        });

        assert.deepEqual(createUserDataFromLibraryFile(libraryFile, CREATED_AT), {
            exportDate: '2026-11-01T00:00:00.000Z',
            bookshelves: [{ id: 'shelf1', books: ['A'] }],
            notes: { A: { memo: 'メモ' } },
            settings: { coverSize: 'small' },
            bookOrder: { all: ['A'] },
            seriesOverrides: { A: { excluded: true } },
            stats: { totalBooks: 1, notesCount: 1 },
            version: '2.0'
        });
    });

    test('createUserDataFromLibraryFile は、中の本を持たない本棚を、空の本棚として補う', () => {
        const libraryFile = parseLibraryFile({ books: {}, bookshelves: [{ id: 'shelf1', name: '棚' }] });

        const userData = createUserDataFromLibraryFile(libraryFile, CREATED_AT);

        assert.deepEqual(userData.bookshelves, [{ id: 'shelf1', name: '棚', books: [] }]);
        assert.deepEqual(removeBookReferences(userData, 'A').bookshelves, userData.bookshelves);
    });

    test('createUserDataFromLibraryFile は、本棚の中の本が配列でなければ InvalidUserDataError を投げる', () => {
        const libraryFile = parseLibraryFile({ books: {}, bookshelves: [{ id: 'shelf1', books: 'A' }] });

        assert.throws(() => createUserDataFromLibraryFile(libraryFile, CREATED_AT), InvalidUserDataError);
    });

    test('createUserDataFromLibraryFile は、ファイルにない日時・設定・集計・版を補う', () => {
        const userData = createUserDataFromLibraryFile(parseLibraryFile({ books: {} }), CREATED_AT);

        assert.deepEqual(
            [userData.exportDate, userData.settings, userData.stats, userData.version],
            ['2026-12-01T00:00:00.000Z', {}, { totalBooks: 0, notesCount: 0 }, '2.0']
        );
    });
});

describe('readStoredUserData', () => {
    test('項目がそろっていれば、そのまま返す', () => {
        const stored = createUserData();

        assert.deepEqual(readStoredUserData(stored), stored);
    });

    test('古い版が保存したデータにない項目を、空として補う', () => {
        const userData = readStoredUserData({ bookshelves: [{ id: 'shelf1', name: '棚' }], version: '1.0' });

        assert.deepEqual(userData, {
            bookshelves: [{ id: 'shelf1', name: '棚', books: [] }],
            notes: {},
            bookOrder: {},
            seriesOverrides: {},
            settings: {},
            version: '1.0'
        });
    });

    test('シリーズ設定は、中身を確かめずにそのまま返す', () => {
        assert.equal(readStoredUserData({ seriesOverrides: null }).seriesOverrides, null);
    });

    for (const [key, value] of [['bookshelves', {}], ['notes', []], ['bookOrder', 'x'], ['settings', null]]) {
        test(`${key} が ${JSON.stringify(value)} なら、項目名を含む InvalidUserDataError を投げる`, () => {
            assert.throws(() => readStoredUserData({ [key]: value }), error =>
                error instanceof InvalidUserDataError && error.message.includes(key));
        });
    }

    test('本棚がオブジェクトでなければ InvalidUserDataError を投げる', () => {
        assert.throws(() => readStoredUserData({ bookshelves: ['shelf1'] }), InvalidUserDataError);
    });

    test('本棚の中の本が配列でなければ InvalidUserDataError を投げる', () => {
        assert.throws(() => readStoredUserData({ bookshelves: [{ id: 'shelf1', books: 'A' }] }), InvalidUserDataError);
    });

    test('確かめ済みの Kindle の本の ID は、あればそのまま返し、なければ補わない', () => {
        assert.deepEqual(readStoredUserData({ knownKindleBookIds: ['A'] }).knownKindleBookIds, ['A']);
        assert.equal(Object.hasOwn(readStoredUserData({}), 'knownKindleBookIds'), false);
    });

    for (const value of ['A', [1], null]) {
        test(`確かめ済みの Kindle の本の ID が ${JSON.stringify(value)} なら、項目名を含む InvalidUserDataError を投げる`, () => {
            assert.throws(() => readStoredUserData({ knownKindleBookIds: value }), error =>
                error instanceof InvalidUserDataError && error.message.includes('knownKindleBookIds'));
        });
    }
});

describe('確かめ済みの Kindle の本の ID', () => {
    test('findKnownKindleBookIdsOrNull は、自動で取り込んだことがなければ null を返す', () => {
        assert.equal(findKnownKindleBookIdsOrNull(createUserData()), null);
    });

    test('setKnownKindleBookIds で書き換えた ID を、findKnownKindleBookIdsOrNull が返す。ほかの項目は変わらない', () => {
        const userData = setKnownKindleBookIds(createUserData(), ['A', 'B']);

        assert.deepEqual(findKnownKindleBookIdsOrNull(userData), ['A', 'B']);
        assert.deepEqual({ ...userData, knownKindleBookIds: undefined }, { ...createUserData(), knownKindleBookIds: undefined });
    });

    test('clearBookData は、確かめ済みの ID を残す（空にした蔵書へ、Kindle の本をすべて戻さない）', () => {
        const cleared = clearBookData(setKnownKindleBookIds(createUserData(), ['A']));

        assert.deepEqual(findKnownKindleBookIdsOrNull(cleared), ['A']);
    });
});

describe('メモ', () => {
    test('setMemo は、その本のメモだけを書き換える', () => {
        const userData = setMemo(createUserData(), 'A', '新しいメモ');

        assert.deepEqual(userData.notes, { ...createUserData().notes, A: { memo: '新しいメモ' } });
    });

    test('メモのない本に書くと、その本のメモが増える', () => {
        assert.deepEqual(setMemo(createUserData(), 'C', 'メモ').notes.C, { memo: 'メモ' });
    });
});

describe('本棚', () => {
    test('addBookshelf は、本棚を最後に足す', () => {
        const userData = addBookshelf(createUserData(), { id: 'shelf4', name: '棚 4', books: [] });

        assert.deepEqual(userData.bookshelves.map(bookshelf => bookshelf.id), ['shelf1', 'shelf2', 'shelf3', 'shelf4']);
    });

    test('updateBookshelf は、渡した項目だけを書き換える', () => {
        const userData = updateBookshelf(createUserData(), 'shelf1', { name: '新しい名前' });

        assert.deepEqual(userData.bookshelves[0], { id: 'shelf1', name: '新しい名前', books: ['A', 'B'] });
    });

    test('removeBookshelf は、本棚だけを消す', () => {
        const userData = removeBookshelf(createUserData(), 'shelf2');

        assert.deepEqual(userData.bookshelves.map(bookshelf => bookshelf.id), ['shelf1', 'shelf3']);
        assert.deepEqual(userData.notes, createUserData().notes);
    });

    test('moveBookshelf は、後ろの本棚を前の本棚の位置へ動かす', () => {
        const userData = moveBookshelf(createUserData(), 'shelf3', 'shelf1');

        assert.deepEqual(userData.bookshelves.map(bookshelf => bookshelf.id), ['shelf3', 'shelf1', 'shelf2']);
    });

    test('moveBookshelf は、前の本棚を後ろの本棚の位置へ動かす', () => {
        const userData = moveBookshelf(createUserData(), 'shelf1', 'shelf3');

        assert.deepEqual(userData.bookshelves.map(bookshelf => bookshelf.id), ['shelf2', 'shelf3', 'shelf1']);
    });

    test('addBooksToBookshelf は、まだ入っていない本だけを最後に足す', () => {
        const userData = addBooksToBookshelf(createUserData(), 'shelf1', ['B', 'C', 'C']);

        assert.deepEqual(userData.bookshelves[0].books, ['A', 'B', 'C']);
    });

    test('removeBooksFromBookshelf は、その本棚からだけ本を外す', () => {
        const userData = removeBooksFromBookshelf(createUserData(), 'shelf1', ['B']);

        assert.deepEqual(userData.bookshelves.map(bookshelf => bookshelf.books), [['A'], ['B', 'C'], []]);
    });

    test('getBookshelf は、その ID の本棚を返す', () => {
        assert.equal(getBookshelf(createUserData(), 'shelf2').name, '棚 2');
    });

    for (const [label, operate] of [
        ['getBookshelf', userData => getBookshelf(userData, 'none')],
        ['updateBookshelf', userData => updateBookshelf(userData, 'none', {})],
        ['removeBookshelf', userData => removeBookshelf(userData, 'none')],
        ['moveBookshelf（動かす本棚）', userData => moveBookshelf(userData, 'none', 'shelf1')],
        ['moveBookshelf（動かす先）', userData => moveBookshelf(userData, 'shelf1', 'none')],
        ['addBooksToBookshelf', userData => addBooksToBookshelf(userData, 'none', ['A'])],
        ['removeBooksFromBookshelf', userData => removeBooksFromBookshelf(userData, 'none', ['A'])]
    ]) {
        test(`${label} は、本棚がなければ ID を含む BookshelfNotFoundError を投げる`, () => {
            assert.throws(() => operate(createUserData()), error =>
                error instanceof BookshelfNotFoundError && error.message.includes('none'));
        });
    }
});

describe('並び順', () => {
    test('moveBookInOrder は、本を別の本の直前へ動かす', () => {
        assert.deepEqual(moveBookInOrder(['A', 'B', 'C'], 'C', 'A'), ['C', 'A', 'B']);
        assert.deepEqual(moveBookInOrder(['A', 'B', 'C'], 'A', 'C'), ['B', 'A', 'C']);
    });

    test('moveBookInOrder は、並び順にない本を、動かす先の直前に入れる', () => {
        assert.deepEqual(moveBookInOrder(['A', 'B'], 'C', 'B'), ['A', 'C', 'B']);
    });

    test('moveBookInOrder は、動かす先が並び順になければ、最後へ動かす', () => {
        assert.deepEqual(moveBookInOrder(['A', 'B', 'C'], 'A', 'Z'), ['B', 'C', 'A']);
    });

    test('setBookOrder は、その本棚の並び順だけを書き換える', () => {
        const userData = setBookOrder(createUserData(), 'shelf2', ['C', 'B']);

        assert.deepEqual(userData.bookOrder, { all: ['C', 'A', 'B'], shelf1: ['B', 'A'], shelf2: ['C', 'B'] });
    });
});

describe('本を消す・ID を変える・すべて消す', () => {
    test('removeBookReferences は、メモ・シリーズ設定・本棚・並び順・隠す本から、その本を取り除く', () => {
        const userData = removeBookReferences(createUserData(), 'A');

        assert.deepEqual(userData, {
            ...createUserData(),
            bookshelves: [
                { id: 'shelf1', name: '棚 1', books: ['B'] },
                { id: 'shelf2', name: '棚 2', books: ['B', 'C'] },
                { id: 'shelf3', name: '棚 3', books: [] }
            ],
            notes: { B: { memo: 'B のメモ' } },
            bookOrder: { all: ['C', 'B'], shelf1: ['B'] },
            seriesOverrides: { B: { excluded: true } },
            hiddenBooks: []
        });
    });

    test('renameBookReferences は、メモ・シリーズ設定・本棚・並び順・隠す本を、新しい ID に付け替える', () => {
        const userData = renameBookReferences(createUserData(), 'A', 'A2');

        assert.deepEqual(userData, {
            ...createUserData(),
            bookshelves: [
                { id: 'shelf1', name: '棚 1', books: ['A2', 'B'] },
                { id: 'shelf2', name: '棚 2', books: ['B', 'C'] },
                { id: 'shelf3', name: '棚 3', books: [] }
            ],
            notes: { A2: { memo: 'A のメモ' }, B: { memo: 'B のメモ' } },
            bookOrder: { all: ['C', 'A2', 'B'], shelf1: ['B', 'A2'] },
            seriesOverrides: { A2: { seriesName: '物語', volumeNumber: 1 }, B: { excluded: true } },
            hiddenBooks: ['A2']
        });
    });

    test('メモもシリーズ設定もない本の ID を変えても、ほかの本のデータは変わらない', () => {
        const userData = renameBookReferences(createUserData(), 'C', 'C2');

        assert.deepEqual(userData.notes, createUserData().notes);
        assert.deepEqual(userData.seriesOverrides, createUserData().seriesOverrides);
        assert.deepEqual(userData.bookOrder.all, ['C2', 'A', 'B']);
    });

    test('隠す本を持たないユーザーデータには、隠す本の項目を足さない', () => {
        const { hiddenBooks, ...withoutHiddenBooks } = createUserData();

        assert.equal(Object.hasOwn(removeBookReferences(withoutHiddenBooks, 'A'), 'hiddenBooks'), false);
        assert.equal(Object.hasOwn(renameBookReferences(withoutHiddenBooks, 'A', 'A2'), 'hiddenBooks'), false);
        assert.equal(Object.hasOwn(clearBookData(withoutHiddenBooks), 'hiddenBooks'), false);
    });

    test('clearBookData は、本に付いていたデータをすべて消し、表示の設定は残す', () => {
        assert.deepEqual(clearBookData(createUserData()), {
            exportDate: '2026-11-01T00:00:00.000Z',
            bookshelves: [],
            notes: {},
            settings: { coverSize: 'large' },
            bookOrder: {},
            seriesOverrides: {},
            hiddenBooks: [],
            stats: { totalBooks: 0, notesCount: 0 },
            version: '2.0'
        });
    });
});
