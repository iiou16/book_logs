// 読んだ控えと、取得した本の一覧、蔵書から、読書の履歴を組み立てて、手での直しを重ねる
import { applyReadingCorrections, reviseReadingCorrection } from '../domain/reading-corrections.js';
import { buildReadingHistory } from '../domain/reading-history.js';
import { SeriesManager } from '../domain/series.js';
import { buildSessionHistory } from '../domain/session-history.js';
import { getReadingCorrections, setReadingCorrection } from '../domain/user-data.js';

/**
 * 控えのフォルダから読んだもの。
 * @typedef {Object} ReadingLog
 * @property {import('../domain/reading-log.js').ReadingSnapshot[]} snapshots
 * @property {import('../domain/reading-log.js').ReadingFollowup[]} followups
 * @property {import('../domain/reading-sessions.js').SessionImport[]} sessionImports - 取り込んだ、読書のセッションの記録
 * @property {string[]} otherNames - 控えのフォルダにあった、控えでない名前
 */

/**
 * 履歴を組み立てる材料を読む口。
 * @typedef {Object} ReadingHistorySources
 * @property {function(): Promise<import('../domain/book.js').BookRecord[]|null>} fetchKindleBooksOrNull -
 *     取得した本の一覧を読む。買った日時に使う。一覧が置かれていなければ null
 * @property {function(Date): string} toLocalDay - 日時を、この PC の時刻での日付（YYYY-MM-DD）にする
 */

/**
 * 蔵書のシリーズの決まりから、本ごとのシリーズと巻数を引けるようにする。
 * @param {import('./library-session.js').LibrarySession} session
 * @returns {Map<string, {seriesId: string, volume: number}>} 巻数が分かっている本だけを持つ
 */
function collectSeriesVolumes(session) {
    const { seriesGroups } = new SeriesManager().detectAndGroupSeries(session.books, session.userData.seriesOverrides);
    const seriesVolumes = new Map();
    for (const series of seriesGroups) {
        for (const { book, volumeNumber } of series.volumes) {
            if (volumeNumber !== null) {
                seriesVolumes.set(book.bookId, { seriesId: series.seriesId, volume: volumeNumber });
            }
        }
    }
    return seriesVolumes;
}

/**
 * 2 つの履歴の並びを、期間の終わりの古い順に、1 つにまとめる。
 * @param {readonly import('../domain/reading-history.js').ReadingEntry[]} left
 * @param {readonly import('../domain/reading-history.js').ReadingEntry[]} right
 * @returns {import('../domain/reading-history.js').ReadingEntry[]} 期間の終わりが同じなら、asin の順
 */
function mergeEntries(left, right) {
    return [...left, ...right]
        .sort((one, other) => Date.parse(one.periodEndedAt) - Date.parse(other.periodEndedAt) || (one.asin < other.asin ? -1 : Number(one.asin > other.asin)));
}

/**
 * 読んだ控えと、読書のセッションの記録から、読書の履歴を組み立てて、手での直しを重ねる。
 *
 * 控えを読む処理とは分けてある。本の一覧を読めないときにも、呼び出し元が、読めた控えを使って、取得の抜けを確かめられるようにするためである。
 *
 * @param {ReadingLog} log - 読んだ控え
 * @param {ReadingHistorySources} sources
 * @param {import('./library-session.js').LibrarySession} session - シリーズと巻数、手での直しを読む
 * @returns {Promise<import('../domain/reading-corrections.js').CorrectedReadingHistory>}
 *     本の一覧が置かれていなければ、買った日時が分からないものとして組み立てる
 * @throws sources.fetchKindleBooksOrNull が投げた例外。本の一覧を読めないとき
 */
async function assembleReadingHistory(log, sources, session) {
    // 一覧にない本は、買った日時が分からない本として扱う決まりなので、一覧そのものがないときも、同じに扱う
    const kindleBooks = await sources.fetchKindleBooksOrNull() ?? [];
    const positionEntries = buildReadingHistory({
        snapshots: log.snapshots,
        followups: log.followups,
        acquiredTimes: new Map(kindleBooks.map(book => [book.bookId, book.acquiredTime])),
        seriesVolumes: collectSeriesVolumes(session)
    }, sources.toLocalDay);
    const entries = mergeEntries(buildSessionHistory(log.sessionImports, sources.toLocalDay), positionEntries);
    return applyReadingCorrections(entries, getReadingCorrections(session.userData), sources.toLocalDay);
}

/**
 * 控えが 1 つもないときの履歴を返す。控えをなくした後でも、残っている直しを見て、消せるようにする。
 * @param {import('./library-session.js').LibrarySession} session - 手での直しを読む
 * @param {function(Date): string} toLocalDay - 日時を、この PC の時刻での日付にする
 * @returns {import('../domain/reading-corrections.js').CorrectedReadingHistory} 履歴は空で、保存してある直しは、すべて、当てはまらなくなった直しになる
 */
function assembleReadingHistoryWithoutLog(session, toLocalDay) {
    return applyReadingCorrections([], getReadingCorrections(session.userData), toLocalDay);
}

/**
 * 履歴 1 件を、手で直して、保存する。
 *
 * 今の直しは、保存の順番を待った後に読む。続けて直したときに、前の直しが保存される前の状態から作って、前の直しを消さないためである。
 *
 * @param {import('./library-session.js').LibrarySession} session
 * @param {import('../domain/reading-history.js').ReadingEntry} entry - 直す履歴
 * @param {{day?: string|null, finished?: boolean|null, dismissed?: boolean}} changes - 変える項目だけを持つ
 * @param {{updatedAt: Date, toLocalDay: function(Date): string}} context - 直した日時と、履歴を組み立てたときと同じ、日付への変換
 * @returns {Promise<void>} 選んだ日付が、その履歴の日付として選べる日付でなければ ReadingDayOutOfPeriodError、直しが決められた形でなければ
 *     InvalidReadingCorrectionError で拒否する。そのとき状態は変わらない。保存できなかったときは、保存先の例外で拒否する
 */
function correctReadingEntry(session, entry, changes, context) {
    return session.changeUserData(userData => {
        const current = getReadingCorrections(userData)[entry.entryId] ?? null;
        return setReadingCorrection(userData, entry.entryId, reviseReadingCorrection(entry, current, changes, context));
    });
}

export { assembleReadingHistory, assembleReadingHistoryWithoutLog, correctReadingEntry };
