// 読書のセッションの記録から、読書の履歴を組み立てる。今の時刻は使わず、入力が同じなら、いつも同じ履歴を返す
import { ENTRY_ID_SEPARATOR } from './reading-history.js';
import { sortByCapture } from './reading-log.js';

/** セッションからの履歴の ID で、本の asin と日付の間に置く印。控えからの履歴の ID（取得の ID が 2 つ続く）と、見分けられるようにする */
const SESSION_ENTRY_MARK = 'day';

/**
 * 複数の取り込みのセッションを、1 つの並びにまとめる。
 * 同じエクスポートを 2 度取り込んだときや、新しいエクスポートが前の分を含むときに、同じセッションを 2 度数えないためである。
 * @param {readonly import('./reading-sessions.js').SessionImport[]} sessionImports - 順は問わない
 * @returns {import('./reading-sessions.js').ReadingSession[]} 本と、終わりの日時が同じセッションは、新しい取り込みのものだけを残す
 */
function mergeSessions(sessionImports) {
    const merged = new Map();
    for (const sessionImport of sortByCapture(sessionImports)) {
        for (const session of sessionImport.sessions) {
            merged.set(`${session.asin}${ENTRY_ID_SEPARATOR}${Date.parse(session.endedAt)}`, session);
        }
    }
    return [...merged.values()];
}

/**
 * 端末ごとに、読んだ時間を、初めて記録した日時を調べる。
 * @param {readonly import('./reading-sessions.js').ReadingSession[]} sessions
 * @returns {Map<string, number>} 端末を見分ける名前から、読んだ時間のある、いちばん古いセッションの終わりの日時（エポックからのミリ秒）。
 *     1 度も記録していない端末は、入らない
 */
function findFirstTimedAtByDevice(sessions) {
    const firstTimedAt = new Map();
    for (const session of sessions) {
        if (session.deviceId !== null && session.readingMillis !== null) {
            const endedAt = Date.parse(session.endedAt);
            firstTimedAt.set(session.deviceId, Math.min(firstTimedAt.get(session.deviceId) ?? Infinity, endedAt));
        }
    }
    return firstTimedAt;
}

/**
 * セッションが、読んだことの手がかりになるかを決める。
 *
 * 読んだ時間の記録がないセッションは、端末で分ける。読んだ時間を記録しない端末（古いアプリ）では、読んでも、記録がないので、読んだものとする。
 * 記録する端末で、記録がないのは、開いただけで、ページをめくらなかったときである。
 *
 * @param {import('./reading-sessions.js').ReadingSession} session
 * @param {ReadonlyMap<string, number>} firstTimedAtByDevice - findFirstTimedAtByDevice の結果
 * @returns {boolean} 読んだ時間が 0 より大きければ true、0 なら false。記録がなければ、その端末が、まだ読んだ時間を記録していなかった頃の
 *     セッションか、端末が分からないセッションなら true
 */
function isReadSession(session, firstTimedAtByDevice) {
    if (session.readingMillis !== null) {
        return session.readingMillis > 0;
    }
    const firstTimedAt = session.deviceId === null ? undefined : firstTimedAtByDevice.get(session.deviceId);
    return firstTimedAt === undefined || Date.parse(session.endedAt) < firstTimedAt;
}

/**
 * 読書のセッションの記録から、読書の履歴を組み立てる。
 *
 * 1 冊の本を、1 日に何度開いても、1 件にする。日付は、セッションの始まり（記録がなければ、終わり）の日時から決める。
 * 位置がないので、読み終えたかは決めない。手での直しは、重ねない（reading-corrections.js が重ねる）。
 *
 * @param {readonly import('./reading-sessions.js').SessionImport[]} sessionImports - 順は問わない
 * @param {function(Date): string} toLocalDay - 日時を、履歴を見る PC の時刻での日付（YYYY-MM-DD）にする
 * @returns {import('./reading-history.js').ReadingEntry[]} 期間の終わりの古い順。同じなら、asin の順
 */
function buildSessionHistory(sessionImports, toLocalDay) {
    const sessions = mergeSessions(sessionImports);
    const firstTimedAtByDevice = findFirstTimedAtByDevice(sessions);
    const groups = new Map();
    for (const session of sessions) {
        const beganAt = session.startedAt ?? session.endedAt;
        const day = toLocalDay(new Date(beganAt));
        const entryId = [session.asin, SESSION_ENTRY_MARK, day].join(ENTRY_ID_SEPARATOR);
        const group = groups.get(entryId) ?? { asin: session.asin, day, beganAt: [], endedAt: [], readMillis: [], isRead: false };
        group.beganAt.push(Date.parse(beganAt));
        group.endedAt.push(Date.parse(session.endedAt));
        if (session.readingMillis !== null && session.readingMillis > 0) {
            group.readMillis.push(session.readingMillis);
        }
        group.isRead = group.isRead || isReadSession(session, firstTimedAtByDevice);
        groups.set(entryId, group);
    }
    return [...groups].map(([entryId, group]) => ({
        entryId,
        asin: group.asin,
        basis: 'sessions',
        kind: group.isRead ? 'read' : 'opened',
        isManga: null,
        periodStartedAt: new Date(Math.min(...group.beganAt)).toISOString(),
        periodEndedAt: new Date(Math.max(...group.endedAt)).toISOString(),
        candidateDays: [group.day],
        day: group.day,
        daySource: 'auto',
        fromPosition: null,
        toPosition: null,
        readingMillis: group.readMillis.length === 0 ? null : group.readMillis.reduce((total, millis) => total + millis, 0),
        finished: null
    })).sort((left, right) => Date.parse(left.periodEndedAt) - Date.parse(right.periodEndedAt) || (left.asin < right.asin ? -1 : 1));
}

/**
 * 取り込みにあった、本の題名を返す。蔵書にない本（借りて返した本など）の題名を出すのに使う。
 * @param {readonly import('./reading-sessions.js').SessionImport[]} sessionImports - 順は問わない
 * @param {string} asin
 * @returns {string|null} 題名。複数の取り込みにあれば、新しい取り込みのもの。どの取り込みにもなければ null
 */
function findSessionTitleOrNull(sessionImports, asin) {
    const holder = sortByCapture(sessionImports).findLast(sessionImport => Object.hasOwn(sessionImport.titles, asin));
    return holder === undefined ? null : holder.titles[asin];
}

export { buildSessionHistory, findSessionTitleOrNull, SESSION_ENTRY_MARK };
