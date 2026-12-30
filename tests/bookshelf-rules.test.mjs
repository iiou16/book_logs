import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
    RULE_CLUES, createBookshelfRule, findLabelOrNull, findMatchingRuleOrNull, needsKeyword
} from '../js/domain/bookshelf-rules.js';
import { InvalidBookshelfRuleError } from '../js/domain/errors.js';

describe('findLabelOrNull: タイトルの終わりのレーベル', () => {
    test('終わりの括弧の中身を、レーベルとして返す。半角の括弧も、全角の括弧も受ける', () => {
        assert.equal(findLabelOrNull('ある漫画 3 (ジャンプコミックスDIGITAL)'), 'ジャンプコミックスDIGITAL');
        assert.equal(findLabelOrNull('ある小説（電撃文庫）'), '電撃文庫');
    });

    test('巻数の括弧の後ろにレーベルの括弧が続いていれば、レーベルを返す', () => {
        assert.equal(findLabelOrNull('メダリスト（１５） (アフタヌーンコミックス)'), 'アフタヌーンコミックス');
    });

    test('数字だけの括弧は巻数なので飛ばし、その前の括弧をレーベルとして返す', () => {
        assert.equal(findLabelOrNull('ある小説 (電撃文庫) (16)'), '電撃文庫');
        assert.equal(findLabelOrNull('ある小説（電撃文庫）（１６）'), '電撃文庫');
    });

    test('終わりに括弧がないとき、数字だけの括弧しかないとき、括弧が空のときは、null を返す', () => {
        assert.equal(findLabelOrNull('入門 Python'), null);
        assert.equal(findLabelOrNull('ある本 (16)'), null);
        assert.equal(findLabelOrNull('ある本 ()'), null);
    });

    test('タイトルの途中の括弧は、レーベルとしない', () => {
        assert.equal(findLabelOrNull('ある本 (電撃文庫) 特装版'), null);
    });

    test('タイトルが文字列でない本は、レーベルなしとする', () => {
        assert.equal(findLabelOrNull(undefined), null);
        assert.equal(findLabelOrNull(null), null);
    });
});

describe('createBookshelfRule: 決まりを作る', () => {
    test('言葉の前後の空白を取り除いて、決まりを作る', () => {
        assert.deepEqual(
            createBookshelfRule({ id: 'rule_1', bookshelfId: 'shelf_1', clue: RULE_CLUES.LABEL, keyword: ' コミック ' }),
            { id: 'rule_1', bookshelfId: 'shelf_1', clue: 'label', keyword: 'コミック' }
        );
    });

    test('「レーベルがない」の決まりは、言葉を持たない。渡された言葉は捨てる', () => {
        assert.deepEqual(
            createBookshelfRule({ id: 'rule_1', bookshelfId: 'shelf_1', clue: RULE_CLUES.NO_LABEL, keyword: '余計な言葉' }),
            { id: 'rule_1', bookshelfId: 'shelf_1', clue: 'no-label' }
        );
    });

    test('言葉が空か、空白だけか、文字列でない決まりは作らない', () => {
        ['', '   ', undefined, 3].forEach(keyword => {
            assert.throws(
                () => createBookshelfRule({ id: 'rule_1', bookshelfId: 'shelf_1', clue: RULE_CLUES.TITLE, keyword }),
                InvalidBookshelfRuleError
            );
        });
    });

    const validFields = Object.freeze({ id: 'rule_1', bookshelfId: 'shelf_1', clue: RULE_CLUES.TITLE, keyword: '入門' });

    test('ID が空の決まりは作らない', () => {
        assert.throws(() => createBookshelfRule({ ...validFields, id: '' }), InvalidBookshelfRuleError);
    });

    test('本棚の ID が空の決まりは作らない', () => {
        assert.throws(() => createBookshelfRule({ ...validFields, bookshelfId: '' }), InvalidBookshelfRuleError);
    });

    test('決められていない手がかりの決まりは作らない', () => {
        assert.throws(() => createBookshelfRule({ ...validFields, clue: 'genre' }), InvalidBookshelfRuleError);
    });

    test('オブジェクトでない値からは、決まりを作らない', () => {
        assert.throws(() => createBookshelfRule(null), InvalidBookshelfRuleError);
    });
});

describe('findMatchingRuleOrNull: 本に当たる決まりを探す', () => {
    const labelRule = { id: 'label', bookshelfId: 'manga', clue: RULE_CLUES.LABEL, keyword: 'コミック' };
    const titleRule = { id: 'title', bookshelfId: 'tech', clue: RULE_CLUES.TITLE, keyword: '入門' };
    const authorsRule = { id: 'authors', bookshelfId: 'favorite', clue: RULE_CLUES.AUTHORS, keyword: '著者A' };
    const noLabelRule = { id: 'no-label', bookshelfId: 'tech', clue: RULE_CLUES.NO_LABEL };

    test('レーベルの決まりは、レーベルに言葉を含む本に当たる。タイトルの途中に言葉があっても、当たらない', () => {
        assert.equal(findMatchingRuleOrNull({ title: 'ある漫画 (少年コミックス)' }, [labelRule]), labelRule);
        assert.equal(findMatchingRuleOrNull({ title: 'コミックの歴史 (ある新書)' }, [labelRule]), null);
    });

    test('タイトルの決まりは、タイトルのどこかに言葉を含む本に当たる', () => {
        assert.equal(findMatchingRuleOrNull({ title: 'Python 入門 第 2 版' }, [titleRule]), titleRule);
        assert.equal(findMatchingRuleOrNull({ title: 'Python 実践' }, [titleRule]), null);
    });

    test('著者の決まりは、著者に言葉を含む本に当たる', () => {
        assert.equal(findMatchingRuleOrNull({ title: '本', authors: '著者A, 著者B' }, [authorsRule]), authorsRule);
        assert.equal(findMatchingRuleOrNull({ title: '本', authors: '著者C' }, [authorsRule]), null);
    });

    test('「レーベルがない」の決まりは、終わりにレーベルのない本に当たる', () => {
        assert.equal(findMatchingRuleOrNull({ title: '入門 Python' }, [noLabelRule]), noLabelRule);
        assert.equal(findMatchingRuleOrNull({ title: 'ある本 (16)' }, [noLabelRule]), noLabelRule);
        assert.equal(findMatchingRuleOrNull({ title: 'ある小説 (電撃文庫)' }, [noLabelRule]), null);
    });

    test('言葉は、全角と半角、英字の大文字と小文字を区別せずに比べる', () => {
        const boxRule = { id: 'box', bookshelfId: 'novel', clue: RULE_CLUES.LABEL, keyword: 'box' };

        assert.equal(findMatchingRuleOrNull({ title: 'ある小説 (講談社ＢＯＸ)' }, [boxRule]), boxRule);
    });

    test('決まりの言葉が全角の大文字でも、半角の小文字のレーベルに当たる', () => {
        const wideRule = { id: 'wide', bookshelfId: 'novel', clue: RULE_CLUES.LABEL, keyword: 'ＢＯＸ' };

        assert.equal(findMatchingRuleOrNull({ title: 'ある小説 (講談社box)' }, [wideRule]), wideRule);
    });

    test('複数の決まりに当たる本には、並びの上にある決まりを返す', () => {
        const essayRule = { id: 'essay', bookshelfId: 'essay', clue: RULE_CLUES.LABEL, keyword: 'コミックエッセイ' };
        const book = { title: 'ある本 (コミックエッセイ)' };

        assert.equal(findMatchingRuleOrNull(book, [essayRule, labelRule]), essayRule);
        assert.equal(findMatchingRuleOrNull(book, [labelRule, essayRule]), labelRule);
    });

    test('どの決まりにも当たらない本と、決まりが 1 つもないときは、null を返す', () => {
        assert.equal(findMatchingRuleOrNull({ title: 'ある小説 (電撃文庫)', authors: '著者C' }, [labelRule, titleRule]), null);
        assert.equal(findMatchingRuleOrNull({ title: 'ある漫画 (少年コミックス)' }, []), null);
    });

    test('タイトルや著者を持たない本は、言葉の決まりに当たらない', () => {
        assert.equal(findMatchingRuleOrNull({ bookId: 'A' }, [labelRule, titleRule, authorsRule]), null);
    });

    test('タイトルを持たない本は、レーベルもないので、「レーベルがない」の決まりに当たる', () => {
        assert.equal(findMatchingRuleOrNull({ bookId: 'A' }, [noLabelRule]), noLabelRule);
    });
});

describe('手がかり「Amazon が漫画とした本」（R-決まり-7）', () => {
    const amazonMangaRule = { id: 'amazon', bookshelfId: 'manga', clue: RULE_CLUES.AMAZON_MANGA };

    test('言葉を持つ手がかりは、レーベル・タイトル・著者だけ', () => {
        assert.deepEqual(
            Object.values(RULE_CLUES).filter(needsKeyword), [RULE_CLUES.LABEL, RULE_CLUES.TITLE, RULE_CLUES.AUTHORS]
        );
    });

    test('決まりは、言葉を持たない。渡された言葉は捨てる', () => {
        assert.deepEqual(createBookshelfRule({ ...amazonMangaRule, keyword: 'コミック' }), amazonMangaRule);
    });

    test('Amazon が漫画とした本に当たる。レーベルがなくても当たる', () => {
        assert.equal(findMatchingRuleOrNull({ title: 'レーベルのない漫画 1', mangaOrComic: true }, [amazonMangaRule]), amazonMangaRule);
    });

    test('Amazon が漫画としなかった本と、値を受け取れていない本には、当たらない', () => {
        assert.equal(findMatchingRuleOrNull({ title: 'ある小説 (ある文庫)', mangaOrComic: false }, [amazonMangaRule]), null);
        assert.equal(findMatchingRuleOrNull({ title: 'ある漫画 (少年コミックス)' }, [amazonMangaRule]), null);
    });

    test('ほかの決まりと同じく、並びの上にある決まりが先に当たる', () => {
        const essayRule = { id: 'essay', bookshelfId: 'essay', clue: RULE_CLUES.LABEL, keyword: 'コミックエッセイ' };
        const book = { title: 'ある日常 (コミックエッセイ)', mangaOrComic: true };

        assert.equal(findMatchingRuleOrNull(book, [essayRule, amazonMangaRule]), essayRule);
        assert.equal(findMatchingRuleOrNull(book, [amazonMangaRule, essayRule]), amazonMangaRule);
    });
});
