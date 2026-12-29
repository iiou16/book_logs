// サーバーに Kindle の本の一覧を取得させる要求のユニットテスト
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { KindleFetchRequestError } from '../js/adapters/errors.js';
import { requestKindleFetch } from '../js/adapters/kindle-fetch-client.js';

const API_PATH = 'api/kindle-fetch';
/** サーバーが返す、取得を始めた日時 */
const STARTED_AT = '2026-12-01T04:00:00.123+00:00';

/**
 * 決まった応答を返し、受けた要求を覚えておく、fetch の代わりの関数を作る。
 * @param {number} status - 応答の状態コード
 * @param {Object} payload - 応答の本文
 */
function createFetch(status, payload) {
    const fetchFunction = async (url, init) => {
        fetchFunction.requests.push({ url, init });
        return new Response(JSON.stringify(payload), { status });
    };
    fetchFunction.requests = [];
    return fetchFunction;
}

describe('requestKindleFetch', () => {
    for (const succeeded of [true, false]) {
        test(`サーバーが succeeded: ${succeeded} を返したら、その値と、取得を始めた日時を返す（R-即時-1）`, async () => {
            const outcome = await requestKindleFetch(createFetch(200, { succeeded, startedAt: STARTED_AT }));

            assert.deepEqual(outcome, { succeeded, startedAt: new Date(STARTED_AT) });
        });
    }

    test('空のオブジェクトを JSON の本文にして、POST で送る（R-即時-5）', async () => {
        const fetchFunction = createFetch(200, { succeeded: true, startedAt: STARTED_AT });

        await requestKindleFetch(fetchFunction);

        const [{ url, init }] = fetchFunction.requests;
        assert.equal(fetchFunction.requests.length, 1);
        assert.equal(url, API_PATH);
        assert.equal(init.method, 'POST');
        assert.equal(init.headers['Content-Type'], 'application/json');
        assert.deepEqual(JSON.parse(init.body), {});
    });

    for (const [label, status, code] of [
        ['取得の途中', 409, 'kindle_fetch_in_progress'],
        ['前の取得から間隔が空いていない', 429, 'kindle_fetch_too_soon'],
        ['ほかの端末からの求め', 403, 'forbidden_remote_client'],
        ['取得のスクリプトを起動できない', 500, 'kindle_fetch_launch_error']
    ]) {
        test(`サーバーが断ったら（${label}）、サーバーの理由を持つ KindleFetchRequestError で拒否する（R-即時-3）`, async () => {
            const fetchFunction = createFetch(status, { error: { code, message: `${label}ので取得しません` } });

            await assert.rejects(requestKindleFetch(fetchFunction), error =>
                error instanceof KindleFetchRequestError && error.message === `${label}ので取得しません`);
        });
    }

    test('サーバーに届かなければ、KindleFetchRequestError で拒否する', async () => {
        const unreachableFetch = async () => {
            throw new TypeError('Failed to fetch');
        };

        await assert.rejects(requestKindleFetch(unreachableFetch), KindleFetchRequestError);
    });

    for (const [label, payload] of [
        ['succeeded がない', { startedAt: STARTED_AT }],
        ['succeeded が真偽値でない', { succeeded: 'yes', startedAt: STARTED_AT }],
        ['startedAt がない', { succeeded: true }],
        ['startedAt が文字列でない', { succeeded: true, startedAt: 1796097600123 }],
        ['startedAt が日時として読めない', { succeeded: true, startedAt: 'さっき' }]
    ]) {
        test(`サーバーの応答に${label}なら、KindleFetchRequestError で拒否する`, async () => {
            await assert.rejects(requestKindleFetch(createFetch(200, payload)), KindleFetchRequestError);
        });
    }

    test('想定していない例外は、そのまま投げる', async () => {
        const brokenFetch = async () => {
            throw new RangeError('想定していない失敗');
        };

        await assert.rejects(requestKindleFetch(brokenFetch), RangeError);
    });
});
