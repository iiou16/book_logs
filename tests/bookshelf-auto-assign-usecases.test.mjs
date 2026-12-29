import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { getAutoAssign } from '../js/domain/bookshelf-auto-assign.js';
import { BookshelfNotFoundError, BookshelfRuleNotFoundError } from '../js/domain/errors.js';
import { createLibrary } from '../js/domain/library.js';
import {
    StaleAssignmentPreviewError, addBooksWithAutoAssign, applyBulkAssignment, planBulkAssignment
} from '../js/usecases/bookshelf-auto-assign.js';
import { autoImportKindleBooks, importKindleBooks } from '../js/usecases/import-books.js';
import { LibrarySession } from '../js/usecases/library-session.js';
import { createLibraryFileData } from '../js/usecases/transfer-library.js';

const IMPORTED_AT = 1766000000000;
const MANGA_RULE = Object.freeze({ id: 'rule_manga', bookshelfId: 'manga', clue: 'label', keyword: 'コミック' });

/** 蔵書に前からある、「冒険」の 1 巻。まだどの本棚にも入っていない */
const VOLUME_1 = Object.freeze({ bookId: 'M1', title: '冒険 1 (少年コミックス)', authors: '著者A' });
const VOLUME_2 = Object.freeze({ bookId: 'M2', title: '冒険 2 (少年コミックス)', authors: '著者A' });
/** レーベルが付いていない巻。同じシリーズの巻に合わせないと、どの決まりにも当たらない */
const VOLUME_3 = Object.freeze({ bookId: 'M3', title: '冒険 3', authors: '著者A' });
const UNMATCHED = Object.freeze({ bookId: 'X1', title: '入門 Python', authors: '著者C' });

/**
 * 保存された状態を覚えておくだけの保存先を作る。
 * @returns {{saved: Object[], failNextSave: boolean, save: Function}}
 */
function createRepository() {
    const repository = {
        saved: [],
        failNextSave: false,
        save: async snapshot => {
            if (repository.failNextSave) {
                repository.failNextSave = false;
                throw new Error('保存できません');
            }
            repository.saved.push(snapshot);
        }
    };
    return repository;
}

/**
 * 「漫画」の本棚を持つ状態を作る。
 * @param {Object[]} books - 蔵書の本
 * @param {Object|null} bookshelfAutoAssign - 決まりと覚え。null なら、項目を持たないユーザーデータにする
 * @param {string[]} [mangaBookIds] - 「漫画」の本棚に入っている本
 */
function createSnapshot(books, bookshelfAutoAssign, mangaBookIds = []) {
    const userData = {
        bookshelves: [{ id: 'manga', name: '漫画', books: mangaBookIds }],
        notes: {},
        bookOrder: {},
        seriesOverrides: {},
        settings: {}
    };
    if (bookshelfAutoAssign !== null) {
        userData.bookshelfAutoAssign = bookshelfAutoAssign;
    }
    return { library: createLibrary(books, null), userData };
}

/** 「レーベルに『コミック』を含む本は漫画へ」の決まりだけを持つ、決まりと覚え */
function createMangaRuleOnly() {
    return { rules: [MANGA_RULE], assignments: {}, exclusions: {} };
}

function createSession(snapshot) {
    const repository = createRepository();
    return { repository, session: new LibrarySession(repository, snapshot) };
}

/** 「漫画」の本棚に入っている本を読む */
/**
 * いまの状態から作った計画を、確かめたものとして、まとめての振り分けを実行する。
 * @returns {Promise<Object>} 当てはめた計画
 */
async function applyPlanned(session) {
    const plan = planBulkAssignment(session.snapshot);
    await applyBulkAssignment(session, plan);
    return plan;
}

function readMangaBooks(session) {
    return session.userData.bookshelves[0].books;
}

describe('addBooksWithAutoAssign: 本を足すときの振り分け', () => {
    test('足した本を、決まりに従って本棚に入れ、入れた冊数を返す', () => {
        const snapshot = createSnapshot([], createMangaRuleOnly());

        const added = addBooksWithAutoAssign(snapshot, [VOLUME_1, UNMATCHED], IMPORTED_AT);

        assert.deepEqual(added.snapshot.library.books, [VOLUME_1, UNMATCHED]);
        assert.deepEqual(added.snapshot.userData.bookshelves[0].books, ['M1']);
        assert.equal(added.assignedCount, 1);
        assert.deepEqual(getAutoAssign(added.snapshot.userData).assignments, {
            M1: { bookshelfId: 'manga', reason: 'rule', ruleId: 'rule_manga' }
        });
    });

    test('足した後の蔵書でシリーズを判定し、決まりに当たらない巻を、同じシリーズの巻の本棚に入れる', () => {
        const snapshot = createSnapshot([VOLUME_1, VOLUME_2], createMangaRuleOnly());

        const added = addBooksWithAutoAssign(snapshot, [VOLUME_3], IMPORTED_AT);

        assert.deepEqual(getAutoAssign(added.snapshot.userData).assignments, { M3: { bookshelfId: 'manga', reason: 'series' } });
    });

    test('前からある本は、決まりに当たっていても本棚に入れず、行き先でなくなっていても外さない', () => {
        const staleRecord = { X1: { bookshelfId: 'manga', reason: 'rule', ruleId: 'rule_gone' } };
        const snapshot = createSnapshot(
            [VOLUME_1, UNMATCHED], { ...createMangaRuleOnly(), assignments: staleRecord }, ['X1']
        );

        const added = addBooksWithAutoAssign(snapshot, [VOLUME_2], IMPORTED_AT);

        assert.deepEqual(added.snapshot.userData.bookshelves[0].books, ['X1', 'M2']);
    });

    test('決まりが 1 つもなければ、ユーザーデータを変えない', () => {
        const withoutField = createSnapshot([], null);
        const withEmptyRules = createSnapshot([], { rules: [], assignments: {}, exclusions: {} });

        [withoutField, withEmptyRules].forEach(snapshot => {
            const added = addBooksWithAutoAssign(snapshot, [VOLUME_1], IMPORTED_AT);

            assert.equal(added.snapshot.userData, snapshot.userData);
            assert.equal(added.assignedCount, 0);
            assert.equal(added.snapshot.library.books.length, 1);
        });
    });

    test('足した本がどの決まりにも当たらなければ、ユーザーデータを変えない', () => {
        const snapshot = createSnapshot([], createMangaRuleOnly());

        const added = addBooksWithAutoAssign(snapshot, [UNMATCHED], IMPORTED_AT);

        assert.equal(added.snapshot.userData, snapshot.userData);
        assert.equal(added.assignedCount, 0);
    });

    test('足す本がなければ、渡された状態をそのまま返す', () => {
        const snapshot = createSnapshot([VOLUME_1], createMangaRuleOnly());

        assert.equal(addBooksWithAutoAssign(snapshot, [], IMPORTED_AT).snapshot, snapshot);
    });
});

describe('本を蔵書に足す経路は、どれも振り分ける', () => {
    test('LibrarySession.addBooks（手での追加）は、足した本を本棚に入れ、蔵書と合わせて 1 回で保存する', async () => {
        const { session, repository } = createSession(createSnapshot([], createMangaRuleOnly()));

        const assignedCount = await session.addBooks([VOLUME_1], null);

        assert.equal(assignedCount, 1);
        assert.deepEqual(readMangaBooks(session), ['M1']);
        assert.equal(repository.saved.length, 1);
    });

    test('importKindleBooks（Kindleインポート）は、取り込みの結果に、本棚に入れた冊数を持つ', async () => {
        const { session } = createSession(createSnapshot([], createMangaRuleOnly()));

        const result = await importKindleBooks(session, [VOLUME_1, UNMATCHED], IMPORTED_AT);

        assert.deepEqual(result, { total: 2, added: 2, skipped: 0, assigned: 1 });
        assert.deepEqual(readMangaBooks(session), ['M1']);
    });

    test('autoImportKindleBooks（自動の取り込み）は、足した本と、本棚に入れた冊数を返す', async () => {
        const { session } = createSession(createSnapshot([], createMangaRuleOnly()));
        const knownBooksStore = { loadOrNull: async () => [], save: async () => undefined };
        const listed = [{ ...VOLUME_1, acquiredTime: 1 }, { ...UNMATCHED, acquiredTime: 2 }];

        const { addedBooks, assignedCount } = await autoImportKindleBooks({ session, knownBooksStore }, listed, IMPORTED_AT);

        assert.deepEqual(addedBooks.map(book => book.bookId), ['M1', 'X1']);
        assert.equal(assignedCount, 1);
        assert.deepEqual(readMangaBooks(session), ['M1']);
    });

    test('保存に失敗したら、蔵書も本棚も変えない', async () => {
        const { session, repository } = createSession(createSnapshot([], createMangaRuleOnly()));
        repository.failNextSave = true;

        await assert.rejects(session.addBooks([VOLUME_1], null), /保存できません/);

        assert.deepEqual(session.books, []);
        assert.deepEqual(readMangaBooks(session), []);
    });
});

describe('まとめての振り分け', () => {
    test('planBulkAssignment は、状態を変えずに、入れる本と、どの決まりにも当たらない本を返す', () => {
        const snapshot = createSnapshot([VOLUME_1, VOLUME_2, VOLUME_3, UNMATCHED], createMangaRuleOnly());

        const plan = planBulkAssignment(snapshot);

        assert.deepEqual(plan.additions.map(({ bookId, reason }) => [bookId, reason]), [
            ['M1', 'rule'], ['M2', 'rule'], ['M3', 'series']
        ]);
        assert.deepEqual(plan.unmatchedBookIds, ['X1']);
        assert.deepEqual(snapshot.userData.bookshelves[0].books, []);
    });

    test('applyBulkAssignment は、いまある本を本棚に入れて保存し、当てはめた計画を返す', async () => {
        const { session, repository } = createSession(createSnapshot([VOLUME_1, UNMATCHED], createMangaRuleOnly()));

        const plan = await applyPlanned(session);

        assert.deepEqual(readMangaBooks(session), ['M1']);
        assert.deepEqual(plan.additions.map(addition => addition.bookId), ['M1']);
        assert.equal(repository.saved.length, 1);
    });

    test('applyBulkAssignment は、確かめた後に、順番を待っている変更で計画が変わっていたら、断って、何も変えない', async () => {
        const { session, repository } = createSession(createSnapshot([VOLUME_1], createMangaRuleOnly()));
        const previewedPlan = planBulkAssignment(session.snapshot);
        const queued = session.removeBookshelfRule(MANGA_RULE.id);

        await assert.rejects(applyBulkAssignment(session, previewedPlan), StaleAssignmentPreviewError);

        await queued;
        assert.deepEqual(readMangaBooks(session), []);
        assert.equal(repository.saved.length, 1);
    });

    test('シリーズに合わせて入った巻を手で外すと、次の振り分けで戻らない', async () => {
        const { session } = createSession(createSnapshot([VOLUME_1, VOLUME_2, VOLUME_3], createMangaRuleOnly()));
        await applyPlanned(session);

        await session.removeBooksFromBookshelf('manga', ['M3']);
        const plan = await applyPlanned(session);

        assert.deepEqual(readMangaBooks(session), ['M1', 'M2']);
        assert.deepEqual(plan.excludedBookIds, ['M3']);
    });

    test('手動のシリーズ設定でシリーズから外した巻は、シリーズに合わせて入れない', () => {
        const snapshot = createSnapshot([VOLUME_1, VOLUME_2, VOLUME_3], createMangaRuleOnly());
        const excludedFromSeries = {
            ...snapshot, userData: { ...snapshot.userData, seriesOverrides: { M3: { excluded: true } } }
        };

        const plan = planBulkAssignment(excludedFromSeries);

        assert.deepEqual(plan.additions.map(addition => addition.bookId), ['M1', 'M2']);
        assert.deepEqual(plan.unmatchedBookIds, ['M3']);
    });

    test('自動で入れた覚えだけが残っている本を手で入れると、手で入れた本になり、振り分けで外れない', async () => {
        const staleRecords = { rules: [], assignments: { M1: { bookshelfId: 'manga', reason: 'series' } }, exclusions: {} };
        const { session } = createSession(createSnapshot([VOLUME_1], staleRecords));

        await session.addBooksToBookshelf('manga', ['M1']);
        const plan = await applyPlanned(session);

        assert.deepEqual(getAutoAssign(session.userData).assignments, {});
        assert.deepEqual(plan.removals, []);
        assert.deepEqual(readMangaBooks(session), ['M1']);
    });

    test('自動で入っている本を、もう一度手で入れても、自動で入れた覚えは残る', async () => {
        const { session } = createSession(createSnapshot([VOLUME_1], createMangaRuleOnly()));
        await applyPlanned(session);

        await session.addBooksToBookshelf('manga', ['M1']);

        assert.deepEqual(Object.keys(getAutoAssign(session.userData).assignments), ['M1']);
    });
});

describe('手での出し入れと、振り分け', () => {
    test('自動で入れた本を手で外すと、まとめて振り分けても、その本棚に戻らない', async () => {
        const { session } = createSession(createSnapshot([VOLUME_1, VOLUME_2], createMangaRuleOnly()));
        await applyPlanned(session);

        await session.removeBooksFromBookshelf('manga', ['M1']);
        const plan = await applyPlanned(session);

        assert.deepEqual(readMangaBooks(session), ['M2']);
        assert.deepEqual(plan.excludedBookIds, ['M1']);
        assert.deepEqual(getAutoAssign(session.userData).exclusions, { manga: ['M1'] });
        assert.equal(Object.hasOwn(getAutoAssign(session.userData).assignments, 'M1'), false);
    });

    test('本棚に入っていない本を外そうとしても、手で外した本としては覚えない', async () => {
        const { session } = createSession(createSnapshot([VOLUME_1, VOLUME_2], createMangaRuleOnly(), ['M1']));

        await session.removeBooksFromBookshelf('manga', ['M1', 'M2']);
        const plan = await applyPlanned(session);

        assert.deepEqual(getAutoAssign(session.userData).exclusions, { manga: ['M1'] });
        assert.deepEqual(plan.additions.map(addition => addition.bookId), ['M2']);
    });

    test('手で外した本を、手で入れ直すと、外した覚えが消え、手で入れた本として残る', async () => {
        const { session } = createSession(createSnapshot([VOLUME_1], createMangaRuleOnly()));
        await applyPlanned(session);
        await session.removeBooksFromBookshelf('manga', ['M1']);

        await session.addBooksToBookshelf('manga', ['M1']);
        await session.removeBookshelfRule(MANGA_RULE.id);
        const plan = await applyPlanned(session);

        assert.deepEqual(getAutoAssign(session.userData).exclusions, {});
        assert.deepEqual(plan.removals, []);
        assert.deepEqual(readMangaBooks(session), ['M1']);
    });

    test('手で入れた本は、決まりに当たらなくても、まとめての振り分けで外れない', async () => {
        const { session } = createSession(createSnapshot([UNMATCHED], createMangaRuleOnly()));

        await session.addBooksToBookshelf('manga', ['X1']);
        await applyPlanned(session);

        assert.deepEqual(readMangaBooks(session), ['X1']);
    });

    test('決まりを消しただけでは本棚を変えず、まとめての振り分けで、自動で入れた本を外す', async () => {
        const { session } = createSession(createSnapshot([VOLUME_1], createMangaRuleOnly()));
        await applyPlanned(session);

        await session.removeBookshelfRule(MANGA_RULE.id);
        assert.deepEqual(readMangaBooks(session), ['M1']);
        const plan = await applyPlanned(session);

        assert.deepEqual(plan.removals, [{ bookId: 'M1', bookshelfId: 'manga' }]);
        assert.deepEqual(readMangaBooks(session), []);
    });
});

describe('LibrarySession: 決まりの操作', () => {
    const TITLE_RULE = Object.freeze({ id: 'rule_title', bookshelfId: 'manga', clue: 'title', keyword: '漫画' });

    /** 決まりを 2 つ（漫画のレーベル、タイトル）持つセッションを作る */
    function createSessionWithTwoRules() {
        return createSession(createSnapshot([], { rules: [MANGA_RULE, TITLE_RULE], assignments: {}, exclusions: {} }));
    }

    test('addBookshelfRule は、決まりを足して保存する', async () => {
        const { session, repository } = createSession(createSnapshot([], null));

        await session.addBookshelfRule(MANGA_RULE);

        assert.deepEqual(getAutoAssign(session.userData).rules, [MANGA_RULE]);
        assert.equal(repository.saved.length, 1);
    });

    test('replaceBookshelfRule は、決まりを入れ替えて保存する', async () => {
        const { session, repository } = createSessionWithTwoRules();
        const edited = { ...TITLE_RULE, keyword: 'まんが' };

        await session.replaceBookshelfRule(edited);

        assert.deepEqual(getAutoAssign(session.userData).rules, [MANGA_RULE, edited]);
        assert.equal(repository.saved.length, 1);
    });

    test('moveBookshelfRule は、決まりを試す順の中で動かして保存する', async () => {
        const { session, repository } = createSessionWithTwoRules();

        await session.moveBookshelfRule(TITLE_RULE.id, -1);

        assert.deepEqual(getAutoAssign(session.userData).rules, [TITLE_RULE, MANGA_RULE]);
        assert.equal(repository.saved.length, 1);
    });

    test('removeBookshelfRule は、決まりを消して保存する', async () => {
        const { session, repository } = createSessionWithTwoRules();

        await session.removeBookshelfRule(MANGA_RULE.id);

        assert.deepEqual(getAutoAssign(session.userData).rules, [TITLE_RULE]);
        assert.equal(repository.saved.length, 1);
    });

    test('ない本棚を行き先にする決まりは、断って、保存しない', async () => {
        const { session, repository } = createSession(createSnapshot([], null));

        await assert.rejects(session.addBookshelfRule({ ...MANGA_RULE, bookshelfId: 'missing' }), BookshelfNotFoundError);

        assert.deepEqual(repository.saved, []);
    });

    test('ない決まりを消す操作は、断って、保存しない', async () => {
        const { session, repository } = createSession(createSnapshot([], null));

        await assert.rejects(session.removeBookshelfRule('missing'), BookshelfRuleNotFoundError);

        assert.deepEqual(repository.saved, []);
    });

    test('本棚を消すと、その本棚を行き先にする決まりも消える', async () => {
        const { session } = createSession(createSnapshot([], createMangaRuleOnly()));

        await session.removeBookshelf('manga');

        assert.deepEqual(getAutoAssign(session.userData).rules, []);
    });
});

describe('エクスポート', () => {
    test('蔵書ファイルに、決まりと覚えを書き出す。持たないユーザーデータからは、空の決まりと覚えを書き出す', () => {
        const bookshelfAutoAssign = createMangaRuleOnly();
        const exportedAt = new Date('2026-12-29T00:00:00.000Z');
        const withRules = createSession(createSnapshot([], bookshelfAutoAssign)).session;
        const withoutField = createSession(createSnapshot([], null)).session;

        assert.deepEqual(createLibraryFileData(withRules, exportedAt).bookshelfAutoAssign, bookshelfAutoAssign);
        assert.deepEqual(
            createLibraryFileData(withoutField, exportedAt).bookshelfAutoAssign, { rules: [], assignments: {}, exclusions: {} }
        );
    });
});
