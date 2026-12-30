import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { applyAssignmentPlan, planBookshelfAssignment } from '../js/domain/bookshelf-assignment-plan.js';
import { getAutoAssign } from '../js/domain/bookshelf-auto-assign.js';
import { BookshelfNotFoundError } from '../js/domain/errors.js';

const MANGA_RULE = Object.freeze({ id: 'rule_manga', bookshelfId: 'manga', clue: 'label', keyword: 'コミック' });
const NOVEL_RULE = Object.freeze({ id: 'rule_novel', bookshelfId: 'novel', clue: 'label', keyword: '文庫' });

const MANGA_1 = Object.freeze({ bookId: 'M1', title: '冒険 1 (少年コミックス)', authors: '著者A' });
const MANGA_2 = Object.freeze({ bookId: 'M2', title: '冒険 2 (少年コミックス)', authors: '著者A' });
/** レーベルが付いていない巻。タイトルだけでは、どの決まりにも当たらない */
const MANGA_3 = Object.freeze({ bookId: 'M3', title: '冒険 3', authors: '著者A' });
const NOVEL = Object.freeze({ bookId: 'N1', title: 'ある小説 (ある文庫)', authors: '著者B' });
const OTHER = Object.freeze({ bookId: 'X1', title: '入門 Python', authors: '著者C' });
const BOOKS = Object.freeze([MANGA_1, MANGA_2, MANGA_3, NOVEL, OTHER]);

/** 「冒険」の 3 冊をまとめたシリーズ */
const ADVENTURE_SERIES = Object.freeze({
    seriesId: 'adventure',
    volumes: [MANGA_1, MANGA_2, MANGA_3].map((book, index) => ({ book, volumeNumber: index + 1 }))
});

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

/**
 * 「漫画」「小説」の本棚と、その決まりを持つ、凍結したユーザーデータを作る。
 * @param {Object} overrides - shelved（本棚の ID から、入っている本の ID の並びへの対応）、rules、assignments、exclusions のうち、差し替えるもの
 */
function createUserData(overrides = {}) {
    const shelved = overrides.shelved ?? {};
    return deepFreeze({
        bookshelves: [
            { id: 'manga', name: '漫画', books: shelved.manga ?? [] },
            { id: 'novel', name: '小説', books: shelved.novel ?? [] }
        ],
        bookshelfAutoAssign: {
            rules: overrides.rules ?? [MANGA_RULE, NOVEL_RULE],
            assignments: overrides.assignments ?? {},
            exclusions: overrides.exclusions ?? {}
        }
    });
}

/** すべての本を対象にした、まとめての振り分けの計画を作る */
function planAll(userData, seriesGroups = []) {
    return planBookshelfAssignment({ books: BOOKS, seriesGroups, userData, targetBookIds: null, removesStale: true });
}

describe('planBookshelfAssignment: 入れる本を決める', () => {
    test('決まりに当たった本を、その決まりの本棚に入れる', () => {
        const plan = planAll(createUserData());

        assert.deepEqual(plan.additions, [
            { bookId: 'M1', bookshelfId: 'manga', reason: 'rule', ruleId: 'rule_manga' },
            { bookId: 'M2', bookshelfId: 'manga', reason: 'rule', ruleId: 'rule_manga' },
            { bookId: 'N1', bookshelfId: 'novel', reason: 'rule', ruleId: 'rule_novel' }
        ]);
        assert.deepEqual(plan.removals, []);
        assert.deepEqual(plan.excludedBookIds, []);
    });

    test('どの決まりにも当たらない本は、どこにも入れず、当たらない本として数える', () => {
        const plan = planAll(createUserData());

        assert.deepEqual(plan.unmatchedBookIds, ['M3', 'X1']);
        assert.ok(!plan.additions.some(addition => ['M3', 'X1'].includes(addition.bookId)));
    });

    test('行き先の本棚にもう入っている本は、入れる本にしない', () => {
        const plan = planAll(createUserData({ shelved: { manga: ['M1'] } }));

        assert.deepEqual(plan.additions.map(addition => addition.bookId), ['M2', 'N1']);
    });

    test('別の本棚に手で入れてある本も、決まりの本棚に入れる', () => {
        const plan = planAll(createUserData({ shelved: { novel: ['M1'] } }));

        assert.deepEqual(plan.additions[0], { bookId: 'M1', bookshelfId: 'manga', reason: 'rule', ruleId: 'rule_manga' });
        assert.deepEqual(plan.removals, []);
    });

    test('決まりが 1 つもなければ、どの本も入れない', () => {
        const plan = planAll(createUserData({ rules: [] }));

        assert.deepEqual(plan.additions, []);
        assert.deepEqual(plan.unmatchedBookIds, ['M1', 'M2', 'M3', 'N1', 'X1']);
    });

    test('対象の本を渡すと、その本だけを振り分ける', () => {
        const plan = planBookshelfAssignment({
            books: BOOKS, seriesGroups: [], userData: createUserData(), targetBookIds: ['M2', 'X1'], removesStale: false
        });

        assert.deepEqual(plan.additions.map(addition => addition.bookId), ['M2']);
        assert.deepEqual(plan.unmatchedBookIds, ['X1']);
    });
});

describe('planBookshelfAssignment: 同じシリーズの本をそろえる', () => {
    test('決まりに当たった巻の行き先がそろっていれば、当たらなかった巻も、その本棚に入れる', () => {
        const plan = planAll(createUserData(), [ADVENTURE_SERIES]);

        assert.deepEqual(plan.additions.find(addition => addition.bookId === 'M3'), {
            bookId: 'M3', bookshelfId: 'manga', reason: 'series'
        });
        assert.deepEqual(plan.unmatchedBookIds, ['X1']);
    });

    test('決まりに当たった巻の行き先が割れているシリーズでは、当たらなかった巻を入れない', () => {
        const splitRules = [
            { id: 'rule_first', bookshelfId: 'novel', clue: 'title', keyword: '冒険 1' },
            MANGA_RULE
        ];

        const plan = planAll(createUserData({ rules: splitRules }), [ADVENTURE_SERIES]);

        assert.deepEqual(plan.additions.map(({ bookId, bookshelfId }) => [bookId, bookshelfId]), [['M1', 'novel'], ['M2', 'manga']]);
        assert.ok(plan.unmatchedBookIds.includes('M3'));
    });

    test('「レーベルがない」の決まりより先に、同じシリーズの巻に合わせる', () => {
        const noLabelRule = { id: 'rule_no_label', bookshelfId: 'novel', clue: 'no-label' };
        const userData = createUserData({ rules: [noLabelRule, MANGA_RULE] });

        const plan = planAll(userData, [ADVENTURE_SERIES]);

        const destinationOf = bookId => plan.additions.find(addition => addition.bookId === bookId);
        assert.deepEqual(destinationOf('M3'), { bookId: 'M3', bookshelfId: 'manga', reason: 'series' });
        assert.deepEqual(destinationOf('X1'), { bookId: 'X1', bookshelfId: 'novel', reason: 'rule', ruleId: 'rule_no_label' });
    });

    test('利用者が本棚から手で外した巻は、ほかの巻をその本棚に入れる根拠にしない', () => {
        const series = { seriesId: 'adventure', volumes: [MANGA_1, MANGA_3].map((book, index) => ({ book, volumeNumber: index + 1 })) };
        const userData = createUserData({ exclusions: { manga: ['M1'] } });

        const plan = planAll(userData, [series]);

        assert.ok(!plan.additions.some(addition => addition.bookId === 'M3'));
        assert.ok(plan.unmatchedBookIds.includes('M3'));
    });

    test('手で外した巻があっても、外していない巻の行き先がそろっていれば、当たらなかった巻を合わせる', () => {
        const userData = createUserData({ exclusions: { manga: ['M1'] } });

        const plan = planAll(userData, [ADVENTURE_SERIES]);

        assert.deepEqual(plan.additions.filter(addition => addition.bookId === 'M3'), [
            { bookId: 'M3', bookshelfId: 'manga', reason: 'series' }
        ]);
        assert.deepEqual(plan.excludedBookIds, ['M1']);
    });

    test('どの巻も決まりに当たらないシリーズは、どこにも入れない', () => {
        const plan = planAll(createUserData({ rules: [NOVEL_RULE] }), [ADVENTURE_SERIES]);

        assert.deepEqual(plan.additions.map(addition => addition.bookId), ['N1']);
    });

    test('対象でない巻の行き先に、対象の巻を合わせる', () => {
        const plan = planBookshelfAssignment({
            books: BOOKS, seriesGroups: [ADVENTURE_SERIES], userData: createUserData(), targetBookIds: ['M3'], removesStale: false
        });

        assert.deepEqual(plan.additions, [{ bookId: 'M3', bookshelfId: 'manga', reason: 'series' }]);
    });
});

describe('planBookshelfAssignment: 手で直した結果を尊重する', () => {
    test('利用者が本棚から手で外した本は、その本棚に戻さず、数えられる', () => {
        const plan = planAll(createUserData({ exclusions: { manga: ['M1'] } }));

        assert.deepEqual(plan.additions.map(addition => addition.bookId), ['M2', 'N1']);
        assert.deepEqual(plan.excludedBookIds, ['M1']);
        assert.ok(!plan.unmatchedBookIds.includes('M1'));
    });

    test('別の本棚から手で外した本は、決まりの本棚に入れる', () => {
        const plan = planAll(createUserData({ exclusions: { novel: ['M1'] } }));

        assert.ok(plan.additions.some(addition => addition.bookId === 'M1' && addition.bookshelfId === 'manga'));
    });

    test('手で入れた本（自動で入れた覚えのない本）は、どの決まりにも当たらなくても、外さない', () => {
        const plan = planAll(createUserData({ shelved: { manga: ['X1', 'N1'] } }));

        assert.deepEqual(plan.removals, []);
    });
});

describe('planBookshelfAssignment: 決まりを変えた後の入れ直し', () => {
    const recordedInManga = { bookshelfId: 'manga', reason: 'rule', ruleId: 'rule_manga' };

    test('自動で入れた本の行き先が変わっていたら、前の本棚から外して、新しい本棚に入れる', () => {
        const movedRules = [{ ...MANGA_RULE, bookshelfId: 'novel' }];
        const userData = createUserData({ rules: movedRules, shelved: { manga: ['M1'] }, assignments: { M1: recordedInManga } });

        const plan = planAll(userData);

        assert.deepEqual(plan.removals, [{ bookId: 'M1', bookshelfId: 'manga' }]);
        assert.deepEqual(plan.additions[0], { bookId: 'M1', bookshelfId: 'novel', reason: 'rule', ruleId: 'rule_manga' });
    });

    test('自動で入れた本が、どの決まりにも当たらなくなっていたら、本棚から外す', () => {
        const userData = createUserData({ rules: [NOVEL_RULE], shelved: { manga: ['M1'] }, assignments: { M1: recordedInManga } });

        const plan = planAll(userData);

        assert.deepEqual(plan.removals, [{ bookId: 'M1', bookshelfId: 'manga' }]);
        assert.ok(plan.unmatchedBookIds.includes('M1'));
    });

    test('自動で入れた本の行き先が同じなら、外しも入れもしない', () => {
        const userData = createUserData({ shelved: { manga: ['M1'] }, assignments: { M1: recordedInManga } });

        const plan = planAll(userData);

        assert.deepEqual(plan.removals, []);
        assert.ok(!plan.additions.some(addition => addition.bookId === 'M1'));
    });

    test('本を足したときの振り分け（removesStale が false）では、行き先が変わっていても、外さない', () => {
        const userData = createUserData({ rules: [NOVEL_RULE], shelved: { manga: ['M1'] }, assignments: { M1: recordedInManga } });

        const plan = planBookshelfAssignment({
            books: BOOKS, seriesGroups: [], userData, targetBookIds: null, removesStale: false
        });

        assert.deepEqual(plan.removals, []);
    });
});

describe('applyAssignmentPlan: 計画を当てはめる', () => {
    test('入れる本を本棚の最後に足し、入れた理由を覚える', () => {
        const userData = createUserData({ shelved: { manga: ['OLD'] } });

        const applied = applyAssignmentPlan(userData, planAll(userData, [ADVENTURE_SERIES]));

        assert.deepEqual(applied.bookshelves.map(bookshelf => bookshelf.books), [['OLD', 'M1', 'M2', 'M3'], ['N1']]);
        assert.deepEqual(getAutoAssign(applied).assignments, {
            M1: { bookshelfId: 'manga', reason: 'rule', ruleId: 'rule_manga' },
            M2: { bookshelfId: 'manga', reason: 'rule', ruleId: 'rule_manga' },
            M3: { bookshelfId: 'manga', reason: 'series' },
            N1: { bookshelfId: 'novel', reason: 'rule', ruleId: 'rule_novel' }
        });
    });

    test('外す本を本棚から外して覚えを消し、行き先が変わった本は、新しい本棚に入れて覚えを書き換える', () => {
        const userData = createUserData({
            rules: [{ ...NOVEL_RULE, keyword: 'コミック' }],
            shelved: { manga: ['M1', 'X1'] },
            assignments: {
                M1: { bookshelfId: 'manga', reason: 'rule', ruleId: 'rule_manga' },
                X1: { bookshelfId: 'manga', reason: 'rule', ruleId: 'rule_gone' }
            }
        });

        const applied = applyAssignmentPlan(userData, planAll(userData));

        assert.deepEqual(applied.bookshelves.map(bookshelf => bookshelf.books), [[], ['M1', 'M2']]);
        assert.deepEqual(getAutoAssign(applied).assignments, {
            M1: { bookshelfId: 'novel', reason: 'rule', ruleId: 'rule_novel' },
            M2: { bookshelfId: 'novel', reason: 'rule', ruleId: 'rule_novel' }
        });
    });

    test('当てはめた後にもう一度計画を作ると、入れる本も外す本もない', () => {
        const userData = createUserData();
        const applied = applyAssignmentPlan(userData, planAll(userData, [ADVENTURE_SERIES]));

        const plan = planAll(applied, [ADVENTURE_SERIES]);

        assert.deepEqual(plan.additions, []);
        assert.deepEqual(plan.removals, []);
    });

    test('入れる本も外す本もない計画では、ユーザーデータを変えない', () => {
        const userData = createUserData({ rules: [] });

        assert.equal(applyAssignmentPlan(userData, planAll(userData)), userData);
    });

    test('計画の本棚がユーザーデータになければ、断る', () => {
        const userData = createUserData();
        const plan = { additions: [{ bookId: 'M1', bookshelfId: 'missing', reason: 'series' }], removals: [] };

        assert.throws(() => applyAssignmentPlan(userData, plan), BookshelfNotFoundError);
    });
});

describe('planBookshelfAssignment: Amazon が漫画とした本の決まり（R-決まり-7）', () => {
    const AMAZON_MANGA_RULE = Object.freeze({ id: 'rule_amazon', bookshelfId: 'manga', clue: 'amazon-manga' });
    const NO_LABEL_RULE = Object.freeze({ id: 'rule_no_label', bookshelfId: 'novel', clue: 'no-label' });

    test('レーベルのない漫画を、「レーベルがない」の決まりより先に、漫画の本棚に入れる', () => {
        const books = [{ ...MANGA_3, mangaOrComic: true }, { ...OTHER, mangaOrComic: false }];
        const userData = createUserData({ rules: [NO_LABEL_RULE, AMAZON_MANGA_RULE] });

        const plan = planBookshelfAssignment({ books, seriesGroups: [], userData, targetBookIds: null, removesStale: true });

        assert.deepEqual(plan.additions, [
            { bookId: 'M3', bookshelfId: 'manga', reason: 'rule', ruleId: 'rule_amazon' },
            { bookId: 'X1', bookshelfId: 'novel', reason: 'rule', ruleId: 'rule_no_label' }
        ]);
    });

    test('値を受け取れていない巻は、同じシリーズの、Amazon が漫画とした巻に合わせる', () => {
        const books = [{ ...MANGA_1, mangaOrComic: true }, { ...MANGA_2, mangaOrComic: true }, MANGA_3];
        const userData = createUserData({ rules: [AMAZON_MANGA_RULE] });

        const plan = planBookshelfAssignment({
            books, seriesGroups: [ADVENTURE_SERIES], userData, targetBookIds: null, removesStale: true
        });

        assert.deepEqual(plan.additions.find(addition => addition.bookId === 'M3'), {
            bookId: 'M3', bookshelfId: 'manga', reason: 'series'
        });
    });
});
