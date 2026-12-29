import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
    addRule, clearAutoAssign, forgetAssignments, getAutoAssign, moveRule, readStoredAutoAssign, recordManualAddition,
    recordManualRemoval, rememberAssignments, removeRule, replaceRule
} from '../js/domain/bookshelf-auto-assign.js';
import {
    BookshelfNotFoundError, BookshelfRuleNotFoundError, DuplicateBookshelfRuleError, InvalidUserDataError
} from '../js/domain/errors.js';
import {
    clearBookData, createUserDataFromLibraryFile, readStoredUserData, removeBookReferences, removeBookshelf,
    renameBookReferences
} from '../js/domain/user-data.js';
import { parseLibraryFile } from '../js/domain/library-file.js';

const MANGA_RULE = Object.freeze({ id: 'rule_manga', bookshelfId: 'manga', clue: 'label', keyword: 'コミック' });
const NOVEL_RULE = Object.freeze({ id: 'rule_novel', bookshelfId: 'novel', clue: 'label', keyword: '文庫' });
const TECH_RULE = Object.freeze({ id: 'rule_tech', bookshelfId: 'tech', clue: 'no-label' });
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

/** 本棚が 3 つあり、決まりも覚えも持たない、凍結したユーザーデータ */
function createUserData() {
    return deepFreeze({
        bookshelves: [
            { id: 'manga', name: '漫画', books: ['A', 'B'] },
            { id: 'novel', name: '小説', books: ['C'] },
            { id: 'tech', name: '技術書', books: [] }
        ],
        notes: {},
        bookOrder: {},
        seriesOverrides: {},
        settings: {}
    });
}

/** 決まりが 3 つ、自動で入れた覚えが A・B・C に、手で外した覚えが A・D にある、凍結したユーザーデータ */
function createUserDataWithRecords() {
    return deepFreeze({
        ...createUserData(),
        bookshelfAutoAssign: {
            rules: [MANGA_RULE, NOVEL_RULE, TECH_RULE],
            assignments: {
                A: { bookshelfId: 'manga', reason: 'rule', ruleId: 'rule_manga' },
                B: { bookshelfId: 'manga', reason: 'series' },
                C: { bookshelfId: 'novel', reason: 'rule', ruleId: 'rule_novel' }
            },
            exclusions: { manga: ['D'], novel: ['A', 'D'] }
        }
    });
}

describe('決まりと覚えを読む', () => {
    test('項目を持たないユーザーデータは、決まりも覚えもないとして読む。項目は足さない', () => {
        const userData = readStoredUserData({ bookshelves: [] });

        assert.equal(Object.hasOwn(userData, 'bookshelfAutoAssign'), false);
        assert.deepEqual(getAutoAssign(userData), { rules: [], assignments: {}, exclusions: {} });
    });

    test('保存されていた決まりと覚えを、そのまま読む', () => {
        const stored = createUserDataWithRecords();

        assert.deepEqual(getAutoAssign(readStoredUserData(stored)), stored.bookshelfAutoAssign);
    });

    test('自動で入れた覚えのある本が、その本棚に入っていなければ、読み込みを失敗にする', () => {
        const { bookshelves } = createUserData();
        const bookshelfAutoAssign = { rules: [], assignments: { Z: { bookshelfId: 'manga', reason: 'series' } }, exclusions: {} };

        assert.throws(
            () => readStoredUserData({ bookshelves, bookshelfAutoAssign }), /assignments に、その本棚に入っていない本があります: Z/
        );
    });

    test('手で外した覚えのある本が、その本棚に入っていれば、読み込みを失敗にする', () => {
        const { bookshelves } = createUserData();
        const bookshelfAutoAssign = { rules: [], assignments: {}, exclusions: { manga: ['A'] } };

        assert.throws(
            () => readStoredUserData({ bookshelves, bookshelfAutoAssign }), /exclusions に、その本棚に入っている本があります: A/
        );
    });

    test('蔵書ファイルに書かれた決まりと覚えを、ユーザーデータに写す', () => {
        const { bookshelves, bookshelfAutoAssign } = createUserDataWithRecords();

        const userData = createUserDataFromLibraryFile(
            parseLibraryFile({ books: {}, bookshelves, bookshelfAutoAssign }), CREATED_AT
        );

        assert.deepEqual(userData.bookshelfAutoAssign, bookshelfAutoAssign);
    });

    test('決まりと覚えが書かれていない蔵書ファイルからは、項目を足さない', () => {
        const userData = createUserDataFromLibraryFile(parseLibraryFile({ books: {} }), CREATED_AT);

        assert.equal(Object.hasOwn(userData, 'bookshelfAutoAssign'), false);
    });

    test('蔵書ファイルに null と書かれた決まりと覚えは、ないものとせず、読み込みを失敗にする', () => {
        const libraryFile = parseLibraryFile({ books: {}, bookshelfAutoAssign: null });

        assert.throws(() => createUserDataFromLibraryFile(libraryFile, CREATED_AT), InvalidUserDataError);
    });

    test('決まりの行き先・自動で入れた覚え・手で外した覚えが、ない本棚を指していたら、読み込みを失敗にする', () => {
        const { bookshelves } = createUserData();
        const pointingToMissingShelf = [
            { rules: [{ ...MANGA_RULE, bookshelfId: 'missing' }], assignments: {}, exclusions: {} },
            { rules: [], assignments: { A: { bookshelfId: 'missing', reason: 'series' } }, exclusions: {} },
            { rules: [], assignments: {}, exclusions: { missing: ['A'] } }
        ];

        pointingToMissingShelf.forEach(bookshelfAutoAssign => {
            assert.throws(
                () => readStoredUserData({ bookshelves, bookshelfAutoAssign }), /ない本棚を指しています: missing/
            );
            assert.throws(
                () => createUserDataFromLibraryFile(parseLibraryFile({ books: {}, bookshelves, bookshelfAutoAssign }), CREATED_AT),
                InvalidUserDataError
            );
        });
    });

    test('正しい形でない決まりと覚えは、捨てずに、読み込みを失敗にする', () => {
        const valid = { rules: [MANGA_RULE], assignments: {}, exclusions: {} };
        const invalidValues = [
            null,
            [],
            { ...valid, rules: 'コミック' },
            { ...valid, rules: [{ ...MANGA_RULE, keyword: '' }] },
            { ...valid, rules: [{ ...MANGA_RULE, clue: 'genre' }] },
            { ...valid, rules: [MANGA_RULE, MANGA_RULE] },
            { ...valid, assignments: [] },
            { ...valid, assignments: { A: { bookshelfId: 'manga', reason: 'rule' } } },
            { ...valid, assignments: { A: { bookshelfId: '', reason: 'series' } } },
            { ...valid, assignments: { A: { bookshelfId: 'manga', reason: 'guess' } } },
            { ...valid, exclusions: { manga: 'A' } },
            { ...valid, exclusions: { manga: [1] } },
            { rules: [], assignments: {} }
        ];

        invalidValues.forEach(bookshelfAutoAssign => {
            assert.throws(
                () => readStoredAutoAssign(bookshelfAutoAssign), InvalidUserDataError, JSON.stringify(bookshelfAutoAssign)
            );
            assert.throws(() => readStoredUserData({ bookshelves: [], bookshelfAutoAssign }), InvalidUserDataError);
        });
    });
});

describe('決まりを足す・直す・消す・並べ替える', () => {
    test('addRule は、決まりを並びの最後に足す。本棚の中身は変えない', () => {
        const userData = createUserData();

        const added = addRule(addRule(userData, MANGA_RULE), NOVEL_RULE);

        assert.deepEqual(getAutoAssign(added).rules, [MANGA_RULE, NOVEL_RULE]);
        assert.equal(added.bookshelves, userData.bookshelves);
    });

    test('addRule は、ない本棚を行き先にする決まりを足さない', () => {
        assert.throws(() => addRule(createUserData(), { ...NOVEL_RULE, bookshelfId: 'missing' }), BookshelfNotFoundError);
    });

    test('addRule は、同じ ID の決まりを足さない', () => {
        const userData = addRule(createUserData(), MANGA_RULE);

        assert.throws(() => addRule(userData, { ...NOVEL_RULE, id: MANGA_RULE.id }), DuplicateBookshelfRuleError);
    });

    test('replaceRule は、同じ ID の決まりを、並びの位置を変えずに入れ替える', () => {
        const edited = { ...NOVEL_RULE, clue: 'title', keyword: '物語' };

        const replaced = replaceRule(createUserDataWithRecords(), edited);

        assert.deepEqual(getAutoAssign(replaced).rules, [MANGA_RULE, edited, TECH_RULE]);
    });

    test('replaceRule は、ない決まりを入れ替えない', () => {
        assert.throws(() => replaceRule(createUserDataWithRecords(), { ...NOVEL_RULE, id: 'missing' }), BookshelfRuleNotFoundError);
    });

    test('replaceRule は、行き先を、ない本棚に変えない', () => {
        assert.throws(
            () => replaceRule(createUserDataWithRecords(), { ...NOVEL_RULE, bookshelfId: 'missing' }), BookshelfNotFoundError
        );
    });

    test('removeRule は、決まりだけを消し、その決まりで入れた本と覚えは残す', () => {
        const userData = createUserDataWithRecords();

        const removed = removeRule(userData, MANGA_RULE.id);

        assert.deepEqual(getAutoAssign(removed).rules, [NOVEL_RULE, TECH_RULE]);
        assert.equal(removed.bookshelves, userData.bookshelves);
        assert.deepEqual(getAutoAssign(removed).assignments, userData.bookshelfAutoAssign.assignments);
    });

    test('removeRule は、ない決まりを消そうとすると断る', () => {
        assert.throws(() => removeRule(createUserDataWithRecords(), 'missing'), BookshelfRuleNotFoundError);
    });

    const readRuleOrder = userData => getAutoAssign(userData).rules.map(rule => rule.id);

    test('moveRule は、決まりを、先に試す側へ動かす', () => {
        const moved = moveRule(createUserDataWithRecords(), TECH_RULE.id, -1);

        assert.deepEqual(readRuleOrder(moved), ['rule_manga', 'rule_tech', 'rule_novel']);
    });

    test('moveRule は、決まりを、後に試す側へ動かす', () => {
        const moved = moveRule(createUserDataWithRecords(), MANGA_RULE.id, 1);

        assert.deepEqual(readRuleOrder(moved), ['rule_novel', 'rule_manga', 'rule_tech']);
    });

    test('moveRule は、並びの端にある決まりを、端の外へは動かさない', () => {
        const userData = createUserDataWithRecords();

        assert.equal(moveRule(userData, MANGA_RULE.id, -1), userData);
        assert.equal(moveRule(userData, TECH_RULE.id, 1), userData);
    });

    test('moveRule は、ない決まりを動かそうとすると断る', () => {
        assert.throws(() => moveRule(createUserDataWithRecords(), 'missing', 1), BookshelfRuleNotFoundError);
    });
});

describe('覚えを書く・消す', () => {
    test('rememberAssignments は、自動で入れた覚えを書き、同じ本の前の覚えを置き換える', () => {
        const userData = createUserDataWithRecords();

        const remembered = rememberAssignments(userData, { A: { bookshelfId: 'novel', reason: 'series' } });

        assert.deepEqual(getAutoAssign(remembered).assignments.A, { bookshelfId: 'novel', reason: 'series' });
        assert.deepEqual(getAutoAssign(remembered).assignments.B, { bookshelfId: 'manga', reason: 'series' });
        assert.equal(rememberAssignments(userData, {}), userData);
    });

    test('forgetAssignments は、自動で入れた覚えを消す', () => {
        const forgotten = forgetAssignments(createUserDataWithRecords(), ['A', 'Z']);

        assert.deepEqual(Object.keys(getAutoAssign(forgotten).assignments), ['B', 'C']);
    });

    test('forgetAssignments は、覚えのない本だけを渡されたら、何も変えない', () => {
        const userData = createUserDataWithRecords();

        assert.equal(forgetAssignments(userData, ['Z']), userData);
    });

    test('recordManualRemoval は、手で外したことを覚え、その本棚への、自動で入れた覚えを消す', () => {
        const userData = createUserDataWithRecords();

        const { assignments, exclusions } = getAutoAssign(recordManualRemoval(userData, 'manga', ['A', 'C']));

        assert.deepEqual(exclusions, { manga: ['D', 'A', 'C'], novel: ['A', 'D'] });
        // C の覚えは、別の本棚（小説）へのものなので、残す
        assert.deepEqual(Object.keys(assignments), ['B', 'C']);
    });

    test('recordManualRemoval は、もう覚えている本を、重ねて覚えない', () => {
        const userData = createUserDataWithRecords();

        assert.equal(recordManualRemoval(userData, 'manga', ['D']), userData);
    });

    test('recordManualAddition は、その本棚の、手で外した覚えを消す', () => {
        const added = recordManualAddition(createUserDataWithRecords(), 'novel', ['A']);

        assert.deepEqual(getAutoAssign(added).exclusions, { manga: ['D'], novel: ['D'] });
    });

    test('recordManualAddition は、外した本がなくなった本棚を、キーごと消す', () => {
        const added = recordManualAddition(createUserDataWithRecords(), 'manga', ['D']);

        assert.deepEqual(getAutoAssign(added).exclusions, { novel: ['A', 'D'] });
    });

    test('recordManualAddition は、手で外した覚えのない本を渡されたら、何も変えない', () => {
        const userData = createUserDataWithRecords();
        const userDataWithoutRecords = createUserData();

        assert.equal(recordManualAddition(userData, 'tech', ['Z']), userData);
        assert.equal(recordManualAddition(userDataWithoutRecords, 'manga', ['A']), userDataWithoutRecords);
    });
});

describe('本棚や本を消す・ID を変えるときに、覚えも直す', () => {
    test('removeBookshelf は、その本棚を行き先にする決まりと、その本棚への覚えを消す', () => {
        const removed = removeBookshelf(createUserDataWithRecords(), 'manga');

        assert.deepEqual(getAutoAssign(removed), {
            rules: [NOVEL_RULE, TECH_RULE],
            assignments: { C: { bookshelfId: 'novel', reason: 'rule', ruleId: 'rule_novel' } },
            exclusions: { novel: ['A', 'D'] }
        });
    });

    test('決まりも覚えも持たないユーザーデータの本棚を消しても、項目を足さない', () => {
        assert.equal(Object.hasOwn(removeBookshelf(createUserData(), 'manga'), 'bookshelfAutoAssign'), false);
    });

    test('removeBookReferences は、消した本の覚えを消す', () => {
        const { assignments, exclusions } = getAutoAssign(removeBookReferences(createUserDataWithRecords(), 'A'));

        assert.deepEqual(Object.keys(assignments), ['B', 'C']);
        assert.deepEqual(exclusions, { manga: ['D'], novel: ['D'] });
    });

    test('renameBookReferences は、覚えを新しい ID に付け替える', () => {
        const { assignments, exclusions } = getAutoAssign(renameBookReferences(createUserDataWithRecords(), 'A', 'A2'));

        assert.deepEqual(assignments.A2, { bookshelfId: 'manga', reason: 'rule', ruleId: 'rule_manga' });
        assert.equal(Object.hasOwn(assignments, 'A'), false);
        assert.deepEqual(exclusions, { manga: ['D'], novel: ['A2', 'D'] });
    });

    test('clearBookData は、本棚がなくなるので、決まりも覚えもすべて消す', () => {
        assert.deepEqual(getAutoAssign(clearBookData(createUserDataWithRecords())), { rules: [], assignments: {}, exclusions: {} });
    });

    test('clearAutoAssign は、決まりも覚えもなければ、何も変えない', () => {
        const userData = createUserData();

        assert.equal(clearAutoAssign(userData), userData);
    });
});
