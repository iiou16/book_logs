// 決まりに従って、本を本棚へ振り分ける。本を蔵書に足すときの振り分けと、いまある本をまとめての振り分け
import { applyAssignmentPlan, planBookshelfAssignment } from '../domain/bookshelf-assignment-plan.js';
import { getAutoAssign } from '../domain/bookshelf-auto-assign.js';
import { addBooks } from '../domain/library.js';
import { SeriesManager } from '../domain/series.js';

/**
 * 今の蔵書から、シリーズを判定する。
 * @param {import('./library-session.js').LibrarySnapshot} snapshot
 * @returns {import('../domain/series.js').SeriesInfo[]}
 */
function detectSeriesGroups({ library, userData }) {
    return new SeriesManager().detectAndGroupSeries(library.books, userData.seriesOverrides).seriesGroups;
}

/**
 * 蔵書に本を足し、足した本を、決まりに従って本棚に入れた状態を作る。足す前からある本は、本棚に入れも外しもしない。
 * @param {import('./library-session.js').LibrarySnapshot} snapshot - 今の状態。書き換えない
 * @param {import('../domain/book.js').BookRecord[]} books - 足す本。空なら、渡された状態の蔵書とユーザーデータをそのまま返す
 * @param {number|null} importedAt - 取り込みで足すなら、取り込んだ日時（1970 年からのミリ秒）。取り込みでなければ null
 * @returns {{snapshot: import('./library-session.js').LibrarySnapshot, assignedCount: number}} 新しい状態と、本棚に入れた冊数。
 *     本棚に入れた本がなければ、ユーザーデータは渡されたものそのもの
 * @throws {import('../domain/errors.js').DuplicateBookError} 足す本の ID が、蔵書の本か、足す本どうしで重なるとき
 */
function addBooksWithAutoAssign(snapshot, books, importedAt) {
    if (books.length === 0) {
        return { snapshot, assignedCount: 0 };
    }
    const added = { library: addBooks(snapshot.library, books, importedAt), userData: snapshot.userData };
    // 決まりがなければ、どの本も本棚に入らないので、シリーズの判定を省く
    if (getAutoAssign(snapshot.userData).rules.length === 0) {
        return { snapshot: added, assignedCount: 0 };
    }
    const plan = planBookshelfAssignment({
        books: added.library.books,
        seriesGroups: detectSeriesGroups(added),
        userData: added.userData,
        targetBookIds: books.map(book => book.bookId),
        removesStale: false
    });
    return {
        snapshot: { library: added.library, userData: applyAssignmentPlan(added.userData, plan) },
        assignedCount: plan.additions.length
    };
}

/**
 * いまある本をまとめて振り分けるときの計画を作る。状態は変えない。
 * 自動で入れた本のうち、今の決まりでは行き先が変わった本・なくなった本を、前の本棚から外すことも、計画に入れる。
 * @param {import('./library-session.js').LibrarySnapshot} snapshot
 * @returns {import('../domain/bookshelf-assignment-plan.js').AssignmentPlan}
 */
function planBulkAssignment(snapshot) {
    return planBookshelfAssignment({
        books: snapshot.library.books,
        seriesGroups: detectSeriesGroups(snapshot),
        userData: snapshot.userData,
        targetBookIds: null,
        removesStale: true
    });
}

/**
 * いまある本を、まとめて振り分けて保存する。
 * @param {import('./library-session.js').LibrarySession} session
 * @returns {Promise<import('../domain/bookshelf-assignment-plan.js').AssignmentPlan>} 当てはめた計画。
 *     順番を待っている変更が先に状態を変えることがあるので、保存する時点の状態から作り直したものである。
 *     保存できなければ、状態を変えずに、保存先の例外で拒否する
 */
async function applyBulkAssignment(session) {
    let plan;
    await session.applyChange(snapshot => {
        plan = planBulkAssignment(snapshot);
        return { library: snapshot.library, userData: applyAssignmentPlan(snapshot.userData, plan) };
    });
    return plan;
}

export { addBooksWithAutoAssign, planBulkAssignment, applyBulkAssignment };
