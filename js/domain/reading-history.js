// 読んだ位置の控えと、読んだ日から、読書の履歴を組み立てる。今の時刻は使わず、入力が同じなら、いつも同じ履歴を返す
import { sortByCapture } from './reading-log.js';

/** 買っただけで、開いていない本の位置 */
const UNOPENED_POSITION = 1;
/** 位置が、終わりの位置のこの割合に達したら、読み終えたとする */
const FINISHED_POSITION_RATIO = 0.98;
/** 漫画の位置が、この日数にわたって変わらなければ、読み終えたと推定する */
const STOPPED_DAYS_TO_ESTIMATE_FINISH = 7;
const MILLISECONDS_PER_HOUR = 60 * 60 * 1000;
/** 控えの間がこれより空くと、その間に開いた本が上位から押し出されていることがあるので、控えが続いているとは数えない */
const CONTINUOUS_CAPTURE_GAP_MS = 36 * MILLISECONDS_PER_HOUR;
/** 日付が変わってから、この時間のうちに取得した控えは、前の日の分として数える（毎日の取得の期間を、ちょうど 1 日にするため） */
const DAY_ROLLOVER_GRACE_MS = MILLISECONDS_PER_HOUR;
const MILLISECONDS_PER_DAY = 24 * MILLISECONDS_PER_HOUR;

/** 履歴の ID の区切り。初めは、いつも本の asin。その後に、履歴を見分けるものをつなぐ */
const ENTRY_ID_SEPARATOR = ':';

/**
 * 読書の履歴の 1 件。1 冊の本を、ある日（か、ある期間）に読んだ（か、開いた）こと。
 * 読んだ位置の控えから組み立てたもの（この部品が作る）と、読書のセッションの記録から組み立てたもの（session-history.js が作る）がある。
 * @typedef {Object} ReadingEntry
 * @property {string} entryId - 履歴の ID。控えからの履歴は `<asin>:<期間の始まりの控えの取得の ID>:<今回の控えの取得の ID>`、
 *     セッションからの履歴は `<asin>:day:<日付>`
 * @property {string} asin
 * @property {'positions'|'sessions'} basis - 何から組み立てたか。読んだ位置の控えか、読書のセッションの記録か
 * @property {'read'|'opened'} kind - 読んだことが分かっている履歴か、開いたことは分かるが、読み進めたかは分からない履歴か。
 *     決まりでの分け方で、手での直しでは変わらない
 * @property {boolean|null} isManga - 漫画か。セッションからの履歴は、分からないので null
 * @property {string} periodStartedAt - 期間の始まりの日時（ISO 8601）。控えからの履歴は、前の控えを取得した日時。
 *     セッションからの履歴は、その日の最初のセッションの始まり
 * @property {string} periodEndedAt - 期間の終わりの日時（ISO 8601）。控えからの履歴は、今回の控えを取得した日時。
 *     セッションからの履歴は、その日の最後のセッションの終わり
 * @property {string[]} candidateDays - 読んだ日付の候補（YYYY-MM-DD、古い順）。1 つ以上
 * @property {string|null} day - 読んだ日付。候補が 1 日に決まらなければ null
 * @property {'auto'|'manual'} daySource - 日付を、決まりで決めたか、手で決めたか。組み立てる部品が返すのは、いつも 'auto'
 * @property {number|null} fromPosition - 前の位置。分からなければ null。セッションからの履歴は、いつも null
 * @property {number|null} toPosition - 今回の位置。セッションからの履歴は null
 * @property {number|null} readingMillis - 読んだ時間（ミリ秒）。0 より大きい。控えからの履歴と、0 より大きい読んだ時間の記録が 1 つもないセッションからの履歴は null
 * @property {'reached-end'|'estimated'|'manual'|null} finished - この読書で読み終えたか。'estimated' は推定。
 *     組み立てる部品が 'manual' を返すことはない
 */

/**
 * 履歴を組み立てる材料。
 * @typedef {Object} ReadingHistorySource
 * @property {readonly import('./reading-log.js').ReadingSnapshot[]} snapshots - 位置の控え。順は問わない
 * @property {readonly import('./reading-log.js').ReadingFollowup[]} followups - 取得の後の記録。順は問わない
 * @property {ReadonlyMap<string, number>} acquiredTimes - asin から、Amazon が返した買った日時（エポックからのミリ秒）。分からない本は、入れない
 * @property {ReadonlyMap<string, {seriesId: string, volume: number}>} seriesVolumes - asin から、シリーズと巻数。シリーズに入っていない本は、入れない
 */

/**
 * 1 冊の本の、控えごとの様子。
 * @typedef {Object} BookTimeline
 * @property {(import('./reading-log.js').SnapshotBook|null)[]} books - 控えごとの、その本。位置を取得する本に入っていなければ null
 * @property {(number|null)[]} knownPositions - 控えごとの、分かっている位置。分からなければ null
 */

/**
 * 取得の時間が、前の控えと重なった控えを外す。
 * 2 台の PC の取得が重なると、始めた順と、位置を見た順が入れ替わることがあり、進んでいない本が、進んだことになるためである。
 * @param {readonly import('./reading-log.js').ReadingSnapshot[]} snapshots
 * @returns {import('./reading-log.js').ReadingSnapshot[]} 履歴の組み立てに使う控え。古い順
 */
function selectUsableSnapshots(snapshots) {
    const usable = [];
    for (const snapshot of sortByCapture(snapshots)) {
        const previous = usable.at(-1);
        if (previous === undefined || Date.parse(snapshot.fetchedAt) > Date.parse(previous.positionsReadAt)) {
            usable.push(snapshot);
        }
    }
    return usable;
}

/**
 * @param {import('./reading-log.js').ReadingSnapshot} earlier
 * @param {import('./reading-log.js').ReadingSnapshot} later
 * @returns {boolean} 2 つの控えの間が、控えが続いていると数えられる長さか
 */
function isContinuous(earlier, later) {
    return Date.parse(later.fetchedAt) - Date.parse(earlier.fetchedAt) <= CONTINUOUS_CAPTURE_GAP_MS;
}

/**
 * 1 冊の本について、控えごとに、位置が分かっているかを決める。
 *
 * 位置を取得する本に入らなかった控えは、控えが続いている間だけ、位置が変わっていないものとする。
 * 開いた本は「最近の順」の上に来て、位置を取得する本に入るので、入らなかったのなら、その間に開いていないと言えるためである。
 *
 * @param {readonly import('./reading-log.js').ReadingSnapshot[]} snapshots - 使う控え。古い順
 * @param {string} asin
 * @returns {BookTimeline}
 */
function buildBookTimeline(snapshots, asin) {
    const books = snapshots.map(snapshot => snapshot.books.find(book => book.asin === asin) ?? null);
    const knownPositions = [];
    books.forEach((book, index) => {
        if (book !== null) {
            knownPositions.push(book.position);
        } else if (index > 0 && knownPositions[index - 1] !== null && isContinuous(snapshots[index - 1], snapshots[index])) {
            knownPositions.push(knownPositions[index - 1]);
        } else {
            knownPositions.push(null);
        }
    });
    return { books, knownPositions };
}

/**
 * @template T
 * @param {readonly T[]} values
 * @param {number} beforeIndex
 * @param {function(T): boolean} matches
 * @returns {number} beforeIndex より前で、条件に合う、いちばん後ろの位置。なければ -1
 */
function findLastIndexBefore(values, beforeIndex, matches) {
    for (let index = beforeIndex - 1; index >= 0; index -= 1) {
        if (matches(values[index])) {
            return index;
        }
    }
    return -1;
}

/**
 * 本が、隣り合う 2 つの控えの間に、「最近の順」でほかの本を追い越したか。開いた本は上に来るので、追い越したのなら、その間に開いている。
 * 比べる相手は、両方の並びにある本だけにする。並びからなくなった本は、押し出されたのか、ライブラリから消したのかが分からないためである。
 * @param {string} asin
 * @param {readonly string[]} orderBefore
 * @param {readonly string[]} orderAfter
 * @returns {boolean}
 */
function hasOvertaken(asin, orderBefore, orderAfter) {
    const indexAfter = orderAfter.indexOf(asin);
    if (indexAfter === -1) {
        return false;
    }
    const indexBefore = orderBefore.indexOf(asin);
    const aboveBefore = indexBefore === -1 ? orderBefore : orderBefore.slice(0, indexBefore);
    return aboveBefore.some(other => other !== asin && orderAfter.indexOf(other) > indexAfter);
}

/**
 * 初めて位置を読めた本の、前の控えを決める。読めなかった本として持つ控えが過去にあれば、読めなかった間に開いていた分を、期間に含める。
 * @param {BookTimeline} timeline
 * @param {number} index - 初めて位置を読めた控えの位置（1 以上）
 * @returns {number} 前の控えの位置
 */
function findStartIndexOfFirstReading(timeline, index) {
    const oldestUnreadable = timeline.books.findIndex(book => book !== null);
    return oldestUnreadable === index ? index - 1 : Math.max(oldestUnreadable - 1, 0);
}

/**
 * 初めて位置を読めた本が、その間に読まれたか、開かれたかを決める。
 * @param {{asin: string, position: number, startIndex: number, index: number}} reading - 本と、今回の位置、前の控えと今回の控えの位置
 * @param {readonly import('./reading-log.js').ReadingSnapshot[]} snapshots - 使う控え。古い順
 * @param {ReadonlyMap<string, number>} acquiredTimes
 * @returns {{fromPosition: number|null}|null} 読んだなら、買ったままの位置から。開いただけなら、前の位置なし。どちらでもなければ null
 */
function classifyFirstReading({ asin, position, startIndex, index }, snapshots, acquiredTimes) {
    if (position <= UNOPENED_POSITION) {
        return null;
    }
    const acquiredTime = acquiredTimes.get(asin);
    const boughtInPeriod = acquiredTime !== undefined
        && acquiredTime > Date.parse(snapshots[startIndex].fetchedAt) && acquiredTime < Date.parse(snapshots[index].fetchedAt);
    if (boughtInPeriod) {
        return { fromPosition: UNOPENED_POSITION };
    }
    for (let later = startIndex + 1; later <= index; later += 1) {
        if (hasOvertaken(asin, snapshots[later - 1].listOrder, snapshots[later].listOrder)) {
            return { fromPosition: null };
        }
    }
    return null;
}

/**
 * 1 冊の本の、位置が進んだ（か、開いた）ことを、控えの順に拾う。日付と読了は、まだ決めない。
 * @param {string} asin
 * @param {readonly import('./reading-log.js').ReadingSnapshot[]} snapshots - 使う控え。古い順
 * @param {ReadonlyMap<string, number>} acquiredTimes
 * @returns {{asin: string, startIndex: number, index: number, fromPosition: number|null, toPosition: number, timeline: BookTimeline}[]}
 */
function collectBookProgress(asin, snapshots, acquiredTimes) {
    const timeline = buildBookTimeline(snapshots, asin);
    const hasPosition = book => book !== null && book.position !== null;
    const progress = [];
    for (let index = 1; index < snapshots.length; index += 1) {
        const book = timeline.books[index];
        if (!hasPosition(book)) {
            continue;
        }
        const lastReadIndex = findLastIndexBefore(timeline.books, index, hasPosition);
        if (lastReadIndex === -1) {
            const startIndex = findStartIndexOfFirstReading(timeline, index);
            const classified = classifyFirstReading({ asin, position: book.position, startIndex, index }, snapshots, acquiredTimes);
            if (classified !== null) {
                progress.push({ asin, startIndex, index, fromPosition: classified.fromPosition, toPosition: book.position, timeline });
            }
        } else if (book.position > timeline.books[lastReadIndex].position) {
            const startIndex = findLastIndexBefore(timeline.knownPositions, index, position => position !== null);
            progress.push({ asin, startIndex, index, fromPosition: timeline.books[lastReadIndex].position, toPosition: book.position, timeline });
        }
    }
    return progress;
}

/**
 * @param {string} day - YYYY-MM-DD
 * @param {number} count
 * @returns {string} count 日後の日付（YYYY-MM-DD）
 */
function addDays(day, count) {
    return new Date(Date.parse(`${day}T00:00:00.000Z`) + count * MILLISECONDS_PER_DAY).toISOString().slice(0, 'YYYY-MM-DD'.length);
}

/**
 * 取得した日時を、履歴の日付に数える。日付が変わってすぐの取得は、前の日の分とする。
 * @param {string} fetchedAt - ISO 8601
 * @param {function(Date): string} toLocalDay
 * @returns {string} YYYY-MM-DD
 */
function toCountedDay(fetchedAt, toLocalDay) {
    return toLocalDay(new Date(Date.parse(fetchedAt) - DAY_ROLLOVER_GRACE_MS));
}

/**
 * 前の控えから今回の控えまでの期間にかかる日付を並べる。
 * @param {string} startedAt - 前の控えを取得した日時
 * @param {string} endedAt - 今回の控えを取得した日時
 * @param {function(Date): string} toLocalDay
 * @returns {string[]} 古い順。1 つ以上
 */
function listPeriodDays(startedAt, endedAt, toLocalDay) {
    const firstDay = toLocalDay(new Date(startedAt));
    const countedLastDay = toCountedDay(endedAt, toLocalDay);
    const lastDay = countedLastDay < firstDay ? firstDay : countedLastDay;
    const days = [];
    for (let day = firstDay; day <= lastDay; day = addDays(day, 1)) {
        days.push(day);
    }
    return days;
}

/**
 * 履歴の日付として、手で選べる日付を並べる。
 *
 * 控えからの履歴は、期間のどこで読んだかが分からないので、期間にかかる日付のどれでも選べる。
 * セッションからの履歴は、日付が履歴の ID に入っていて、同じ本の隣の日の履歴と重なるので、その日だけにする。
 *
 * @param {ReadingEntry} entry
 * @param {function(Date): string} toLocalDay
 * @returns {string[]} 古い順。1 つ以上
 */
function listCorrectableDays(entry, toLocalDay) {
    return entry.basis === 'sessions' ? [...entry.candidateDays] : listPeriodDays(entry.periodStartedAt, entry.periodEndedAt, toLocalDay);
}

/**
 * 取得の後の記録にある、読書インサイトの読んだ日を、突き合わせに使う形にまとめたもの。
 * 履歴の 1 件ごとに、すべての記録を読み直さないように、組み立ての初めに 1 度だけ作る。
 * @typedef {Object} ReadDayIndex
 * @property {{countedDay: string, since: string|null}[]} coverages - 読んだ日を取得できた記録ごとの、取得の日付と、持っている範囲の始まり
 * @property {Set<string>} readDays - どれかの記録にあった、読んだ日
 */

/**
 * @param {readonly import('./reading-log.js').ReadingFollowup[]} followups
 * @param {function(Date): string} toLocalDay
 * @returns {ReadDayIndex}
 */
function buildReadDayIndex(followups, toLocalDay) {
    const allDaysRead = followups.filter(followup => followup.daysRead !== null).map(followup => followup.daysRead);
    return {
        coverages: allDaysRead.map(daysRead => ({ countedDay: toCountedDay(daysRead.fetchedAt, toLocalDay), since: daysRead.since })),
        readDays: new Set(listInsightReadDays(followups))
    };
}

/**
 * 期間にかかる日付から、読んだ日付を決める。2 日以上にかかるときは、読書インサイトの読んだ日と突き合わせる。
 * @param {readonly string[]} periodDays - 期間にかかる日付。古い順
 * @param {ReadDayIndex} readDayIndex
 * @returns {{day: string|null, candidateDays: string[]}}
 */
function decideReadingDay(periodDays, { coverages, readDays }) {
    if (periodDays.length === 1) {
        return { day: periodDays[0], candidateDays: [...periodDays] };
    }
    // 当日の分は、まだ読んだ日に入っていないことがあるので、期間が終わった後に取得した、期間の全体を持つ記録があるときだけ、突き合わせる
    const isSettled = coverages.some(({ countedDay, since }) => countedDay > periodDays.at(-1)
        && (since === null || since <= periodDays[0]));
    if (!isSettled) {
        return { day: null, candidateDays: [...periodDays] };
    }
    const matched = periodDays.filter(day => readDays.has(day));
    if (matched.length === 1) {
        return { day: matched[0], candidateDays: matched };
    }
    return { day: null, candidateDays: matched.length === 0 ? [...periodDays] : matched };
}

/**
 * 小説などの履歴が、読み終えたところまで進んだか。
 * @param {{fromPosition: number|null, toPosition: number}} progress
 * @param {number|null} endPosition - 今回の控えの、終わりの位置
 * @returns {boolean}
 */
function hasReachedEnd({ fromPosition, toPosition }, endPosition) {
    if (fromPosition === null || endPosition === null) {
        return false;
    }
    const finishedPosition = endPosition * FINISHED_POSITION_RATIO;
    return fromPosition < finishedPosition && toPosition >= finishedPosition;
}

/**
 * 漫画の位置が、進んだ後、控えが毎日続く中で、決めた日数にわたって変わらなかったか。
 * 控えの間が空いたところでは、数え直す。空いた間に、前へ戻って読み直し、同じ位置まで来ていることがあるためである。
 * @param {{index: number, toPosition: number, timeline: BookTimeline}} progress
 * @param {readonly import('./reading-log.js').ReadingSnapshot[]} snapshots - 使う控え。古い順
 * @param {function(Date): string} toLocalDay
 * @returns {boolean}
 */
function hasStoppedAfter({ index, toPosition, timeline }, snapshots, toLocalDay) {
    for (let start = index; start < snapshots.length; start += 1) {
        const book = timeline.books[start];
        if (book === null || book.position === null) {
            continue;
        }
        if (book.position !== toPosition) {
            return false;
        }
        let end = start;
        while (end + 1 < snapshots.length && timeline.knownPositions[end + 1] === toPosition && isContinuous(snapshots[end], snapshots[end + 1])) {
            end += 1;
        }
        const stoppedSince = addDays(toCountedDay(snapshots[start].fetchedAt, toLocalDay), STOPPED_DAYS_TO_ESTIMATE_FINISH);
        if (toCountedDay(snapshots[end].fetchedAt, toLocalDay) >= stoppedSince) {
            return true;
        }
    }
    return false;
}

/**
 * 漫画を読み進めた後、次にその本を読み進めるまでの間に、同じシリーズの先の巻を読み進めたか。
 * @param {ReadingEntry} entry
 * @param {readonly ReadingEntry[]} entries - 前の位置がある、すべての履歴
 * @param {ReadonlyMap<string, {seriesId: string, volume: number}>} seriesVolumes
 * @returns {boolean}
 */
function hasMovedToLaterVolume(entry, entries, seriesVolumes) {
    const own = seriesVolumes.get(entry.asin);
    if (own === undefined) {
        return false;
    }
    const endedAt = Date.parse(entry.periodEndedAt);
    const nextEndedAt = Math.min(...entries.filter(other => other.asin === entry.asin && Date.parse(other.periodEndedAt) > endedAt)
        .map(other => Date.parse(other.periodEndedAt)), Infinity);
    return entries.some(other => {
        const volume = seriesVolumes.get(other.asin);
        const otherEndedAt = Date.parse(other.periodEndedAt);
        return volume !== undefined && volume.seriesId === own.seriesId && volume.volume > own.volume
            && otherEndedAt >= endedAt && otherEndedAt < nextEndedAt;
    });
}

/**
 * 控えと、読んだ日から、読書の履歴を組み立てる。
 *
 * 2 つ目の控えから、本ごとに、前の位置と比べて、進んだ本を「読んだ」とする。1 つ目の控えからは、履歴を作らない。
 * 手での直しは、重ねない（reading-corrections.js が重ねる）。
 *
 * @param {ReadingHistorySource} source
 * @param {function(Date): string} toLocalDay - 日時を、履歴を見る PC の時刻での日付（YYYY-MM-DD）にする。日付の境目を決めるのに使う
 * @returns {ReadingEntry[]} 今回の控えの古い順。同じ控えの中では、asin の順
 */
function buildReadingHistory({ snapshots, followups, acquiredTimes, seriesVolumes }, toLocalDay) {
    const usable = selectUsableSnapshots(snapshots);
    const asins = [...new Set(usable.flatMap(snapshot => snapshot.books.map(book => book.asin)))].sort();
    const allProgress = asins.flatMap(asin => collectBookProgress(asin, usable, acquiredTimes))
        .sort((left, right) => left.index - right.index || (left.asin < right.asin ? -1 : 1));
    const readDayIndex = buildReadDayIndex(followups, toLocalDay);
    const entries = allProgress.map(progress => {
        const start = usable[progress.startIndex];
        const end = usable[progress.index];
        const book = progress.timeline.books[progress.index];
        return {
            entryId: [progress.asin, start.captureId, end.captureId].join(ENTRY_ID_SEPARATOR),
            asin: progress.asin,
            basis: 'positions',
            kind: progress.fromPosition === null ? 'opened' : 'read',
            isManga: book.isManga,
            periodStartedAt: start.fetchedAt,
            periodEndedAt: end.fetchedAt,
            ...decideReadingDay(listPeriodDays(start.fetchedAt, end.fetchedAt, toLocalDay), readDayIndex),
            daySource: 'auto',
            fromPosition: progress.fromPosition,
            toPosition: progress.toPosition,
            readingMillis: null,
            finished: hasReachedEnd(progress, book.endPosition) ? 'reached-end' : null
        };
    });
    const progressed = entries.filter(entry => entry.kind === 'read');
    return entries.map((entry, entryIndex) => {
        const isEstimated = entry.isManga && entry.kind === 'read'
            && (hasStoppedAfter(allProgress[entryIndex], usable, toLocalDay) || hasMovedToLaterVolume(entry, progressed, seriesVolumes));
        return isEstimated ? { ...entry, finished: 'estimated' } : entry;
    });
}

/**
 * 取得の後の記録にある、読書インサイトの読んだ日を、まとめて返す。
 * @param {readonly import('./reading-log.js').ReadingFollowup[]} followups
 * @returns {string[]} どれかの記録にあった、読んだ日（YYYY-MM-DD）。重なりはなく、古い順
 */
function listInsightReadDays(followups) {
    const days = followups.filter(followup => followup.daysRead !== null).flatMap(followup => followup.daysRead.days);
    return [...new Set(days)].sort();
}

/**
 * 履歴の ID から、本の ID を取り出す。当てはまらなくなって、ID と直しだけが残ったものの、本を知るのに使う。
 * @param {string} entryId - 履歴の ID（控えからの履歴のものでも、セッションからの履歴のものでもよい）
 * @returns {string} 本の asin
 */
function readBookIdOfEntryId(entryId) {
    return entryId.split(ENTRY_ID_SEPARATOR)[0];
}

export {
    buildReadingHistory, listCorrectableDays, listPeriodDays, listInsightReadDays, readBookIdOfEntryId, addDays,
    ENTRY_ID_SEPARATOR, STOPPED_DAYS_TO_ESTIMATE_FINISH, FINISHED_POSITION_RATIO
};
