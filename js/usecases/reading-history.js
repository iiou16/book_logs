// 控えと、取得した本の一覧、蔵書から、読書の履歴を組み立てて、手での直しを重ねる
import { applyReadingCorrections, reviseReadingCorrection } from '../domain/reading-corrections.js';
import { buildReadingHistory } from '../domain/reading-history.js';
import { SeriesManager } from '../domain/series.js';
import { getReadingCorrections } from '../domain/user-data.js';

/**
 * 履歴を組み立てる材料を読む口。
 * @typedef {Object} ReadingHistorySources
 * @property {function(): Promise<{snapshots: import('../domain/reading-log.js').ReadingSnapshot[],
 *     followups: import('../domain/reading-log.js').ReadingFollowup[], otherNames: string[]}|null>} fetchReadingLogOrNull -
 *     控えを読む。控えのフォルダがなければ null。読めないファイルがあれば、その名前を持つ例外で拒否する
 * @property {function(): Promise<import('../domain/book.js').BookRecord[]|null>} fetchKindleBooksOrNull -
 *     取得した本の一覧を読む。買った日時に使う。一覧が置かれていなければ null
 * @property {function(Date): string} toLocalDay - 日時を、この PC の時刻での日付（YYYY-MM-DD）にする
 */

/**
 * 読んだ控えと、そこから組み立てた履歴。
 * @typedef {Object} LoadedReadingHistory
 * @property {import('../domain/reading-log.js').ReadingSnapshot[]} snapshots
 * @property {string[]} otherNames - 控えのフォルダにあった、控えでない名前
 * @property {import('../domain/reading-corrections.js').CorrectedReadingHistory} history - 手での直しを重ねた履歴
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
 * 控えを読んで、読書の履歴を組み立てる。
 * @param {ReadingHistorySources} sources
 * @param {import('./library-session.js').LibrarySession} session - シリーズと巻数、手での直しを読む
 * @returns {Promise<LoadedReadingHistory|null>} 控えのフォルダがなければ（1 度も取得していなければ）null
 * @throws sources の関数が投げた例外。控えか、本の一覧を読めないとき
 */
async function loadReadingHistory(sources, session) {
    const log = await sources.fetchReadingLogOrNull();
    if (log === null) {
        return null;
    }
    const kindleBooks = await sources.fetchKindleBooksOrNull() ?? [];
    const entries = buildReadingHistory({
        snapshots: log.snapshots,
        followups: log.followups,
        acquiredTimes: new Map(kindleBooks.map(book => [book.bookId, book.acquiredTime])),
        seriesVolumes: collectSeriesVolumes(session)
    }, sources.toLocalDay);
    return {
        snapshots: log.snapshots,
        otherNames: log.otherNames,
        history: applyReadingCorrections(entries, getReadingCorrections(session.userData), sources.toLocalDay)
    };
}

/**
 * 履歴 1 件を、手で直して、保存する。
 * @param {import('./library-session.js').LibrarySession} session
 * @param {import('../domain/reading-history.js').ReadingEntry} entry - 直す履歴
 * @param {{day?: string|null, finished?: boolean|null, dismissed?: boolean}} changes - 変える項目だけを持つ
 * @param {{updatedAt: Date, toLocalDay: function(Date): string}} context - 直した日時と、履歴を組み立てたときと同じ、日付への変換
 * @returns {Promise<void>} 選んだ日付が、履歴の期間にかからなければ ReadingDayOutOfPeriodError で拒否する。そのとき状態は変わらない
 */
async function correctReadingEntry(session, entry, changes, context) {
    const current = getReadingCorrections(session.userData)[entry.entryId] ?? null;
    await session.setReadingCorrection(entry.entryId, reviseReadingCorrection(entry, current, changes, context));
}

export { loadReadingHistory, correctReadingEntry };
