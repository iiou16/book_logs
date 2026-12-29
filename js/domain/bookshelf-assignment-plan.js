// 決まりに従って、どの本をどの本棚に入れ、どの本を外すかを決める計画と、その計画をユーザーデータに当てはめる操作
import { ASSIGNMENT_REASONS, forgetAssignments, getAutoAssign, rememberAssignments } from './bookshelf-auto-assign.js';
import { RULE_CLUES, findMatchingRuleOrNull } from './bookshelf-rules.js';
import { addBooksToBookshelf, removeBooksFromBookshelf } from './user-data.js';

/**
 * 本棚に入れる本 1 冊。
 * @typedef {Object} PlannedAddition
 * @property {string} bookId
 * @property {string} bookshelfId - 入れる本棚
 * @property {string} reason - 入れる理由。ASSIGNMENT_REASONS の値
 * @property {string} [ruleId] - 当たった決まり。reason が RULE のときだけ持つ
 */

/**
 * 振り分けの計画。
 * @typedef {Object} AssignmentPlan
 * @property {PlannedAddition[]} additions - 本棚に入れる本。蔵書の順
 * @property {{bookId: string, bookshelfId: string}[]} removals - 本棚から外す本。自動で入れた本のうち、
 *     今の決まりでは、その本棚が行き先でなくなったもの。蔵書の順
 * @property {string[]} excludedBookIds - 行き先の本棚から、利用者が手で外していたので、入れない本。蔵書の順
 * @property {string[]} unmatchedBookIds - どの決まりにも当たらず、シリーズにも合わせられない本。蔵書の順
 */

/**
 * 振り分けの計画を作るのに要るもの。
 * @typedef {Object} AssignmentPlanInput
 * @property {readonly import('./book.js').BookRecord[]} books - 蔵書のすべての本。対象でない本も、
 *     同じシリーズの本の行き先を決めるのに使う
 * @property {readonly import('./series.js').SeriesInfo[]} seriesGroups - books から判定したシリーズ
 * @property {import('./user-data.js').UserData} userData - 本棚、決まり、覚えを読む
 * @property {readonly string[]|null} targetBookIds - 振り分ける本。null なら、蔵書のすべての本
 * @property {boolean} removesStale - 自動で入れた本を、行き先でなくなった本棚から外すか
 */

/**
 * まだ行き先のない本に、決まりで決まる行き先を足す。
 * @param {Map<string, {bookshelfId: string, reason: string, ruleId?: string}>} destinations - ここまでに決まった行き先。
 *     ここに、決まりに当たった本の行き先を足す
 * @param {readonly import('./book.js').BookRecord[]} books
 * @param {readonly import('./bookshelf-rules.js').BookshelfRule[]} rules - 試す順に並んだ決まり
 */
function addRuleDestinations(destinations, books, rules) {
    books.filter(book => !destinations.has(book.bookId)).forEach(book => {
        const rule = findMatchingRuleOrNull(book, rules);
        if (rule !== null) {
            destinations.set(book.bookId, { bookshelfId: rule.bookshelfId, reason: ASSIGNMENT_REASONS.RULE, ruleId: rule.id });
        }
    });
}

/**
 * まだ行き先のない巻に、同じシリーズの巻の行き先を足す。
 * 行き先の決まった巻の本棚が 1 つにそろっているシリーズだけを、合わせる。
 * 利用者が行き先の本棚から手で外した巻は、そろっているかを見る巻に数えない。
 * 「この本は、この本棚の本ではない」と直された巻を根拠に、ほかの巻をその本棚に入れないためである。
 * @param {Map<string, {bookshelfId: string, reason: string, ruleId?: string}>} destinations - ここまでに決まった行き先。
 *     ここに、合わせた巻の行き先を足す
 * @param {readonly import('./series.js').SeriesInfo[]} seriesGroups
 * @param {(bookshelfId: string, bookId: string) => boolean} isExcluded - 利用者が、その本棚から手で外した本か
 */
function addSeriesDestinations(destinations, seriesGroups, isExcluded) {
    seriesGroups.forEach(series => {
        const bookIds = series.volumes.map(({ book }) => book.bookId);
        const trustedBookIds = bookIds.filter(
            bookId => destinations.has(bookId) && !isExcluded(destinations.get(bookId).bookshelfId, bookId)
        );
        const bookshelfIds = new Set(trustedBookIds.map(bookId => destinations.get(bookId).bookshelfId));
        if (bookshelfIds.size !== 1) {
            return;
        }
        const [bookshelfId] = bookshelfIds;
        bookIds.filter(bookId => !destinations.has(bookId)).forEach(bookId => {
            destinations.set(bookId, { bookshelfId, reason: ASSIGNMENT_REASONS.SERIES });
        });
    });
}

/**
 * 本ごとの行き先を求める。
 *
 * 言葉の決まり、同じシリーズの巻に合わせること、「レーベルがない」の決まり、の順に決める。
 * 「レーベルがない」の決まりを後にするのは、レーベルの抜けた巻が、シリーズのほかの巻と別の本棚に入らないようにするためである。
 *
 * @param {readonly import('./book.js').BookRecord[]} books
 * @param {readonly import('./series.js').SeriesInfo[]} seriesGroups
 * @param {import('./bookshelf-auto-assign.js').AutoAssignState} autoAssign
 * @returns {Map<string, {bookshelfId: string, reason: string, ruleId?: string}>} 行き先の決まった本だけを持つ
 */
function findDestinations(books, seriesGroups, { rules, exclusions }) {
    const isExcluded = (bookshelfId, bookId) => (exclusions[bookshelfId] ?? []).includes(bookId);
    const destinations = new Map();
    addRuleDestinations(destinations, books, rules.filter(rule => rule.clue !== RULE_CLUES.NO_LABEL));
    addSeriesDestinations(destinations, seriesGroups, isExcluded);
    addRuleDestinations(destinations, books, rules.filter(rule => rule.clue === RULE_CLUES.NO_LABEL));
    return destinations;
}

/**
 * 決まりに従って、本を本棚に入れる・外す計画を作る。ユーザーデータは変えない。
 *
 * 行き先は、1 冊につき 1 つ。行き先の本棚にもう入っている本は、「入れる本」に入れない。
 * 行き先の本棚がユーザーデータにない決まりに当たった本も、「入れる本」に入る（当てはめるときに BookshelfNotFoundError になる）。
 *
 * @param {AssignmentPlanInput} input
 * @returns {AssignmentPlan}
 */
function planBookshelfAssignment({ books, seriesGroups, userData, targetBookIds, removesStale }) {
    const autoAssign = getAutoAssign(userData);
    const { assignments, exclusions } = autoAssign;
    const destinations = findDestinations(books, seriesGroups, autoAssign);
    const shelvedBookIds = new Map(userData.bookshelves.map(bookshelf => [bookshelf.id, new Set(bookshelf.books)]));
    const isShelved = (bookshelfId, bookId) => shelvedBookIds.get(bookshelfId)?.has(bookId) ?? false;
    const targets = targetBookIds === null ? null : new Set(targetBookIds);

    const plan = { additions: [], removals: [], excludedBookIds: [], unmatchedBookIds: [] };
    books.filter(book => targets === null || targets.has(book.bookId)).forEach(({ bookId }) => {
        const destination = destinations.get(bookId) ?? null;
        const isExcluded = destination !== null && (exclusions[destination.bookshelfId] ?? []).includes(bookId);
        if (destination === null) {
            plan.unmatchedBookIds.push(bookId);
        } else if (isExcluded) {
            plan.excludedBookIds.push(bookId);
        } else if (!isShelved(destination.bookshelfId, bookId)) {
            plan.additions.push({ bookId, ...destination });
        }

        const record = Object.hasOwn(assignments, bookId) ? assignments[bookId] : null;
        const keepsRecordedShelf = destination !== null && !isExcluded && destination.bookshelfId === record?.bookshelfId;
        if (removesStale && record !== null && !keepsRecordedShelf && isShelved(record.bookshelfId, bookId)) {
            plan.removals.push({ bookId, bookshelfId: record.bookshelfId });
        }
    });
    return plan;
}

/**
 * 本を、本棚ごとにまとめる。
 * @param {readonly {bookId: string, bookshelfId: string}[]} entries
 * @returns {Map<string, string[]>} 本棚の ID から、本の ID の並びへの対応
 */
function groupBookIdsByBookshelf(entries) {
    const groups = new Map();
    entries.forEach(({ bookId, bookshelfId }) => {
        groups.set(bookshelfId, [...(groups.get(bookshelfId) ?? []), bookId]);
    });
    return groups;
}

/**
 * 振り分けの計画を、ユーザーデータに当てはめる。本棚から外し、本棚に入れ、自動で入れた覚えを書き換える。
 * @param {import('./user-data.js').UserData} userData
 * @param {AssignmentPlan} plan
 * @returns {import('./user-data.js').UserData} 入れる本も外す本もなければ、渡されたユーザーデータそのもの
 * @throws {import('./errors.js').BookshelfNotFoundError} 計画の本棚が、ユーザーデータにないとき
 */
function applyAssignmentPlan(userData, plan) {
    let applied = userData;
    groupBookIdsByBookshelf(plan.removals).forEach((bookIds, bookshelfId) => {
        applied = removeBooksFromBookshelf(applied, bookshelfId, bookIds);
    });
    applied = forgetAssignments(applied, plan.removals.map(({ bookId }) => bookId));
    groupBookIdsByBookshelf(plan.additions).forEach((bookIds, bookshelfId) => {
        applied = addBooksToBookshelf(applied, bookshelfId, bookIds);
    });
    return rememberAssignments(applied, Object.fromEntries(
        plan.additions.map(({ bookId, ...record }) => [bookId, record])
    ));
}

export { planBookshelfAssignment, applyAssignmentPlan };
