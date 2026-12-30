import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { InvalidKindleFetchStatusError } from '../js/domain/errors.js';
import {
    createFailedFetchStatus, createSucceededFetchStatus, isFailureRecordedSince, parseKindleFetchStatus
} from '../js/domain/kindle-fetch-status.js';

const ATTEMPTED_AT = new Date('2026-12-24T04:00:00.000Z');

describe('取得の記録を作る', () => {
    test('createSucceededFetchStatus は、日時と冊数を持つ、成功の記録を返す', () => {
        assert.deepEqual(createSucceededFetchStatus(ATTEMPTED_AT, 1065, ['知らせ']), {
            attemptedAt: '2026-12-24T04:00:00.000Z', succeeded: true, bookCount: 1065, errorMessage: null, notices: ['知らせ']
        });
    });

    test('createFailedFetchStatus は、日時と理由を持つ、失敗の記録を返す', () => {
        assert.deepEqual(createFailedFetchStatus(ATTEMPTED_AT, 'サインインの期限が切れています'), {
            attemptedAt: '2026-12-24T04:00:00.000Z', succeeded: false, bookCount: null, errorMessage: 'サインインの期限が切れています',
            notices: []
        });
    });
});

describe('parseKindleFetchStatus', () => {
    for (const status of [createSucceededFetchStatus(ATTEMPTED_AT, 0, ['知らせ']), createFailedFetchStatus(ATTEMPTED_AT, '理由')]) {
        test(`書き出した記録（succeeded: ${status.succeeded}）を JSON にして読むと、元に戻る`, () => {
            assert.deepEqual(parseKindleFetchStatus(JSON.parse(JSON.stringify(status))), status);
        });
    }

    test('知らせのない、前の形の記録は、知らせなしとして読む（R-決まり-8）', () => {
        const stored = { attemptedAt: ATTEMPTED_AT.toISOString(), succeeded: true, bookCount: 3, errorMessage: null };

        assert.deepEqual(parseKindleFetchStatus(stored).notices, []);
    });

    const invalidValues = [
        ['オブジェクトでない', []],
        ['null', null],
        ['日時がない', { succeeded: true, bookCount: 1 }],
        ['日時として読めない', { attemptedAt: 'きのう', succeeded: true, bookCount: 1 }],
        ['成功なのに冊数がない', { attemptedAt: ATTEMPTED_AT.toISOString(), succeeded: true }],
        ['失敗なのに理由がない', { attemptedAt: ATTEMPTED_AT.toISOString(), succeeded: false }],
        ['succeeded が真偽値でない', { attemptedAt: ATTEMPTED_AT.toISOString(), succeeded: 'yes', bookCount: 1 }],
        ['知らせが配列でない', { attemptedAt: ATTEMPTED_AT.toISOString(), succeeded: true, bookCount: 1, notices: '知らせ' }],
        ['知らせに文字列でないものがある', { attemptedAt: ATTEMPTED_AT.toISOString(), succeeded: true, bookCount: 1, notices: [1] }]
    ];
    for (const [label, value] of invalidValues) {
        test(`${label}記録は、InvalidKindleFetchStatusError を投げる`, () => {
            assert.throws(() => parseKindleFetchStatus(value), InvalidKindleFetchStatusError);
        });
    }
});

describe('isFailureRecordedSince', () => {
    const STARTED_AT = new Date('2026-12-29T04:00:10.500Z');
    const REASON = 'サインインの期限が切れています';

    test('取得を始めさせた後の失敗の記録なら true を返す', () => {
        const status = createFailedFetchStatus(new Date('2026-12-29T04:00:11.000Z'), REASON);

        assert.equal(isFailureRecordedSince(status, STARTED_AT), true);
    });

    test('秒より下を切り捨てて書かれた、同じ秒の失敗の記録も true を返す', () => {
        const status = createFailedFetchStatus(new Date('2026-12-29T04:00:10.000Z'), REASON);

        assert.equal(isFailureRecordedSince(status, STARTED_AT), true);
    });

    test('取得を始めさせる前の失敗の記録（前の取得の記録）なら false を返す', () => {
        const status = createFailedFetchStatus(new Date('2026-12-29T04:00:09.999Z'), REASON);

        assert.equal(isFailureRecordedSince(status, STARTED_AT), false);
    });

    test('成功の記録なら、取得を始めさせた後のものでも false を返す', () => {
        const status = createSucceededFetchStatus(new Date('2026-12-29T04:00:11.000Z'), 10, []);

        assert.equal(isFailureRecordedSince(status, STARTED_AT), false);
    });

    test('記録がなければ false を返す', () => {
        assert.equal(isFailureRecordedSince(null, STARTED_AT), false);
    });
});
