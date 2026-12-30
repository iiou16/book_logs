// 読んだ位置を取得して、控えと、取得の後の記録を書く流れ。ブラウザの操作は、受け取った部品（reader）に任せる
import {
    createDaysRead, createReadingFollowup, createReadingSnapshot, decideDaysReadSince, decideNextPositionFetch, summarizePositionBaseline
} from '../../js/domain/reading-log.js';
import {
    KindleFetchTimeLimitError, KindleRequestTimeoutError, KindleResponseFormatError, KindleSignInRequiredError,
    ReadingLogFileExistsError, ReadingLogSyncError, ReadingPositionsUnreadableError, isFileOperationError
} from './errors.mjs';
import { MAX_READING_BOOK_COUNT } from './options.mjs';
import { parseDaysRead, parseRecencyList, readPositionFromBookHtml } from './reading-data.mjs';
import {
    createCaptureId, describeError, readLocalReadingLog, recordReadingFailure, recordReadingSuccess, writeFollowup, writeSnapshot
} from './reading-record.mjs';
import { fetchAfterSignInIfNeeded } from './sign-in-on-demand.mjs';
import { withTimeLimit } from './time-limit.mjs';

/** 求めと求めの間に空ける時間（ミリ秒）。Amazon に続けて問い合わせないためである */
const REQUEST_INTERVAL_MS = 1500;
/** 1 回の求めで、Amazon の応答を待つ時間の上限（ミリ秒） */
const REQUEST_TIMEOUT_MS = 60 * 1000;
/** 取得した位置を書き出すのに、残しておく時間（ミリ秒） */
const WRITE_MARGIN_MS = 10 * 1000;
/** 保存先との写し合いに、1 回でかけてよい時間の上限（ミリ秒）。保存先が固まっても、位置の取得へ進めるようにするためである */
const MIRROR_SYNC_TIMEOUT_MS = 30 * 1000;
/** 取得の終わりの写し合いを、始めるのに要る時間（ミリ秒）。これより短い時間しか残っていなければ、次の取得に回す */
const MIRROR_SYNC_MINIMUM_MS = 1000;
/** 取得の終わりの写し合いの後に、結果の記録を書くために残しておく時間（ミリ秒） */
const FINAL_RECORD_MARGIN_MS = 2 * 1000;
const MILLISECONDS_PER_SECOND = 1000;

/** 位置を読めなかった理由の種類ごとの、知らせの文 */
const UNREADABLE_REASON_TEXTS = Object.freeze({
    missing: '読んだ位置の項目が見つかりません。本の種類に対応していないか、画面の作りが変わった可能性があります',
    'http-status': 'Amazon が、成功以外の状態を返しました',
    timeout: `Amazon が ${REQUEST_TIMEOUT_MS / MILLISECONDS_PER_SECOND} 秒たっても応答しませんでした`,
    network: 'Amazon と通信できませんでした',
    'page-failed': 'ブラウザの画面を使えなくなりました（ウィンドウが閉じられた、など）。この本と、その後の本は、問い合わせていません',
    'no-time': '制限時間までの残りが足りず、問い合わせませんでした'
});

/**
 * 画面を操作して、Kindle for Web と読書インサイトから値を受け取る部品。
 * @typedef {Object} ReadingReader
 * @property {function(): Promise<void>} openLibrary - 本の一覧を開く。サインインが要るときは KindleSignInRequiredError、
 *     画面を開けないときは KindleResponseFormatError で拒否する
 * @property {function(number): Promise<string>} requestRecencyList - 「最近の順」の応答の本文を返す。引数は、待つ時間の上限（ミリ秒）。
 *     応答がなければ KindleRequestTimeoutError、受け取れなければ KindleResponseFormatError で拒否する
 * @property {function({asin: string, isManga: boolean, timeoutMs: number}): Promise<import('./reading-page.mjs').BookHtmlResult>} requestBookHtml
 * @property {function(): Promise<*>} readDaysReadValue - 読書インサイトの画面が持つ、読んだ日の値を返す。
 *     サインインが要るときは KindleSignInRequiredError で拒否する
 */

/**
 * 取得の流れが使う、外の仕組み。
 * @typedef {Object} ReadingFetchEnvironment
 * @property {Date} attemptedAt - 取得を始めた日時
 * @property {function(): Date} now - 今の時刻を返す
 * @property {function(number): Promise<void>} wait - 指定したミリ秒だけ待つ
 * @property {function(function(ReadingReader): Promise<void>): Promise<void>} withReader - ブラウザを起動し、部品を渡して処理を行い、終わったら閉じる
 * @property {function(): Promise<void>} waitForUserSignIn - ブラウザの画面を出し、利用者がサインインを終えるまで待つ
 * @property {function(string, string|null, number): string[]} syncReadingLog - この PC の中の控えのフォルダと、保存先の写し（なければ null）を、
 *     指定したミリ秒のうちにそろえて、知らせを返す。そろえられない失敗は ReadingLogSyncError を投げる
 */

/**
 * 取得の途中の状態。流れの各段が書き換える。制限時間で打ち切られても、そこまでの結果を残すためである。
 * @typedef {Object} FetchSession
 * @property {{attemptedAt: Date, captureId: string, bookCount: number}|null} saved - 書けた控え。まだ書けていなければ null
 * @property {string[]|null} orderAfterFetch - 取り直した「最近の順」。取り直せていなければ null
 * @property {import('../../js/domain/reading-log.js').DaysRead|null} daysRead - 読んだ日。取得できていなければ null
 * @property {string[]} notices - 利用者に知らせること
 */

/**
 * 残りの時間を確かめて、待つための時計。
 * @typedef {Object} FetchClock
 * @property {function(): Date} now - 今の時刻を返す
 * @property {function(number): Promise<void>} wait - 指定したミリ秒だけ待つ
 * @property {function(): boolean} hasTimeForRequest - 求めを 1 回行って、結果を書き出すだけの時間が、制限時間までに残っているか
 */

/**
 * Amazon への求めに使う、画面の部品と時計の組。
 * @typedef {{reader: ReadingReader, clock: FetchClock}} FetchIo
 */

/**
 * 1 冊の、位置を読めなかった理由。
 * @typedef {{asin: string, reason: 'missing'|'http-status'|'timeout'|'network'|'page-failed'|'no-time', status?: number}} PositionFailure
 */

/**
 * 1 冊の本の位置を取得する。
 * @param {ReadingReader} reader
 * @param {import('./reading-data.mjs').RecencyItem} item
 * @returns {Promise<{book: import('../../js/domain/reading-log.js').SnapshotBook, failure: PositionFailure|null}>}
 */
async function fetchBookPosition(reader, item) {
    const unread = { asin: item.asin, isManga: item.isManga, position: null, endPosition: null };
    const result = await reader.requestBookHtml({ ...item, timeoutMs: REQUEST_TIMEOUT_MS });
    if (result.outcome !== 'ok') {
        return { book: unread, failure: { asin: item.asin, reason: result.outcome, status: result.status } };
    }
    const { position, endPosition } = readPositionFromBookHtml(result.html, item.isManga);
    if (position === null) {
        return { book: unread, failure: { asin: item.asin, reason: 'missing' } };
    }
    return { book: { ...unread, position, endPosition }, failure: null };
}

/**
 * 「最近の順」の上から、決まりがやめるまで、本の位置を取得する。
 * 制限時間までの残りが足りなくなるか、ブラウザの画面を使えなくなったら、取得するはずだった残りの本を、問い合わせずに、読めなかった本にする。
 * @param {FetchIo} io
 * @param {readonly import('./reading-data.mjs').RecencyItem[]} candidates - 「最近の順」の本
 * @param {{baseline: import('../../js/domain/reading-log.js').PositionBaseline, bookLimit: number}} rule
 * @returns {Promise<{books: import('../../js/domain/reading-log.js').SnapshotBook[], failures: PositionFailure[], reachedLimitWhileMoving: boolean}>}
 *     books は、位置を取得しようとした本（読めなかった本も入る）。「最近の順」の順
 */
async function collectPositions({ reader, clock }, candidates, rule) {
    const candidateAsins = candidates.map(item => item.asin);
    const books = [];
    const failures = [];
    /** @type {'no-time'|'page-failed'|null} 問い合わせをやめた理由。やめていなければ null */
    let stopReason = null;
    let decision = decideNextPositionFetch(candidateAsins, books, rule);
    while (decision.nextIndex !== null) {
        const item = candidates[decision.nextIndex];
        // 応答の遅い本が続いても、取得済みの位置を書かずに、外から止められることがないように、残りが足りなくなったら、問い合わせをやめる
        if (stopReason === null && !clock.hasTimeForRequest()) {
            stopReason = 'no-time';
        }
        if (stopReason === null) {
            await clock.wait(REQUEST_INTERVAL_MS);
            const { book, failure } = await fetchBookPosition(reader, item);
            books.push(book);
            if (failure !== null) {
                failures.push(failure);
                // 画面を使えなくなったら、後の本も受け取れないので、問い合わせをやめる
                stopReason = failure.reason === 'page-failed' ? 'page-failed' : null;
            }
        } else {
            // 控えにない本は、履歴を組み立てるときに、位置が変わっていない本として数えられるので、見ていない本は、読めなかった本として残す
            books.push({ asin: item.asin, isManga: item.isManga, position: null, endPosition: null });
            failures.push({ asin: item.asin, reason: stopReason });
        }
        decision = decideNextPositionFetch(candidateAsins, books, rule);
    }
    // 問い合わせなかった本は、動いたかどうかを見ていないので、動いた本が上限まで続いたとは数えない
    return { books, failures, reachedLimitWhileMoving: decision.reachedLimitWhileMoving && stopReason === null };
}

/**
 * 位置を読めなかった本を、理由の種類ごとにまとめる。
 * @param {readonly PositionFailure[]} failures
 * @returns {Map<string, PositionFailure[]>} 理由の種類をキーにした、読めなかった本。多い順
 */
function groupFailuresByReason(failures) {
    const groups = new Map();
    for (const failure of failures) {
        groups.set(failure.reason, [...(groups.get(failure.reason) ?? []), failure]);
    }
    return new Map([...groups].sort((left, right) => right[1].length - left[1].length));
}

/**
 * 位置を取得した結果から、利用者に知らせることを作る。
 * @param {{books: import('../../js/domain/reading-log.js').SnapshotBook[], failures: PositionFailure[], reachedLimitWhileMoving: boolean}} collected
 * @param {number} bookLimit - 位置を取得する冊数の上限
 * @returns {string[]}
 */
function describePositionNotices({ books, failures, reachedLimitWhileMoving }, bookLimit) {
    const notices = [...groupFailuresByReason(failures)].map(([reason, group]) => {
        const statuses = [...new Set(group.map(failure => failure.status).filter(status => status !== undefined))];
        const detail = statuses.length > 0 ? `（HTTP ${statuses.join('、')}）` : '';
        return `${group.length} 冊の読んだ位置を読めませんでした。${UNREADABLE_REASON_TEXTS[reason]}${detail}（asin: ${group.map(failure => failure.asin).join('、')}）`;
    });
    const withoutEnd = books.filter(book => !book.isManga && book.position !== null && book.endPosition === null);
    if (withoutEnd.length > 0) {
        notices.push(`${withoutEnd.length} 冊で、終わりの位置が見つかりませんでした（asin: ${withoutEnd.map(book => book.asin).join('、')}）。`
            + 'この本は、読み終えたかを判定できません。画面の作りが変わった可能性があります');
    }
    if (reachedLimitWhileMoving) {
        notices.push(`位置の取得が、上限の ${bookLimit} 冊まで進みました。その下にも、読み進めた本があるかもしれません。`
            + (bookLimit < MAX_READING_BOOK_COUNT
                ? `上限は、.env の KINDLE_READING_BOOK_COUNT で、${MAX_READING_BOOK_COUNT} まで増やせます`
                : `上限は、これより増やせません（1 回の問い合わせで受け取れる「最近の順」が、${MAX_READING_BOOK_COUNT} 冊までのため）`));
    }
    return notices;
}

/**
 * 位置を取得しようとした本の、どれも読めなかったときの例外を作る。理由は、いちばん多かった種類に合わせる。
 * @param {readonly PositionFailure[]} failures - 1 つ以上
 * @param {number} timeLimitSeconds - 制限時間（秒）。時間切れのときのメッセージに出す
 * @returns {Error}
 */
function createAllUnreadableError(failures, timeLimitSeconds) {
    const [[reason, group]] = groupFailuresByReason(failures);
    if (reason === 'no-time') {
        return createTimeLimitError(timeLimitSeconds);
    }
    return new ReadingPositionsUnreadableError(
        `位置を取得しようとした ${failures.length} 冊の、どれも読めませんでした。いちばん多かった理由（${group.length} 冊）: ${UNREADABLE_REASON_TEXTS[reason]}`
    );
}

/**
 * 取得が制限時間のうちに終わらなかったときの例外を作る。
 * @param {number} timeLimitSeconds
 * @returns {KindleFetchTimeLimitError}
 */
function createTimeLimitError(timeLimitSeconds) {
    return new KindleFetchTimeLimitError(
        `読んだ位置の取得が、制限時間（${timeLimitSeconds} 秒）のうちに、1 冊も位置を読めないまま終わらなかったので、打ち切りました。`
        + 'もう一度試しても同じなら、通信の状態と、Amazon にサインインできているかを確かめてください。'
        + `制限時間は、.env の KINDLE_FETCH_TIME_LIMIT_SECONDS で変えられます（読んだ位置の取得には、${(REQUEST_TIMEOUT_MS + WRITE_MARGIN_MS) / MILLISECONDS_PER_SECOND} 秒以上が要ります）`
    );
}

/**
 * 控えを書いた後の問い合わせ（「最近の順」の取り直しと、読んだ日）を行い、結果を session に入れる。
 * できなかったもの（時間が足りない、応答がない、読める形でない、サインインが要る）は、session に「なし」のまま残して、知らせを足す。
 * そのほかの例外は、そのまま投げる（呼び出し元が、知らせに変える）。
 * @param {FetchIo} io
 * @param {FetchSession} session - orderAfterFetch・daysRead・notices を書き換える
 * @param {{listOrder: string[], followups: import('../../js/domain/reading-log.js').ReadingFollowup[]}} before - 取得の前の並びと、前の取得の後の記録
 * @returns {Promise<void>}
 */
async function collectFollowup({ reader, clock }, session, before) {
    if (!clock.hasTimeForRequest()) {
        session.notices.push('制限時間までの残りが足りないので、取得の後の並びの確かめと、読んだ日の取得を行いませんでした');
        return;
    }
    await clock.wait(REQUEST_INTERVAL_MS);
    try {
        const order = parseRecencyList(await reader.requestRecencyList(REQUEST_TIMEOUT_MS)).map(item => item.asin);
        session.orderAfterFetch = order;
        if (order.join('\n') !== before.listOrder.join('\n')) {
            session.notices.push('位置を取得する前と後で、「最近の順」の並びが変わりました。取得の間に本を開いたか、位置の取得が並びを動かした可能性があります');
        }
    } catch (error) {
        if (!(error instanceof KindleRequestTimeoutError) && !(error instanceof KindleResponseFormatError)) {
            throw error;
        }
        session.notices.push(`取得の後の「最近の順」の並びを、確かめられませんでした（${describeError(error)}）`);
    }
    if (!clock.hasTimeForRequest()) {
        session.notices.push('制限時間までの残りが足りないので、読んだ日の取得を行いませんでした');
        return;
    }
    await clock.wait(REQUEST_INTERVAL_MS);
    try {
        const days = parseDaysRead(await reader.readDaysReadValue());
        const fetchedAt = clock.now();
        const since = decideDaysReadSince(before.followups, fetchedAt);
        if (since === null && days.length === 0) {
            // 全期間の読んだ日として、空の記録を残すと、次からは直近の分しか書かなくなり、古い日を取り直せなくなる
            session.notices.push('読書インサイトの画面が持つ読んだ日が、1 日もなかったので、全期間の読んだ日を記録しませんでした。次の取得で、もう 1 度取得します');
            return;
        }
        session.daysRead = createDaysRead(days, since, fetchedAt);
    } catch (error) {
        // 読んだ日のためだけに、サインインを待ってやり直すことはしない。位置の控えは、もう保存できている
        if (!(error instanceof KindleSignInRequiredError) && !(error instanceof KindleResponseFormatError)) {
            throw error;
        }
        session.notices.push(`読んだ日を取得できませんでした（${describeError(error)}）`);
    }
}

/**
 * ブラウザを 1 度起動している間に、位置を取得して控えを書き、後の問い合わせを行う。
 * @param {FetchIo} io
 * @param {{options: import('./options.mjs').KindleFetchOptions, local: ReturnType<typeof readLocalReadingLog>, attemptedAt: Date}} context
 *     引数、前の控え、取得を始めた日時
 * @param {FetchSession} session - saved・orderAfterFetch・daysRead・notices を書き換える
 * @returns {Promise<void>}
 * @throws {KindleSignInRequiredError} サインインが要るとき
 * @throws {KindleFetchTimeLimitError} 1 冊も位置を読めないうちに、制限時間までの残りが足りなくなったとき
 * @throws {ReadingPositionsUnreadableError} 位置を取得しようとした本の、どれも読めなかったとき、「最近の順」に本がないとき
 * @throws {KindleRequestTimeoutError|KindleResponseFormatError} 初めの「最近の順」を受け取れなかったとき
 * @throws {Error} 控えか、結果の記録を書けなかったとき
 */
async function captureWithReader(io, { options, local, attemptedAt }, session) {
    const { reader, clock } = io;
    if (!clock.hasTimeForRequest()) {
        throw createTimeLimitError(options.timeLimitSeconds);
    }
    await reader.openLibrary();
    await clock.wait(REQUEST_INTERVAL_MS);
    const candidates = parseRecencyList(await reader.requestRecencyList(REQUEST_TIMEOUT_MS));
    const rule = { baseline: summarizePositionBaseline(local.snapshots), bookLimit: options.readingBookCount };
    const collected = await collectPositions(io, candidates, rule);
    const bookCount = collected.books.filter(book => book.position !== null).length;
    if (bookCount === 0) {
        if (collected.failures.length === 0) {
            throw new ReadingPositionsUnreadableError('「最近の順」に、本が 1 冊もありませんでした');
        }
        throw createAllUnreadableError(collected.failures, options.timeLimitSeconds);
    }
    const capture = { captureId: createCaptureId(), fetchedAt: attemptedAt, positionsReadAt: clock.now() };
    const listOrder = candidates.map(item => item.asin);
    writeSnapshot(options.readingLogDir, createReadingSnapshot(capture, listOrder, collected.books));
    session.notices.push(...describePositionNotices(collected, options.readingBookCount));
    // 控えを書けたことは、記録を書く前に覚える。記録を書けなくても、失敗の記録にはせず、取得の後の記録と写し合いへ進むためである
    session.saved = { attemptedAt, captureId: capture.captureId, bookCount };
    // 後の問い合わせの途中で止まっても、控えを保存できたことが残るように、ここで 1 度記録する
    recordReadingSuccess(options.statusFile, session.saved, session.notices);
    await collectFollowup(io, session, { listOrder, followups: local.followups });
}

/**
 * 取得の後の記録を書き、保存先の写しとそろえ、結果の記録を書き直す。
 * @param {import('./options.mjs').KindleFetchOptions} options
 * @param {FetchSession} session - 控えを保存できた後の状態（saved が null でないこと）。notices を書き換える
 * @param {function(): string[]} syncAtEnd - 保存先の写しとそろえて、知らせを返す。そろえられない失敗は ReadingLogSyncError を投げる
 * @returns {void}
 * @throws {Error} 結果の記録を書けなかったとき。たまっていた知らせを、標準エラー出力に出してから投げる。
 *     取得の後の記録の書き出しで、ファイル操作の失敗のほかの例外が出たとき
 */
function finishCapture(options, session, syncAtEnd) {
    const { attemptedAt, captureId } = session.saved;
    try {
        writeFollowup(options.readingLogDir, createReadingFollowup({ captureId, fetchedAt: attemptedAt }, session.orderAfterFetch, session.daysRead));
    } catch (error) {
        // 位置の控えは保存できているので、成功の記録のまま、書けなかったことを知らせる
        if (!isFileOperationError(error) && !(error instanceof ReadingLogFileExistsError)) {
            throw error;
        }
        session.notices.push(`取得の後の記録を書けませんでした（${describeError(error)}）。取得の後の並びと、読んだ日は、保存されていません`);
    }
    try {
        // 保存先が見えないままのときなど、取得の初めの写し合いと同じ知らせは、重ねない
        session.notices.push(...syncAtEnd().filter(notice => !session.notices.includes(notice)));
    } catch (error) {
        // 写し合いの失敗で、ここまでにたまった知らせを、記録せずに終わらないようにする。写せなかった控えは、次の取得で写る
        if (!(error instanceof ReadingLogSyncError)) {
            throw error;
        }
        session.notices.push(`取得の終わりに、保存先へ控えを写せませんでした（${describeError(error)}）`);
    }
    try {
        recordReadingSuccess(options.statusFile, session.saved, session.notices);
    } catch (error) {
        // 記録に残せなかった知らせが、どこにも残らずに消えないように、表示してから伝える
        console.error(`⚠️ 結果の記録を書けませんでした。記録するはずだった知らせ: ${session.notices.join(' / ')}`);
        throw error;
    }
}

/**
 * 読んだ位置を取得して、控えと、取得の後の記録を書き、結果を記録する。
 *
 * 位置を取り終えたら、後の問い合わせを待たずに、控えを書く。控えを書いた後は、後の問い合わせの失敗や時間切れがあっても、
 * 失敗の記録にせず、成功の記録に知らせを足す。位置は、その日にしか取れないためである。
 *
 * @param {import('./options.mjs').KindleFetchOptions} options - fetch-reading の引数
 * @param {ReadingFetchEnvironment} environment
 * @returns {Promise<{captureId: string, bookCount: number, notices: string[]}>} 書いた控えの取得の ID、位置を読めた冊数、知らせ
 * @throws {Error} 控えを保存できなかったとき。失敗を記録してから、元の例外をそのまま投げる
 * @throws {import('./errors.mjs').KindleFetchRecordError} 控えを保存できず、その記録も書けなかったとき
 * @throws {Error} 控えは保存できたが、取得の後の記録か、結果の記録で、書き込みの失敗か、想定していない失敗があったとき
 */
async function runReadingFetch(options, environment) {
    const { attemptedAt, now, wait } = environment;
    const deadlineMs = attemptedAt.getTime() + options.timeLimitSeconds * MILLISECONDS_PER_SECOND;
    const clock = { now, wait, hasTimeForRequest: () => deadlineMs - now().getTime() >= REQUEST_TIMEOUT_MS + WRITE_MARGIN_MS };
    /** @type {FetchSession} */
    const session = { saved: null, orderAfterFetch: null, daysRead: null, notices: [] };
    const syncWithin = timeoutMs => environment.syncReadingLog(options.readingLogDir, options.readingLogMirrorDir, timeoutMs);
    try {
        session.notices.push(...syncWithin(MIRROR_SYNC_TIMEOUT_MS));
        const local = readLocalReadingLog(options.readingLogDir);
        if (local.unreadableNames.length > 0) {
            session.notices.push(`前の控えのファイルに、読めないものがあります（${local.unreadableNames.join('、')}）。ないものとして、取得を続けました`);
        }
        const fetchOnce = () => environment.withReader(reader => captureWithReader({ reader, clock }, { options, local, attemptedAt }, session));
        const fetchReading = options.signInIfNeeded ? () => fetchAfterSignInIfNeeded(fetchOnce, environment.waitForUserSignIn) : fetchOnce;
        await withTimeLimit(fetchReading, Math.max(1, deadlineMs - now().getTime()), () => createTimeLimitError(options.timeLimitSeconds));
    } catch (error) {
        if (session.saved === null) {
            // タイマーから呼ばれたときは、表示を利用者が見ていないので、どの失敗も記録してから最外層へ伝える。
            // ここまでの知らせ（保存先の写しと、読めない控え）は、失敗の理由と別に直すことなので、失敗の記録にも残す
            recordReadingFailure(options.statusFile, attemptedAt, error, session.notices);
            throw error;
        }
        // 位置の控えは保存できているので、失敗にはせず、後の処理が止まったことを、成功の記録の知らせに足す
        console.error(`⚠️ 控えを保存した後の処理が止まりました: ${error instanceof Error ? error.stack : String(error)}`);
        session.notices.push(`位置の控えを保存した後の処理が、途中で止まりました（${describeError(error)}）`);
    }
    finishCapture(options, session, () => {
        // 制限時間を過ぎると、外から止められて、成功の記録が失敗で書き換わるので、残りの時間に収まるときだけ写す
        const budgetMs = Math.min(MIRROR_SYNC_TIMEOUT_MS, deadlineMs - now().getTime() - FINAL_RECORD_MARGIN_MS);
        if (budgetMs >= MIRROR_SYNC_MINIMUM_MS) {
            return syncWithin(budgetMs);
        }
        return options.readingLogMirrorDir === null ? [] : ['制限時間までの残りが足りないので、取得の終わりに、保存先へ控えを写しませんでした。次の取得で写します'];
    });
    return { captureId: session.saved.captureId, bookCount: session.saved.bookCount, notices: session.notices };
}

export { REQUEST_INTERVAL_MS, REQUEST_TIMEOUT_MS, WRITE_MARGIN_MS, runReadingFetch };
