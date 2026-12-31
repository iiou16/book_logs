// 読んだ位置の控え（snapshot）と、取得の後の記録（followup）の形と、位置を取得する本の決まり。
// 取得するスクリプトが書く。アプリから読むときも、この形を使う。どちらのファイルも、書いた後は書き換えない。
// 同じフォルダに置く、読書のセッションの記録（sessions）の形は、reading-sessions.js にある。ファイルの名前の決まりは、ここで 3 つとも受け持つ
import { InvalidReadingLogFileError } from './errors.js';
import { isPlainObject } from './plain-object.js';

/** ファイルの形の版。知らない版のファイルは読まない */
const READING_LOG_FORMAT_VERSION = 1;
/**
 * 位置の取得をやめるまでに、位置が変わっていない本が続く冊数。
 * 開いただけで読み進めなかった本が、位置が変わらないまま上に来るので、1 冊ではやめない
 */
const UNCHANGED_STREAK_TO_STOP = 3;
/** 比べる控えが 1 つもないときに、位置を取得する冊数 */
const BOOK_COUNT_WITHOUT_SNAPSHOT = 20;
/** 取得のたびに書く、読んだ日の範囲の日数。これより前の分は、全期間を書くときにだけ入る */
const DAYS_READ_WINDOW_DAYS = 100;
const MILLISECONDS_PER_SECOND = 1000;
const MILLISECONDS_PER_DAY = 24 * 60 * 60 * MILLISECONDS_PER_SECOND;
const SNAPSHOT_KIND = 'snapshot';
const FOLLOWUP_KIND = 'followup';
const FILE_NAME_PATTERN = /^(\d{8}T\d{6}Z)-([0-9a-f]{8})\.(snapshot|followup|sessions)\.json$/;
const CAPTURE_ID_PATTERN = /^[0-9a-f]{8}$/;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * @typedef {Object} SnapshotBook
 * @property {string} asin
 * @property {boolean} isManga - 漫画か。漫画は、終わりの位置を取得できない
 * @property {number|null} position - 読んだ位置。読めなかった本は null
 * @property {number|null} endPosition - 終わりの位置。取得できなかったときと、漫画は null
 */

/**
 * @typedef {Object} ReadingSnapshot
 * @property {number} formatVersion
 * @property {string} captureId - 取得の ID（8 桁の 16 進数）
 * @property {string} fetchedAt - 取得を始めた日時（ISO 8601。秒に切りそろえてある）
 * @property {string} positionsReadAt - 最後の本の位置を取り終えた日時（ISO 8601）
 * @property {string[]} listOrder - 取得の前の「最近の順」の asin。位置を取得しなかった本も入る
 * @property {SnapshotBook[]} books - 位置を取得しようとした本。listOrder の順
 */

/**
 * @typedef {Object} DaysRead
 * @property {string} fetchedAt - 読んだ日を取得した日時（ISO 8601）
 * @property {string|null} since - 範囲の始まりの日付（YYYY-MM-DD）。null は全期間
 * @property {string[]} days - 範囲の中の読んだ日（YYYY-MM-DD、古い順）
 */

/**
 * @typedef {Object} ReadingFollowup
 * @property {number} formatVersion
 * @property {string} captureId
 * @property {string} fetchedAt - 取得を始めた日時。同じ取得の控えと同じ値
 * @property {string[]|null} orderAfterFetch - 取得の後に取り直した「最近の順」。取り直せなかったときは null
 * @property {DaysRead|null} daysRead - 読んだ日。取得できなかったときは null
 */

/**
 * 日時を、秒に切りそろえる。ファイルの名前が秒までしか持たないので、中身の日時もそろえる。
 * @param {Date} date
 * @returns {Date}
 */
function truncateToSecond(date) {
    return new Date(Math.floor(date.getTime() / MILLISECONDS_PER_SECOND) * MILLISECONDS_PER_SECOND);
}

/**
 * 控えのフォルダに置くファイルの種類。控え、取得の後の記録、読書のセッションの記録。
 * @typedef {'snapshot'|'followup'|'sessions'} ReadingLogFileKind
 */

/**
 * 控えのフォルダに置くファイルの、名前を作る。
 * @param {ReadingLogFileKind} kind
 * @param {string} fetchedAt - 取得を始めた日時（ISO 8601）
 * @param {string} captureId - 取得の ID
 * @returns {string} `20261230T153002Z-3f9a1c2e.snapshot.json` の形の名前
 */
function buildReadingLogFileName(kind, fetchedAt, captureId) {
    const stamp = truncateToSecond(new Date(fetchedAt)).toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/[-:]/g, '');
    return `${stamp}-${captureId}.${kind}.json`;
}

/**
 * ファイルの名前が、控えのフォルダに置くファイルの形なら、種類を返す。
 * @param {string} fileName - フォルダを含まない名前
 * @returns {ReadingLogFileKind|null} 形に合わない名前（同期の道具が作る競合の写しなど）は null
 */
function findReadingLogFileKindOrNull(fileName) {
    const matched = FILE_NAME_PATTERN.exec(fileName);
    return matched === null ? null : /** @type {ReadingLogFileKind} */ (matched[3]);
}

/**
 * 控えのフォルダのファイルが、決められた形でないことを表す例外を作る。
 * @param {string} fileName - 例外の文の頭に出す、ファイルの名前
 * @param {string} problem - 形のどこが合わないか
 * @returns {InvalidReadingLogFileError} 投げずに返す。呼び出し元が throw する
 */
function invalidFile(fileName, problem) {
    return new InvalidReadingLogFileError(`${fileName}: ${problem}`);
}

/**
 * @param {*} value
 * @returns {boolean} 文字列の配列か
 */
function isStringArray(value) {
    return Array.isArray(value) && value.every(item => typeof item === 'string');
}

/**
 * @param {*} value
 * @returns {boolean} 日時として読める文字列か
 */
function isDateTimeText(value) {
    return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

/**
 * どの種類のファイルも持つ項目（版、取得の ID、取得を始めた日時）を確かめる。
 * @param {*} value - JSON として読んだ中身
 * @param {string} fileName - ファイルの名前。中身の取得の ID・日時と合うかを確かめる
 * @param {ReadingLogFileKind} kind
 * @throws {InvalidReadingLogFileError}
 */
function assertCaptureIdentity(value, fileName, kind) {
    if (!isPlainObject(value)) {
        throw invalidFile(fileName, '中身がオブジェクトではありません');
    }
    if (value.formatVersion !== READING_LOG_FORMAT_VERSION) {
        throw invalidFile(fileName, `知らない形の版です: ${JSON.stringify(value.formatVersion)}`);
    }
    if (typeof value.captureId !== 'string' || !CAPTURE_ID_PATTERN.test(value.captureId) || !isDateTimeText(value.fetchedAt)) {
        throw invalidFile(fileName, 'captureId か fetchedAt が正しくありません');
    }
    if (buildReadingLogFileName(kind, value.fetchedAt, value.captureId) !== fileName) {
        throw invalidFile(fileName, 'ファイルの名前と、中身の取得の ID・日時が合いません');
    }
}

/**
 * @param {*} position
 * @returns {boolean} 位置として正しい値（0 以上の整数）か
 */
function isPosition(position) {
    return Number.isInteger(position) && position >= 0;
}

/**
 * JSON として読んだ控えを、形を確かめて返す。
 * @param {*} value - JSON として読んだ、控えのファイルの中身
 * @param {string} fileName - ファイルの名前（フォルダを含まない）
 * @returns {ReadingSnapshot}
 * @throws {InvalidReadingLogFileError} 知らない版のとき、項目の形が違うとき、名前と中身の取得の ID・日時が合わないとき
 */
function parseReadingSnapshot(value, fileName) {
    assertCaptureIdentity(value, fileName, SNAPSHOT_KIND);
    if (!isDateTimeText(value.positionsReadAt) || !isStringArray(value.listOrder) || !Array.isArray(value.books)) {
        throw invalidFile(fileName, 'positionsReadAt・listOrder・books のどれかが正しくありません');
    }
    const books = value.books.map((book, index) => {
        const isValid = isPlainObject(book) && typeof book.asin === 'string' && typeof book.isManga === 'boolean'
            && (book.position === null || isPosition(book.position))
            && (book.endPosition === null || isPosition(book.endPosition));
        if (!isValid) {
            throw invalidFile(fileName, `books の ${index + 1} 番目が正しくありません`);
        }
        return { asin: book.asin, isManga: book.isManga, position: book.position, endPosition: book.endPosition };
    });
    return {
        formatVersion: READING_LOG_FORMAT_VERSION, captureId: value.captureId, fetchedAt: value.fetchedAt,
        positionsReadAt: value.positionsReadAt, listOrder: [...value.listOrder], books
    };
}

/**
 * JSON として読んだ、取得の後の記録を、形を確かめて返す。
 * @param {*} value - JSON として読んだ、取得の後の記録のファイルの中身
 * @param {string} fileName - ファイルの名前（フォルダを含まない）
 * @returns {ReadingFollowup}
 * @throws {InvalidReadingLogFileError} 知らない版のとき、項目の形が違うとき、名前と中身の取得の ID・日時が合わないとき
 */
function parseReadingFollowup(value, fileName) {
    assertCaptureIdentity(value, fileName, FOLLOWUP_KIND);
    if (value.orderAfterFetch !== null && !isStringArray(value.orderAfterFetch)) {
        throw invalidFile(fileName, 'orderAfterFetch が正しくありません');
    }
    const { daysRead } = value;
    const isDaysReadValid = daysRead === null || (
        isPlainObject(daysRead) && isDateTimeText(daysRead.fetchedAt)
        && (daysRead.since === null || (typeof daysRead.since === 'string' && DAY_PATTERN.test(daysRead.since)))
        && isStringArray(daysRead.days) && daysRead.days.every(day => DAY_PATTERN.test(day))
    );
    if (!isDaysReadValid) {
        throw invalidFile(fileName, 'daysRead が正しくありません');
    }
    return {
        formatVersion: READING_LOG_FORMAT_VERSION, captureId: value.captureId, fetchedAt: value.fetchedAt,
        orderAfterFetch: value.orderAfterFetch === null ? null : [...value.orderAfterFetch],
        daysRead: daysRead === null ? null : { fetchedAt: daysRead.fetchedAt, since: daysRead.since, days: [...daysRead.days] }
    };
}

/**
 * 控えを作る。
 * @param {{captureId: string, fetchedAt: Date, positionsReadAt: Date}} capture - 取得の ID、取得を始めた日時、位置を取り終えた日時
 * @param {readonly string[]} listOrder - 取得の前の「最近の順」の asin
 * @param {readonly SnapshotBook[]} books - 位置を取得しようとした本。listOrder の順
 * @returns {ReadingSnapshot}
 */
function createReadingSnapshot({ captureId, fetchedAt, positionsReadAt }, listOrder, books) {
    return {
        formatVersion: READING_LOG_FORMAT_VERSION, captureId, fetchedAt: truncateToSecond(fetchedAt).toISOString(),
        positionsReadAt: positionsReadAt.toISOString(), listOrder: [...listOrder], books: books.map(book => ({ ...book }))
    };
}

/**
 * 取得の後の記録を作る。
 * @param {{captureId: string, fetchedAt: Date}} capture - 同じ取得の控えと同じ、取得の ID と、取得を始めた日時
 * @param {readonly string[]|null} orderAfterFetch - 取り直した「最近の順」。取り直せなかったら null
 * @param {DaysRead|null} daysRead - 読んだ日。取得できなかったら null
 * @returns {ReadingFollowup}
 */
function createReadingFollowup({ captureId, fetchedAt }, orderAfterFetch, daysRead) {
    return {
        formatVersion: READING_LOG_FORMAT_VERSION, captureId, fetchedAt: truncateToSecond(fetchedAt).toISOString(),
        orderAfterFetch: orderAfterFetch === null ? null : [...orderAfterFetch], daysRead
    };
}

/**
 * 控えのフォルダの記録を、取得（取り込み）を始めた日時の古い順に並べる。日時が同じなら、取得の ID の順にする。
 * @template {{fetchedAt: string, captureId: string}} T
 * @param {readonly T[]} captures - 控え、取得の後の記録、読書のセッションの記録のどれか
 * @returns {T[]} 並べ替えた新しい配列
 */
function sortByCapture(captures) {
    return [...captures].sort((left, right) => Date.parse(left.fetchedAt) - Date.parse(right.fetchedAt)
        || (left.captureId < right.captureId ? -1 : Number(left.captureId > right.captureId)));
}

/**
 * 位置を取得する本を決めるのに使う、前の控えのまとめ。
 * @typedef {Object} PositionBaseline
 * @property {boolean} hasSnapshot - 読める控えが 1 つでもあるか
 * @property {Map<string, number>} latestPositions - 本（asin）ごとの、位置を読めた、いちばん新しい控えの位置
 * @property {Set<string>} unreadAsins - 前に位置を読めず、その後、まだ 1 度も位置を読めていない本
 */

/**
 * 前の控えから、位置を取得する本を決めるのに使うまとめを作る。
 * @param {readonly ReadingSnapshot[]} snapshots - この PC の中の、読めた控えのすべて。順は問わない
 * @returns {PositionBaseline}
 */
function summarizePositionBaseline(snapshots) {
    const latestPositions = new Map();
    const unreadAsins = new Set();
    for (const snapshot of sortByCapture(snapshots)) {
        for (const book of snapshot.books) {
            if (book.position === null) {
                unreadAsins.add(book.asin);
            } else {
                latestPositions.set(book.asin, book.position);
                unreadAsins.delete(book.asin);
            }
        }
    }
    return { hasSnapshot: snapshots.length > 0, latestPositions, unreadAsins };
}

/**
 * 次に位置を取得する本を決める。1 冊取得するたびに、それまでの結果を渡して呼ぶ。
 *
 * 候補の上から順に取得し、前の控えと位置が同じ本が UNCHANGED_STREAK_TO_STOP 冊続いたら、やめる。
 * 位置が変わった本、前の控えに位置のない本、読めなかった本が出たら、続いた冊数を数え直す。
 * やめた後は、その下の、上限の中にある候補のうち、前に位置を読めなかった本だけを取得する。
 * 前の控えがなければ、上から BOOK_COUNT_WITHOUT_SNAPSHOT 冊（上限のほうが小さければ、上限の冊数）を取得する。
 *
 * @param {readonly string[]} candidateAsins - 「最近の順」の asin
 * @param {readonly {asin: string, position: number|null}[]} results - これまでに取得しようとした本と、読めた位置（読めなければ null）。
 *     この関数が返した順に並んでいること
 * @param {{baseline: PositionBaseline, bookLimit: number}} rule - 前の控えのまとめと、位置を取得する冊数の上限（1 以上）
 * @returns {{nextIndex: number|null, reachedLimitWhileMoving: boolean}} nextIndex は、次に取得する本の、candidateAsins の中の番号。
 *     もう取得しないなら null。reachedLimitWhileMoving は、位置が同じ本が続く前に、上限まで進んで、やめたか
 *     （その下にも、動いた本があるかもしれない）。前の控えがなければ、いつも false
 */
function decideNextPositionFetch(candidateAsins, results, { baseline, bookLimit }) {
    const sequentialLimit = baseline.hasSnapshot ? bookLimit : Math.min(bookLimit, BOOK_COUNT_WITHOUT_SNAPSHOT);
    let index = 0;
    let unchangedStreak = 0;
    while (index < candidateAsins.length && index < sequentialLimit && unchangedStreak < UNCHANGED_STREAK_TO_STOP) {
        if (index === results.length) {
            return { nextIndex: index, reachedLimitWhileMoving: false };
        }
        const { position } = results[index];
        const isUnchanged = position !== null && baseline.latestPositions.get(candidateAsins[index]) === position;
        unchangedStreak = isUnchanged ? unchangedStreak + 1 : 0;
        index += 1;
    }
    // 受け取った並びが上限ちょうどで終わっていても、並びに入らなかった本が動いていることがあるので、上限まで進んだら知らせる
    const reachedLimitWhileMoving = baseline.hasSnapshot && index === bookLimit && unchangedStreak < UNCHANGED_STREAK_TO_STOP;
    let consumedCount = index;
    for (let below = index; below < Math.min(candidateAsins.length, bookLimit); below += 1) {
        if (baseline.unreadAsins.has(candidateAsins[below])) {
            if (consumedCount === results.length) {
                return { nextIndex: below, reachedLimitWhileMoving };
            }
            consumedCount += 1;
        }
    }
    return { nextIndex: null, reachedLimitWhileMoving };
}

/**
 * 日時の、協定世界時の日付を返す。PC の時刻の設定によらず、同じ日付で数えるためである。
 * @param {Date} date
 * @returns {string} YYYY-MM-DD
 */
function toUtcDay(date) {
    return date.toISOString().slice(0, 10);
}

/**
 * 今回の取得で書く、読んだ日の範囲の始まりを決める。
 *
 * ふつうは、取得した日の DAYS_READ_WINDOW_DAYS 日前。全期間を持つ記録が 1 つもないときと、
 * いちばん新しい読んだ日の記録が、それより前に取得したものであるときは、全期間を書く。
 * 記録の範囲の間に、どの記録にも入らない日を作らないためである。
 *
 * @param {readonly ReadingFollowup[]} followups - この PC の中の、読めた、取得の後の記録のすべて
 * @param {Date} fetchedAt - 今回、読んだ日を取得した日時
 * @returns {string|null} 範囲の始まりの日付（YYYY-MM-DD）。全期間を書くなら null
 */
function decideDaysReadSince(followups, fetchedAt) {
    const windowStart = toUtcDay(new Date(fetchedAt.getTime() - DAYS_READ_WINDOW_DAYS * MILLISECONDS_PER_DAY));
    const recorded = followups.map(followup => followup.daysRead).filter(daysRead => daysRead !== null);
    const hasFullHistory = recorded.some(daysRead => daysRead.since === null);
    const latestFetchedDay = recorded.map(daysRead => toUtcDay(new Date(daysRead.fetchedAt))).sort().at(-1);
    return hasFullHistory && latestFetchedDay !== undefined && latestFetchedDay >= windowStart ? windowStart : null;
}

/**
 * 取得の後の記録に書く、読んだ日を作る。
 * @param {readonly string[]} days - Amazon が返した、読んだ日（YYYY-MM-DD）のすべて。順は問わない
 * @param {string|null} since - decideDaysReadSince が決めた、範囲の始まり
 * @param {Date} fetchedAt - 読んだ日を取得した日時
 * @returns {DaysRead} 範囲の中の日付を、重なりを除いて、古い順に持つ
 */
function createDaysRead(days, since, fetchedAt) {
    const inRange = [...new Set(days)].filter(day => since === null || day >= since).sort();
    return { fetchedAt: fetchedAt.toISOString(), since, days: inRange };
}

export {
    BOOK_COUNT_WITHOUT_SNAPSHOT, UNCHANGED_STREAK_TO_STOP, DAYS_READ_WINDOW_DAYS, READING_LOG_FORMAT_VERSION,
    truncateToSecond, invalidFile, isDateTimeText, assertCaptureIdentity, buildReadingLogFileName, findReadingLogFileKindOrNull, parseReadingSnapshot, parseReadingFollowup,
    createReadingSnapshot, createReadingFollowup, sortByCapture, summarizePositionBaseline, decideNextPositionFetch,
    decideDaysReadSince, createDaysRead
};
