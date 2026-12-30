// 本を本棚へ振り分ける決まりの形と、本が決まりに当たるかの判定
import { InvalidBookshelfRuleError } from './errors.js';
import { isPlainObject } from './plain-object.js';

/** 決まりが、本のどこを見るか */
const RULE_CLUES = Object.freeze({
    /** タイトルの終わりのレーベルに、言葉を含む */
    LABEL: 'label',
    /** タイトルに、言葉を含む */
    TITLE: 'title',
    /** 著者に、言葉を含む */
    AUTHORS: 'authors',
    /** タイトルの終わりに、レーベルがない */
    NO_LABEL: 'no-label',
    /** Amazon が、漫画としている */
    AMAZON_MANGA: 'amazon-manga'
});

/** 探す言葉を持つ手がかり。このほかの手がかりの決まりは、言葉を持たない */
const KEYWORD_CLUES = Object.freeze([RULE_CLUES.LABEL, RULE_CLUES.TITLE, RULE_CLUES.AUTHORS]);

/**
 * 「この手がかりに当たる本は、この本棚へ」という決まり 1 つ。
 * @typedef {Object} BookshelfRule
 * @property {string} id - 決まりを見分ける ID
 * @property {string} bookshelfId - 当たった本を入れる本棚
 * @property {string} clue - 本のどこを見るか。RULE_CLUES の値
 * @property {string} [keyword] - 探す言葉。前後に空白のない、空でない文字列。clue が KEYWORD_CLUES にない決まりは持たない
 */

/** タイトルの終わりにある、括弧のまとまり 1 つ。全角と半角の括弧を、どちらも受ける */
const TRAILING_PARENTHESES_PATTERN = /[（(]([^（()）]*)[)）]\s*$/;
/** 巻数として付いている、数字だけの括弧の中身 */
const DIGITS_ONLY_PATTERN = /^\d+$/;

/**
 * 言葉を比べるために、全角と半角、英字の大文字と小文字の違いをなくす。
 * @param {string} text
 * @returns {string}
 */
function normalizeForMatch(text) {
    return text.normalize('NFKC').toLowerCase();
}

/**
 * タイトルの終わりに括弧で付いている、レーベルを取り出す。
 *
 * 終わりに括弧がいくつか並んでいれば、後ろから順に見て、数字だけでない最初のものをレーベルとする。
 * 数字だけの括弧は巻数なので、飛ばす。
 *
 * @param {unknown} title - 本のタイトル。文字列でなければ、レーベルなしとする
 * @returns {string|null} レーベル。終わりに括弧がないとき、数字だけか空の括弧しかないときは null。
 *     括弧の中に括弧がある括弧は読まず、そこで探すのをやめる
 * @example
 * findLabelOrNull('メダリスト（１５） (アフタヌーンコミックス)') // 'アフタヌーンコミックス'
 * findLabelOrNull('ある本 (16)') // null
 */
function findLabelOrNull(title) {
    if (typeof title !== 'string') {
        return null;
    }
    let rest = title;
    let match = TRAILING_PARENTHESES_PATTERN.exec(rest);
    while (match !== null) {
        const content = match[1].trim();
        if (content !== '' && !DIGITS_ONLY_PATTERN.test(normalizeForMatch(content))) {
            return content;
        }
        rest = rest.slice(0, match.index);
        match = TRAILING_PARENTHESES_PATTERN.exec(rest);
    }
    return null;
}

/**
 * 文字列が、言葉を含むかを返す。全角と半角、英字の大文字と小文字は区別しない。
 * @param {unknown} text - 探される側。文字列でなければ、含まないとする
 * @param {string} keyword
 * @returns {boolean}
 */
function containsKeyword(text, keyword) {
    return typeof text === 'string' && normalizeForMatch(text).includes(normalizeForMatch(keyword));
}

/**
 * 値が、空でない文字列かを返す。
 * @param {unknown} value
 * @returns {boolean}
 */
function isNonEmptyString(value) {
    return typeof value === 'string' && value !== '';
}

/**
 * 手がかりが、探す言葉を持つかを返す。
 * @param {string} clue - RULE_CLUES の値
 * @returns {boolean}
 */
function needsKeyword(clue) {
    return KEYWORD_CLUES.includes(clue);
}

/**
 * 決まりを作る。言葉の前後の空白は取り除く。
 * @param {{id: string, bookshelfId: string, clue: string, keyword?: string}} fields - keyword は、言葉を持たない手がかりなら使わない
 * @returns {BookshelfRule}
 * @throws {InvalidBookshelfRuleError} fields がオブジェクトでないとき、ID か本棚の ID が空のとき、clue が RULE_CLUES の値でないとき、
 *     言葉が要る clue なのに、言葉が空か、文字列でないとき
 */
function createBookshelfRule(fields) {
    if (!isPlainObject(fields)) {
        throw new InvalidBookshelfRuleError(`決まりがオブジェクトではありません: ${JSON.stringify(fields)}`);
    }
    const { id, bookshelfId, clue, keyword } = fields;
    if (!isNonEmptyString(id)) {
        throw new InvalidBookshelfRuleError(`決まりの ID（id）がありません: ${JSON.stringify(fields)}`);
    }
    if (!isNonEmptyString(bookshelfId)) {
        throw new InvalidBookshelfRuleError('入れる本棚を選んでください');
    }
    if (!Object.values(RULE_CLUES).includes(clue)) {
        throw new InvalidBookshelfRuleError(`決まりの手がかり（clue）が、決められた値ではありません: ${JSON.stringify(clue)}`);
    }
    if (!needsKeyword(clue)) {
        return { id, bookshelfId, clue };
    }
    if (typeof keyword !== 'string' || keyword.trim() === '') {
        throw new InvalidBookshelfRuleError('探す言葉を入力してください');
    }
    return { id, bookshelfId, clue, keyword: keyword.trim() };
}

/**
 * 本が、決まりに当たるかを返す。
 * @param {import('./book.js').BookRecord} book
 * @param {BookshelfRule} rule
 * @returns {boolean}
 */
function matchesRule(book, rule) {
    switch (rule.clue) {
        case RULE_CLUES.LABEL:
            return containsKeyword(findLabelOrNull(book.title), rule.keyword);
        case RULE_CLUES.TITLE:
            return containsKeyword(book.title, rule.keyword);
        case RULE_CLUES.AUTHORS:
            return containsKeyword(book.authors, rule.keyword);
        case RULE_CLUES.NO_LABEL:
            return findLabelOrNull(book.title) === null;
        case RULE_CLUES.AMAZON_MANGA:
            // 値を受け取れていない本は、漫画かどうかが分からないので、当たらないとする
            return book.mangaOrComic === true;
        default:
            throw new InvalidBookshelfRuleError(`決まりの手がかり（clue）が、決められた値ではありません: ${JSON.stringify(rule.clue)}`);
    }
}

/**
 * 本に当たる決まりを、並びの上から探す。
 * @param {import('./book.js').BookRecord} book
 * @param {readonly BookshelfRule[]} rules - 試す順に並んだ決まり
 * @returns {BookshelfRule|null} 最初に当たった決まり。どれにも当たらなければ null
 */
function findMatchingRuleOrNull(book, rules) {
    return rules.find(rule => matchesRule(book, rule)) ?? null;
}

export { RULE_CLUES, findLabelOrNull, needsKeyword, createBookshelfRule, findMatchingRuleOrNull };
