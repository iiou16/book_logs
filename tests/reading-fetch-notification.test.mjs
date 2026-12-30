import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { InvalidReadingFetchNotifyStateError } from '../js/domain/errors.js';
import {
    createEmptyNotifyState, findNextNotificationOrNull, incorporateFetchResult, markNotificationDelivered, parseNotifyState
} from '../js/domain/reading-fetch-notification.js';
import { createFailedReadingFetchStatus, createSucceededReadingFetchStatus } from '../js/domain/reading-fetch-status.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_1 = new Date('2026-12-28T15:30:00.000Z');

/**
 * @param {Date} attemptedAt
 * @param {string} reason
 */
const failed = (attemptedAt, reason = 'サインインの期限が切れています') => createFailedReadingFetchStatus(attemptedAt, reason, []);
/** @param {Date} attemptedAt */
const succeeded = attemptedAt => createSucceededReadingFetchStatus({ attemptedAt, captureId: '3f9a1c2e', bookCount: 1 }, []);
/**
 * @param {Date} date
 * @param {number} hours
 */
const hoursAfter = (date, hours) => new Date(date.getTime() + hours * HOUR_MS);

/**
 * 送れるものを、すべて送れたものとして、控えを進める。
 * @param {import('../js/domain/reading-fetch-notification.js').ReadingFetchNotifyState} state
 * @param {Date} now
 */
function deliverAll(state, now) {
    const kinds = [];
    let current = state;
    let notification = findNextNotificationOrNull(current, now);
    while (notification !== null) {
        kinds.push(notification.kind);
        current = markNotificationDelivered(current, notification, now);
        notification = findNextNotificationOrNull(current, now);
    }
    return { state: current, kinds };
}

describe('markNotificationDelivered: 続いている失敗がない控え', () => {
    test('失敗の知らせを送れたことを足そうとしたら、壊れた控えを作らずに、例外で断る', () => {
        assert.throws(
            () => markNotificationDelivered(createEmptyNotifyState(), { kind: 'started', text: '失敗が始まりました' }, new Date('2026-12-30T00:00:00.000Z')),
            InvalidReadingFetchNotifyStateError
        );
    });
});

describe('取得の失敗の知らせ', () => {
    test('取得が成功している間は、何も送らない', () => {
        let state = createEmptyNotifyState();
        for (const hours of [0, 24, 48]) {
            state = incorporateFetchResult(state, succeeded(hoursAfter(DAY_1, hours)));
            assert.equal(findNextNotificationOrNull(state, hoursAfter(DAY_1, hours)), null);
        }
    });

    test('失敗が始まったら「始まった」を 1 通送り、23 時間たつまでは送らない', () => {
        const first = deliverAll(incorporateFetchResult(createEmptyNotifyState(), failed(DAY_1)), DAY_1);
        assert.deepEqual(first.kinds, ['started']);

        const soonAfter = hoursAfter(DAY_1, 22.9);
        const second = deliverAll(incorporateFetchResult(first.state, failed(soonAfter)), soonAfter);
        assert.deepEqual(second.kinds, []);
    });

    test('失敗したまま 23 時間たったら「続いている」を送り、いちばん新しい理由を入れる', () => {
        const first = deliverAll(incorporateFetchResult(createEmptyNotifyState(), failed(DAY_1)), DAY_1);
        const nextDay = hoursAfter(DAY_1, 23.9);
        const state = incorporateFetchResult(first.state, failed(nextDay, '一覧の形が変わりました'));

        const notification = findNextNotificationOrNull(state, nextDay);

        assert.equal(notification.kind, 'continuing');
        assert.match(notification.text, /一覧の形が変わりました/);
    });

    test('失敗の後に成功したら「直った」を 1 通だけ送る', () => {
        const first = deliverAll(incorporateFetchResult(createEmptyNotifyState(), failed(DAY_1)), DAY_1);
        const nextDay = hoursAfter(DAY_1, 24);

        const second = deliverAll(incorporateFetchResult(first.state, succeeded(nextDay)), nextDay);

        assert.deepEqual(second.kinds, ['recovered']);
        assert.equal(second.state.failure, null);
    });

    test('「始まった」を送れないうちに直ったら、直った知らせに、失敗の日時と理由を入れて 1 通で送る', () => {
        const failing = incorporateFetchResult(createEmptyNotifyState(), failed(DAY_1));
        const recovered = incorporateFetchResult(failing, succeeded(hoursAfter(DAY_1, 24)));

        const notification = findNextNotificationOrNull(recovered, hoursAfter(DAY_1, 24));

        assert.equal(notification.kind, 'recovered');
        assert.match(notification.text, /サインインの期限が切れています/);
        assert.deepEqual(deliverAll(recovered, hoursAfter(DAY_1, 24)).kinds, ['recovered']);
    });

    test('送れないうちに、直って、また失敗したら、起きた順に「直った」「始まった」を送る', () => {
        let state = incorporateFetchResult(createEmptyNotifyState(), failed(DAY_1));
        state = incorporateFetchResult(state, succeeded(hoursAfter(DAY_1, 24)));
        state = incorporateFetchResult(state, failed(hoursAfter(DAY_1, 48)));

        assert.deepEqual(deliverAll(state, hoursAfter(DAY_1, 48)).kinds, ['recovered', 'started']);
    });

    test('同じ取得の結果を 2 度足しても、1 度しか足さない', () => {
        const once = incorporateFetchResult(createEmptyNotifyState(), failed(DAY_1));
        const recovered = incorporateFetchResult(once, succeeded(hoursAfter(DAY_1, 24)));

        assert.deepEqual(incorporateFetchResult(recovered, succeeded(hoursAfter(DAY_1, 24))), recovered);
    });

    test('送る文に、本の asin を入れない', () => {
        const state = incorporateFetchResult(createEmptyNotifyState(), failed(DAY_1));
        assert.doesNotMatch(findNextNotificationOrNull(state, DAY_1).text, /B0[0-9A-Z]{8}/);
    });
});

describe('parseNotifyState', () => {
    test('書き出した控えを JSON にして読むと、元に戻る', () => {
        let state = incorporateFetchResult(createEmptyNotifyState(), failed(DAY_1));
        state = incorporateFetchResult(state, succeeded(hoursAfter(DAY_1, 24)));
        state = incorporateFetchResult(state, failed(hoursAfter(DAY_1, 48)));
        assert.deepEqual(parseNotifyState(JSON.parse(JSON.stringify(state))), state);
    });

    test('形の違う控えは、InvalidReadingFetchNotifyStateError で断る', () => {
        assert.throws(() => parseNotifyState({ lastProcessedAttemptedAt: null, failure: {}, pendingRecoveries: [] }), InvalidReadingFetchNotifyStateError);
        assert.throws(() => parseNotifyState(null), InvalidReadingFetchNotifyStateError);
    });
});
