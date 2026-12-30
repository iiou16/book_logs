/**
 * 本棚への振り分けの決まりと、自動で入れた理由を、画面に出す文にする。決まりの設定、本の詳細、本を足した結果で、同じ文にそろえる。
 */
import { ASSIGNMENT_REASONS, getAutoAssign } from '../domain/bookshelf-auto-assign.js';
import { RULE_CLUES, needsKeyword } from '../domain/bookshelf-rules.js';

/** 言葉を探す手がかりの、探す場所の呼び名 */
const KEYWORD_CLUE_NAMES = Object.freeze({
    [RULE_CLUES.LABEL]: 'レーベル',
    [RULE_CLUES.TITLE]: 'タイトル',
    [RULE_CLUES.AUTHORS]: '著者'
});

/** 手がかりの選択欄に出す、手がかりと呼び名。出す順 */
const CLUE_OPTIONS = Object.freeze([
    { clue: RULE_CLUES.LABEL, name: 'レーベル（タイトルの終わりの括弧）に言葉を含む' },
    { clue: RULE_CLUES.TITLE, name: 'タイトルに言葉を含む' },
    { clue: RULE_CLUES.AUTHORS, name: '著者に言葉を含む' },
    { clue: RULE_CLUES.NO_LABEL, name: 'レーベルがない' },
    { clue: RULE_CLUES.AMAZON_MANGA, name: 'Amazon が漫画とした本' }
]);

/** 言葉を持たない手がかりの、決まりの文 */
const KEYWORDLESS_CONDITIONS = Object.freeze({
    [RULE_CLUES.NO_LABEL]: 'レーベルがない',
    [RULE_CLUES.AMAZON_MANGA]: 'Amazon が漫画とした本'
});

/**
 * 決まりが、どんな本に当たるかを、文にする。
 * @param {import('../domain/bookshelf-rules.js').BookshelfRule} rule
 * @returns {string} 「レーベルに「コミック」を含む」のような文。HTML に入れるときは、呼び出し側でエスケープすること
 */
function describeRuleCondition(rule) {
    return needsKeyword(rule.clue)
        ? `${KEYWORD_CLUE_NAMES[rule.clue]}に「${rule.keyword}」を含む`
        : KEYWORDLESS_CONDITIONS[rule.clue];
}

/**
 * 自動で入れた覚えから、入れた理由を文にする。
 * 決まりは、入れた後に中身を直されていることがあるので、入れたときの条件としてではなく、いまの決まりとして出す。
 * @param {import('../domain/bookshelf-auto-assign.js').AssignmentRecord} record
 * @param {readonly import('../domain/bookshelf-rules.js').BookshelfRule[]} rules - 今の決まり
 * @returns {string} 「〜には、」の後に置く、理由の文
 */
function describeAssignmentReason(record, rules) {
    if (record.reason === ASSIGNMENT_REASONS.SERIES) {
        return '同じシリーズの本に合わせて入りました';
    }
    const rule = rules.find(candidate => candidate.id === record.ruleId);
    return rule === undefined
        ? 'いまはない決まりで入りました'
        : `決まりで入りました（いまの決まり: ${describeRuleCondition(rule)}）`;
}

/**
 * 本が、振り分けでどの本棚に、どの決まりで入ったかを、文にする。
 * @param {import('../domain/user-data.js').UserData} userData
 * @param {string} bookId
 * @returns {string|null} 自動で入れた覚えがあり、その本棚に今も入っていれば、その文。そうでなければ null。
 *     HTML に入れるときは、呼び出し側でエスケープすること
 */
function describeAssignmentOrNull(userData, bookId) {
    const { rules, assignments } = getAutoAssign(userData);
    if (!Object.hasOwn(assignments, bookId)) {
        return null;
    }
    const record = assignments[bookId];
    const bookshelf = userData.bookshelves.find(candidate => candidate.id === record.bookshelfId);
    if (bookshelf === undefined || !bookshelf.books.includes(bookId)) {
        return null;
    }
    return `🧹 「${bookshelf.name}」には、${describeAssignmentReason(record, rules)}`;
}

export { CLUE_OPTIONS, describeRuleCondition, describeAssignmentOrNull };
