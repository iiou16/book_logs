import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { InvalidKindleFetchStatusError } from '../js/domain/errors.js';
import {
    createFailedFetchStatus, createSucceededFetchStatus, parseKindleFetchStatus
} from '../js/domain/kindle-fetch-status.js';

const ATTEMPTED_AT = new Date('2026-12-24T04:00:00.000Z');

describe('取得の記録を作る', () => {
    test('createSucceededFetchStatus は、日時と冊数を持つ、成功の記録を返す', () => {
        assert.deepEqual(createSucceededFetchStatus(ATTEMPTED_AT, 1065), {
            attemptedAt: '2026-12-24T04:00:00.000Z', succeeded: true, bookCount: 1065, errorMessage: null
        });
    });

    test('createFailedFetchStatus は、日時と理由を持つ、失敗の記録を返す', () => {
        assert.deepEqual(createFailedFetchStatus(ATTEMPTED_AT, 'サインインの期限が切れています'), {
            attemptedAt: '2026-12-24T04:00:00.000Z', succeeded: false, bookCount: null, errorMessage: 'サインインの期限が切れています'
        });
    });
});

describe('parseKindleFetchStatus', () => {
    for (const status of [createSucceededFetchStatus(ATTEMPTED_AT, 0), createFailedFetchStatus(ATTEMPTED_AT, '理由')]) {
        test(`書き出した記録（succeeded: ${status.succeeded}）を JSON にして読むと、元に戻る`, () => {
            assert.deepEqual(parseKindleFetchStatus(JSON.parse(JSON.stringify(status))), status);
        });
    }

    const invalidValues = [
        ['オブジェクトでない', []],
        ['null', null],
        ['日時がない', { succeeded: true, bookCount: 1 }],
        ['日時として読めない', { attemptedAt: 'きのう', succeeded: true, bookCount: 1 }],
        ['成功なのに冊数がない', { attemptedAt: ATTEMPTED_AT.toISOString(), succeeded: true }],
        ['失敗なのに理由がない', { attemptedAt: ATTEMPTED_AT.toISOString(), succeeded: false }],
        ['succeeded が真偽値でない', { attemptedAt: ATTEMPTED_AT.toISOString(), succeeded: 'yes', bookCount: 1 }]
    ];
    for (const [label, value] of invalidValues) {
        test(`${label}記録は、InvalidKindleFetchStatusError を投げる`, () => {
            assert.throws(() => parseKindleFetchStatus(value), InvalidKindleFetchStatusError);
        });
    }
});
