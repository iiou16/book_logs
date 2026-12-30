// 読んだ位置の取得の失敗を、アプリの外（Slack）へ知らせるための控えの形と、何を送るかの決まり。
// 取得の結果の記録は取得のたびに書き換わるので、「起きたこと」と「送れたこと」を、この控えに分けて持つ
import { InvalidReadingFetchNotifyStateError } from './errors.js';
import { isPlainObject } from './plain-object.js';

/**
 * 失敗が続いている間、次の知らせを送るまでに空ける時間（ミリ秒）。
 * 24 時間にすると、毎日同じ時刻の取得が、前の回より数秒早く終わっただけで、知らせが 1 日飛ぶ
 */
const REMINDER_INTERVAL_MS = 23 * 60 * 60 * 1000;

/**
 * 今、続いている失敗。
 * @typedef {Object} OngoingFailure
 * @property {string} startedAt - 失敗が始まった取得の日時（ISO 8601）
 * @property {string} latestReason - いちばん新しい失敗の理由
 * @property {boolean} startNotified - 失敗が始まったことを、送れたか
 * @property {string|null} lastNotifiedAt - この失敗について、最後に送れた日時。まだなら null
 */

/**
 * 失敗が直ったことの、まだ送れていない知らせ。
 * @typedef {Object} PendingRecovery
 * @property {string} failureStartedAt - 失敗が始まった取得の日時
 * @property {string} failureReason - 直る前の、いちばん新しい失敗の理由
 * @property {boolean} failureWasNotified - 失敗が始まったことを、送れていたか。送れていなければ、直った知らせに、失敗のことも入れる
 * @property {string} recoveredAt - 直った取得の日時
 */

/**
 * @typedef {Object} ReadingFetchNotifyState
 * @property {string|null} lastProcessedAttemptedAt - この控えに足した、いちばん新しい取得の結果の日時。まだなければ null
 * @property {OngoingFailure|null} failure - 今、続いている失敗。なければ null
 * @property {PendingRecovery[]} pendingRecoveries - まだ送れていない、直った知らせ。起きた順
 */

/**
 * @typedef {Object} ReadingFetchNotification
 * @property {'started'|'continuing'|'recovered'} kind
 * @property {string} text - 送る文。本の題名や asin は入れない
 */

/**
 * まだ何も起きていない控えを作る。
 * @returns {ReadingFetchNotifyState}
 */
function createEmptyNotifyState() {
    return { lastProcessedAttemptedAt: null, failure: null, pendingRecoveries: [] };
}

/**
 * @param {*} value
 * @returns {boolean} 日時として読める文字列か
 */
function isDateTimeText(value) {
    return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

/**
 * JSON として読んだ控えを、形を確かめて返す。
 * @param {*} value - JSON として読んだ、控えのファイルの中身
 * @returns {ReadingFetchNotifyState}
 * @throws {InvalidReadingFetchNotifyStateError} 項目の形が違うとき
 */
function parseNotifyState(value) {
    if (!isPlainObject(value) || !Array.isArray(value.pendingRecoveries)) {
        throw new InvalidReadingFetchNotifyStateError('知らせの控えの形が正しくありません');
    }
    const { lastProcessedAttemptedAt, failure, pendingRecoveries } = value;
    if (lastProcessedAttemptedAt !== null && !isDateTimeText(lastProcessedAttemptedAt)) {
        throw new InvalidReadingFetchNotifyStateError('知らせの控えの lastProcessedAttemptedAt が日時ではありません');
    }
    const isFailureValid = failure === null || (
        isPlainObject(failure) && isDateTimeText(failure.startedAt) && typeof failure.latestReason === 'string'
        && typeof failure.startNotified === 'boolean' && (failure.lastNotifiedAt === null || isDateTimeText(failure.lastNotifiedAt))
    );
    const areRecoveriesValid = pendingRecoveries.every(recovery => isPlainObject(recovery)
        && isDateTimeText(recovery.failureStartedAt) && typeof recovery.failureReason === 'string'
        && typeof recovery.failureWasNotified === 'boolean' && isDateTimeText(recovery.recoveredAt));
    if (!isFailureValid || !areRecoveriesValid) {
        throw new InvalidReadingFetchNotifyStateError('知らせの控えの failure か pendingRecoveries が正しくありません');
    }
    return {
        lastProcessedAttemptedAt,
        failure: failure === null ? null : {
            startedAt: failure.startedAt, latestReason: failure.latestReason,
            startNotified: failure.startNotified, lastNotifiedAt: failure.lastNotifiedAt
        },
        pendingRecoveries: pendingRecoveries.map(recovery => ({
            failureStartedAt: recovery.failureStartedAt, failureReason: recovery.failureReason,
            failureWasNotified: recovery.failureWasNotified, recoveredAt: recovery.recoveredAt
        }))
    };
}

/**
 * 取得の結果を、控えに足す。同じ結果を 2 度渡しても、1 度しか足さない。
 * @param {ReadingFetchNotifyState} state
 * @param {import('./reading-fetch-status.js').ReadingFetchStatus} status - 取得の結果の記録
 * @returns {ReadingFetchNotifyState} 新しい控え。もう足してある結果なら、state をそのまま返す（呼び出し元は、同じオブジェクトかどうかで、書き直すかを決めてよい）
 */
function incorporateFetchResult(state, status) {
    if (status.attemptedAt === state.lastProcessedAttemptedAt) {
        return state;
    }
    const processed = { ...state, lastProcessedAttemptedAt: status.attemptedAt };
    if (!status.succeeded) {
        const failure = state.failure === null
            ? { startedAt: status.attemptedAt, latestReason: status.errorMessage, startNotified: false, lastNotifiedAt: null }
            : { ...state.failure, latestReason: status.errorMessage };
        return { ...processed, failure };
    }
    if (state.failure === null) {
        return processed;
    }
    const recovery = {
        failureStartedAt: state.failure.startedAt, failureReason: state.failure.latestReason,
        failureWasNotified: state.failure.startNotified, recoveredAt: status.attemptedAt
    };
    return { ...processed, failure: null, pendingRecoveries: [...state.pendingRecoveries, recovery] };
}

/**
 * 次に送る知らせを決める。送れたら markNotificationDelivered で控えを進め、もう 1 度呼ぶ。
 *
 * 直った知らせを、起きた順に先に送る。その後、続いている失敗があれば、始まったことをまだ送れていないなら「始まった」を、
 * 送れていて、最後に送れてから REMINDER_INTERVAL_MS たっているなら「続いている」を送る。
 * 取得が成功している間は、何も送らない。
 *
 * @param {ReadingFetchNotifyState} state - 今回の取得の結果を足した後の控え
 * @param {Date} now - 今の時刻
 * @returns {ReadingFetchNotification|null} 送るものがなければ null
 */
function findNextNotificationOrNull(state, now) {
    const [recovery] = state.pendingRecoveries;
    if (recovery !== undefined) {
        const text = recovery.failureWasNotified
            ? `✅ Kindle の読んだ位置の取得が直りました（${recovery.recoveredAt}）。失敗していた期間の始まり: ${recovery.failureStartedAt}`
            : `✅ Kindle の読んだ位置の取得が、失敗した後に直りました（${recovery.recoveredAt}）。`
                + `失敗が始まった日時: ${recovery.failureStartedAt}。理由: ${recovery.failureReason}`;
        return { kind: 'recovered', text };
    }
    const { failure } = state;
    if (failure === null) {
        return null;
    }
    if (!failure.startNotified) {
        return { kind: 'started', text: `❌ Kindle の読んだ位置の取得に失敗しました（${failure.startedAt}）。理由: ${failure.latestReason}` };
    }
    if (now.getTime() - Date.parse(failure.lastNotifiedAt) < REMINDER_INTERVAL_MS) {
        return null;
    }
    return {
        kind: 'continuing',
        text: `❌ Kindle の読んだ位置の取得が、失敗したままです（始まり: ${failure.startedAt}）。いちばん新しい理由: ${failure.latestReason}`
    };
}

/**
 * 知らせを送れたことを、控えに足す。
 * @param {ReadingFetchNotifyState} state - findNextNotificationOrNull に渡した控え
 * @param {ReadingFetchNotification} notification - findNextNotificationOrNull が返し、送れた知らせ
 * @param {Date} deliveredAt - 送れた時刻
 * @returns {ReadingFetchNotifyState} 新しい控え
 * @throws {InvalidReadingFetchNotifyStateError} 続いている失敗がない控えに、失敗の知らせ（始まった、続いている）を渡したとき
 */
function markNotificationDelivered(state, notification, deliveredAt) {
    if (notification.kind === 'recovered') {
        return { ...state, pendingRecoveries: state.pendingRecoveries.slice(1) };
    }
    if (state.failure === null) {
        throw new InvalidReadingFetchNotifyStateError('続いている失敗がない控えに、失敗の知らせを送れたことは足せません');
    }
    return { ...state, failure: { ...state.failure, startNotified: true, lastNotifiedAt: deliveredAt.toISOString() } };
}

export {
    REMINDER_INTERVAL_MS, createEmptyNotifyState, parseNotifyState, incorporateFetchResult,
    findNextNotificationOrNull, markNotificationDelivered
};
