// 本棚への自動の振り分けのために、ユーザーデータに持つもの（決まり、自動で入れた覚え、手で外した覚え）と、それを変える操作。
// どの操作も元のユーザーデータを書き換えず、新しいユーザーデータを返す。覚えを消す・付け替える操作は、変えるものがなければ、
// 渡されたユーザーデータをそのまま返す
import {
    BookshelfNotFoundError, BookshelfRuleNotFoundError, DuplicateBookshelfRuleError, InvalidBookshelfRuleError,
    InvalidUserDataError
} from './errors.js';
import { createBookshelfRule } from './bookshelf-rules.js';
import { isPlainObject } from './plain-object.js';

/** 自動で入れた理由 */
const ASSIGNMENT_REASONS = Object.freeze({
    /** 決まりに当たった */
    RULE: 'rule',
    /** 同じシリーズの本の行き先に合わせた */
    SERIES: 'series'
});

/**
 * 本を、振り分けが本棚に入れた覚え。利用者が手で外すと消える。
 * @typedef {Object} AssignmentRecord
 * @property {string} bookshelfId - 入れた本棚
 * @property {string} reason - 入れた理由。ASSIGNMENT_REASONS の値
 * @property {string} [ruleId] - 当たった決まり。reason が RULE のときだけ持つ。その決まりは、後で消されているか、
 *     中身を直されていることがある
 */

/**
 * @typedef {Object} AutoAssignState
 * @property {import('./bookshelf-rules.js').BookshelfRule[]} rules - 決まり。試す順
 * @property {Object<string, AssignmentRecord>} assignments - bookId をキーにした、自動で入れた覚え
 * @property {Object<string, string[]>} exclusions - 本棚の ID をキーにした、利用者が手で外した本の bookId。
 *     振り分けは、ここにある本を、その本棚に入れない
 */

/** 決まりも覚えも持たない状態 */
const EMPTY_AUTO_ASSIGN = Object.freeze({
    rules: Object.freeze([]),
    assignments: Object.freeze({}),
    exclusions: Object.freeze({})
});

/**
 * 保存されていた、自動で入れた覚え 1 つを確かめる。
 * @param {string} bookId
 * @param {*} record
 * @throws {InvalidUserDataError} 正しい形でないとき
 */
function assertValidAssignmentRecord(bookId, record) {
    const hasShelf = isPlainObject(record) && typeof record.bookshelfId === 'string' && record.bookshelfId !== '';
    const hasReason = hasShelf && (
        record.reason === ASSIGNMENT_REASONS.SERIES
        || (record.reason === ASSIGNMENT_REASONS.RULE && typeof record.ruleId === 'string' && record.ruleId !== '')
    );
    if (!hasReason) {
        throw new InvalidUserDataError(
            `ユーザーデータの bookshelfAutoAssign.assignments["${bookId}"] が正しい形ではありません: ${JSON.stringify(record)}`
        );
    }
}

/**
 * 保存されていた決まりの並びを読む。
 * @param {*} rules
 * @returns {import('./bookshelf-rules.js').BookshelfRule[]}
 * @throws {InvalidUserDataError} 配列でないとき、決まりが正しい形でないとき、同じ ID の決まりがあるとき
 */
function readStoredRules(rules) {
    if (!Array.isArray(rules)) {
        throw new InvalidUserDataError(`ユーザーデータの bookshelfAutoAssign.rules が配列ではありません: ${JSON.stringify(rules)}`);
    }
    const ruleIds = new Set();
    return rules.map(stored => {
        let rule;
        try {
            rule = createBookshelfRule(stored);
        } catch (error) {
            if (!(error instanceof InvalidBookshelfRuleError)) {
                throw error;
            }
            throw new InvalidUserDataError(
                `ユーザーデータの bookshelfAutoAssign.rules に、正しい形でない決まりがあります（${error.message}）: ${JSON.stringify(stored)}`,
                { cause: error }
            );
        }
        if (ruleIds.has(rule.id)) {
            throw new InvalidUserDataError(`ユーザーデータの bookshelfAutoAssign.rules に、同じ ID の決まりがあります: ${rule.id}`);
        }
        ruleIds.add(rule.id);
        return rule;
    });
}

/**
 * 保存データや蔵書ファイルから読んだ値を、決まりと覚えとして確かめる。
 * @param {*} stored - 保存されていた bookshelfAutoAssign の値
 * @returns {AutoAssignState}
 * @throws {InvalidUserDataError} 決まり・自動で入れた覚え・手で外した覚えのどれかが、正しい形でないとき
 */
function readStoredAutoAssign(stored) {
    if (!isPlainObject(stored)) {
        throw new InvalidUserDataError(`ユーザーデータの bookshelfAutoAssign がオブジェクトではありません: ${JSON.stringify(stored)}`);
    }
    const { assignments, exclusions } = stored;
    if (!isPlainObject(assignments)) {
        throw new InvalidUserDataError(
            `ユーザーデータの bookshelfAutoAssign.assignments がオブジェクトではありません: ${JSON.stringify(assignments)}`
        );
    }
    Object.entries(assignments).forEach(([bookId, record]) => assertValidAssignmentRecord(bookId, record));
    const hasValidExclusions = isPlainObject(exclusions) && Object.values(exclusions).every(
        bookIds => Array.isArray(bookIds) && bookIds.every(bookId => typeof bookId === 'string')
    );
    if (!hasValidExclusions) {
        throw new InvalidUserDataError(
            `ユーザーデータの bookshelfAutoAssign.exclusions が、本棚の ID をキーにした、本の ID の配列ではありません: ${JSON.stringify(exclusions)}`
        );
    }
    return { rules: readStoredRules(stored.rules), assignments, exclusions };
}

/**
 * 決まりと覚えが、本棚と食い違っていないことを確かめる。保存データや蔵書ファイルを読んだ直後に呼ぶ。
 *
 * ない本棚を指す決まりを残すと、その決まりに当たる本を足すたびに、振り分けが失敗する。
 * 覚えが本棚の中身と食い違っていると、手で入れた本か、自動で入れた本かを取り違えて、手で入れた本を外す。
 *
 * @param {import('./user-data.js').UserData} userData - 本棚と、決まりと覚えを読み終えたユーザーデータ
 * @throws {InvalidUserDataError} 決まりの行き先、自動で入れた覚え、手で外した覚えのどれかが、ない本棚を指しているとき。
 *     自動で入れた覚えのある本が、その本棚に入っていないとき。手で外した覚えのある本が、その本棚に入っているとき
 */
function assertAutoAssignMatchesBookshelves(userData) {
    const { rules, assignments, exclusions } = getAutoAssign(userData);
    const bookshelfIds = new Set(userData.bookshelves.map(bookshelf => bookshelf.id));
    const referencedIds = [
        ...rules.map(rule => rule.bookshelfId),
        ...Object.values(assignments).map(record => record.bookshelfId),
        ...Object.keys(exclusions)
    ];
    const missingIds = [...new Set(referencedIds.filter(bookshelfId => !bookshelfIds.has(bookshelfId)))];
    if (missingIds.length > 0) {
        throw new InvalidUserDataError(
            `ユーザーデータの bookshelfAutoAssign が、ない本棚を指しています: ${missingIds.join(', ')}`
        );
    }
    const shelvedBookIds = new Map(userData.bookshelves.map(bookshelf => [bookshelf.id, new Set(bookshelf.books)]));
    const notShelved = Object.keys(assignments).filter(bookId => !shelvedBookIds.get(assignments[bookId].bookshelfId).has(bookId));
    if (notShelved.length > 0) {
        throw new InvalidUserDataError(
            `ユーザーデータの bookshelfAutoAssign.assignments に、その本棚に入っていない本があります: ${notShelved.join(', ')}`
        );
    }
    const excludedButShelved = Object.entries(exclusions).flatMap(
        ([bookshelfId, bookIds]) => bookIds.filter(bookId => shelvedBookIds.get(bookshelfId).has(bookId))
    );
    if (excludedButShelved.length > 0) {
        throw new InvalidUserDataError(
            `ユーザーデータの bookshelfAutoAssign.exclusions に、その本棚に入っている本があります: ${excludedButShelved.join(', ')}`
        );
    }
}

/**
 * ユーザーデータが持つ、決まりと覚えを返す。
 * @param {import('./user-data.js').UserData} userData
 * @returns {AutoAssignState} 項目を持たないユーザーデータでは、決まりも覚えもない状態
 */
function getAutoAssign(userData) {
    return userData.bookshelfAutoAssign ?? EMPTY_AUTO_ASSIGN;
}

/**
 * 決まりと覚えを変える。
 * @param {import('./user-data.js').UserData} userData
 * @param {(autoAssign: AutoAssignState) => AutoAssignState} change - 変えるものがなければ、渡された状態をそのまま返すこと
 * @returns {import('./user-data.js').UserData}
 */
function changeAutoAssign(userData, change) {
    const current = getAutoAssign(userData);
    const next = change(current);
    return next === current ? userData : { ...userData, bookshelfAutoAssign: next };
}

/**
 * オブジェクトから、キーを取り除く。
 * @param {Object} object
 * @param {readonly string[]} keys
 * @returns {Object} 取り除くキーが 1 つもなければ、渡されたオブジェクトそのもの
 */
function omitKeys(object, keys) {
    if (!keys.some(key => Object.hasOwn(object, key))) {
        return object;
    }
    return Object.fromEntries(Object.entries(object).filter(([key]) => !keys.includes(key)));
}

/**
 * 本棚ごとの、手で外した覚えを書き換える。空になった本棚は、キーごと消す。
 * @param {Object<string, string[]>} exclusions
 * @param {string} bookshelfId
 * @param {(bookIds: string[]) => string[]} convert - その本棚の覚えを変える関数
 * @returns {Object<string, string[]>} 中身が変わらなければ、渡されたオブジェクトそのもの
 */
function convertExclusions(exclusions, bookshelfId, convert) {
    const current = exclusions[bookshelfId] ?? [];
    const next = convert(current);
    const isUnchanged = next.length === current.length && next.every((bookId, index) => bookId === current[index]);
    if (isUnchanged) {
        return exclusions;
    }
    const { [bookshelfId]: replaced, ...others } = exclusions;
    return next.length === 0 ? others : { ...others, [bookshelfId]: next };
}

/**
 * 決まりの行き先の本棚が、あることを確かめる。
 * @param {import('./user-data.js').UserData} userData
 * @param {import('./bookshelf-rules.js').BookshelfRule} rule
 * @throws {BookshelfNotFoundError} 行き先の本棚がないとき
 */
function assertRuleBookshelfExists(userData, rule) {
    if (!userData.bookshelves.some(bookshelf => bookshelf.id === rule.bookshelfId)) {
        throw new BookshelfNotFoundError(`決まりの入れる先の本棚が見つかりません: ${rule.bookshelfId}`);
    }
}

/**
 * 決まりを、並びの最後に足す。
 * @param {import('./user-data.js').UserData} userData
 * @param {import('./bookshelf-rules.js').BookshelfRule} rule - createBookshelfRule で作った決まり
 * @returns {import('./user-data.js').UserData}
 * @throws {BookshelfNotFoundError} 行き先の本棚がないとき
 * @throws {DuplicateBookshelfRuleError} 同じ ID の決まりが、もうあるとき
 */
function addRule(userData, rule) {
    assertRuleBookshelfExists(userData, rule);
    return changeAutoAssign(userData, autoAssign => {
        if (autoAssign.rules.some(candidate => candidate.id === rule.id)) {
            throw new DuplicateBookshelfRuleError(`同じ ID の決まりが、もうあります: ${rule.id}`);
        }
        return { ...autoAssign, rules: [...autoAssign.rules, rule] };
    });
}

/**
 * 同じ ID の決まりを、並びの位置を変えずに入れ替える。
 * @param {import('./user-data.js').UserData} userData
 * @param {import('./bookshelf-rules.js').BookshelfRule} rule - createBookshelfRule で作った決まり
 * @returns {import('./user-data.js').UserData}
 * @throws {BookshelfNotFoundError} 行き先の本棚がないとき
 * @throws {BookshelfRuleNotFoundError} その ID の決まりがないとき
 */
function replaceRule(userData, rule) {
    assertRuleBookshelfExists(userData, rule);
    return changeAutoAssign(userData, autoAssign => {
        getRuleIndex(autoAssign, rule.id);
        return { ...autoAssign, rules: autoAssign.rules.map(candidate => (candidate.id === rule.id ? rule : candidate)) };
    });
}

/**
 * 決まりの、並びの中の位置を返す。
 * @param {AutoAssignState} autoAssign
 * @param {string} ruleId
 * @returns {number} 0 から数えた位置
 * @throws {BookshelfRuleNotFoundError} その ID の決まりがないとき
 */
function getRuleIndex(autoAssign, ruleId) {
    const index = autoAssign.rules.findIndex(candidate => candidate.id === ruleId);
    if (index === -1) {
        throw new BookshelfRuleNotFoundError(`決まりが見つかりません: ${ruleId}`);
    }
    return index;
}

/**
 * 決まりを消す。その決まりで入れた本は、本棚に残す。
 * @param {import('./user-data.js').UserData} userData
 * @param {string} ruleId
 * @returns {import('./user-data.js').UserData}
 * @throws {BookshelfRuleNotFoundError} その ID の決まりがないとき
 */
function removeRule(userData, ruleId) {
    return changeAutoAssign(userData, autoAssign => {
        getRuleIndex(autoAssign, ruleId);
        return { ...autoAssign, rules: autoAssign.rules.filter(candidate => candidate.id !== ruleId) };
    });
}

/**
 * 決まりを、試す順の中で動かす。
 * @param {import('./user-data.js').UserData} userData
 * @param {string} ruleId
 * @param {number} offset - 動かす数。-1 なら 1 つ先に試す側へ、1 なら 1 つ後に試す側へ。並びの端を越える分は、端で止める
 * @returns {import('./user-data.js').UserData}
 * @throws {BookshelfRuleNotFoundError} その ID の決まりがないとき
 */
function moveRule(userData, ruleId, offset) {
    return changeAutoAssign(userData, autoAssign => {
        const index = getRuleIndex(autoAssign, ruleId);
        const newIndex = Math.min(Math.max(index + offset, 0), autoAssign.rules.length - 1);
        if (newIndex === index) {
            return autoAssign;
        }
        const others = autoAssign.rules.filter(candidate => candidate.id !== ruleId);
        return { ...autoAssign, rules: [...others.slice(0, newIndex), autoAssign.rules[index], ...others.slice(newIndex)] };
    });
}

/**
 * 振り分けが本を本棚に入れたことを覚える。同じ本の前の覚えは、置き換える。
 * @param {import('./user-data.js').UserData} userData
 * @param {Object<string, AssignmentRecord>} records - bookId をキーにした、新しい覚え
 * @returns {import('./user-data.js').UserData}
 */
function rememberAssignments(userData, records) {
    return changeAutoAssign(userData, autoAssign => (
        Object.keys(records).length === 0
            ? autoAssign
            : { ...autoAssign, assignments: { ...autoAssign.assignments, ...records } }
    ));
}

/**
 * 自動で入れた覚えを消す。振り分けが、本を本棚から外したときに使う。
 * @param {import('./user-data.js').UserData} userData
 * @param {readonly string[]} bookIds
 * @returns {import('./user-data.js').UserData}
 */
function forgetAssignments(userData, bookIds) {
    return changeAutoAssign(userData, autoAssign => {
        const assignments = omitKeys(autoAssign.assignments, bookIds);
        return assignments === autoAssign.assignments ? autoAssign : { ...autoAssign, assignments };
    });
}

/**
 * 利用者が、本を本棚から手で外したことを覚える。その本棚への、自動で入れた覚えは消す。
 * @param {import('./user-data.js').UserData} userData
 * @param {string} bookshelfId
 * @param {readonly string[]} bookIds - 外した本。外す前に、その本棚に入っていた本だけを渡すこと
 * @returns {import('./user-data.js').UserData}
 */
function recordManualRemoval(userData, bookshelfId, bookIds) {
    return changeAutoAssign(userData, autoAssign => {
        const exclusions = convertExclusions(
            autoAssign.exclusions, bookshelfId, excluded => [...new Set([...excluded, ...bookIds])]
        );
        const assignedHere = bookIds.filter(bookId => autoAssign.assignments[bookId]?.bookshelfId === bookshelfId);
        const assignments = omitKeys(autoAssign.assignments, assignedHere);
        const isUnchanged = exclusions === autoAssign.exclusions && assignments === autoAssign.assignments;
        return isUnchanged ? autoAssign : { ...autoAssign, exclusions, assignments };
    });
}

/**
 * 利用者が、本を本棚に手で入れたことを受けて、その本棚の、手で外した覚えと、その本棚へ自動で入れた覚えを消す。
 * 自動で入れた覚えを残すと、手で入れた本が、振り分けで外れる。
 * @param {import('./user-data.js').UserData} userData
 * @param {string} bookshelfId
 * @param {readonly string[]} bookIds - 入れた本。入れる前に、その本棚に入っていなかった本だけを渡すこと
 * @returns {import('./user-data.js').UserData}
 */
function recordManualAddition(userData, bookshelfId, bookIds) {
    return changeAutoAssign(userData, autoAssign => {
        const exclusions = convertExclusions(
            autoAssign.exclusions, bookshelfId, excluded => excluded.filter(bookId => !bookIds.includes(bookId))
        );
        const assignedHere = bookIds.filter(bookId => autoAssign.assignments[bookId]?.bookshelfId === bookshelfId);
        const assignments = omitKeys(autoAssign.assignments, assignedHere);
        const isUnchanged = exclusions === autoAssign.exclusions && assignments === autoAssign.assignments;
        return isUnchanged ? autoAssign : { ...autoAssign, exclusions, assignments };
    });
}

/**
 * 消した本棚を、決まりと覚えからも消す。その本棚を行き先にする決まり、その本棚への覚えがなくなる。
 * @param {import('./user-data.js').UserData} userData
 * @param {string} bookshelfId - 消した本棚
 * @returns {import('./user-data.js').UserData}
 */
function forgetBookshelf(userData, bookshelfId) {
    return changeAutoAssign(userData, autoAssign => {
        const rules = autoAssign.rules.filter(rule => rule.bookshelfId !== bookshelfId);
        const assignedBookIds = Object.keys(autoAssign.assignments)
            .filter(bookId => autoAssign.assignments[bookId].bookshelfId === bookshelfId);
        const assignments = omitKeys(autoAssign.assignments, assignedBookIds);
        const exclusions = omitKeys(autoAssign.exclusions, [bookshelfId]);
        const isUnchanged = rules.length === autoAssign.rules.length
            && assignments === autoAssign.assignments && exclusions === autoAssign.exclusions;
        return isUnchanged ? autoAssign : { rules, assignments, exclusions };
    });
}

/**
 * 蔵書から消した本を、覚えからも消す。
 * @param {import('./user-data.js').UserData} userData
 * @param {string} bookId - 消した本
 * @returns {import('./user-data.js').UserData}
 */
function forgetBook(userData, bookId) {
    return changeAutoAssign(userData, autoAssign => {
        const assignments = omitKeys(autoAssign.assignments, [bookId]);
        const exclusions = Object.keys(autoAssign.exclusions).reduce(
            (converted, bookshelfId) => convertExclusions(
                converted, bookshelfId, bookIds => bookIds.filter(candidate => candidate !== bookId)
            ),
            autoAssign.exclusions
        );
        const isUnchanged = assignments === autoAssign.assignments && exclusions === autoAssign.exclusions;
        return isUnchanged ? autoAssign : { ...autoAssign, assignments, exclusions };
    });
}

/**
 * 本の ID を変えたときに、覚えを新しい ID に付け替える。
 * @param {import('./user-data.js').UserData} userData
 * @param {string} oldBookId
 * @param {string} newBookId
 * @returns {import('./user-data.js').UserData}
 */
function renameBookInAutoAssign(userData, oldBookId, newBookId) {
    return changeAutoAssign(userData, autoAssign => {
        const isRemembered = Object.hasOwn(autoAssign.assignments, oldBookId)
            || Object.values(autoAssign.exclusions).some(bookIds => bookIds.includes(oldBookId));
        if (!isRemembered) {
            return autoAssign;
        }
        const assignments = Object.fromEntries(Object.entries(autoAssign.assignments).map(
            ([bookId, record]) => [bookId === oldBookId ? newBookId : bookId, record]
        ));
        const exclusions = Object.fromEntries(Object.entries(autoAssign.exclusions).map(
            ([bookshelfId, bookIds]) => [bookshelfId, bookIds.map(bookId => (bookId === oldBookId ? newBookId : bookId))]
        ));
        return { ...autoAssign, assignments, exclusions };
    });
}

/**
 * 蔵書を空にして、本棚をすべて消したときに、決まりと覚えをすべて消す。
 * @param {import('./user-data.js').UserData} userData
 * @returns {import('./user-data.js').UserData}
 */
function clearAutoAssign(userData) {
    return changeAutoAssign(userData, autoAssign => {
        const isEmpty = autoAssign.rules.length === 0 && Object.keys(autoAssign.assignments).length === 0
            && Object.keys(autoAssign.exclusions).length === 0;
        return isEmpty ? autoAssign : EMPTY_AUTO_ASSIGN;
    });
}

export {
    ASSIGNMENT_REASONS,
    readStoredAutoAssign,
    assertAutoAssignMatchesBookshelves,
    getAutoAssign,
    addRule,
    replaceRule,
    removeRule,
    moveRule,
    rememberAssignments,
    forgetAssignments,
    recordManualRemoval,
    recordManualAddition,
    forgetBookshelf,
    forgetBook,
    renameBookInAutoAssign,
    clearAutoAssign
};
