import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { InvalidReadingFetchStatusError } from '../js/domain/errors.js';
import {
    createFailedReadingFetchStatus, createSucceededReadingFetchStatus, parseReadingFetchStatus
} from '../js/domain/reading-fetch-status.js';

const ATTEMPTED_AT = new Date('2026-12-30T15:30:02.000Z');
const SUCCEEDED = createSucceededReadingFetchStatus({ attemptedAt: ATTEMPTED_AT, captureId: '3f9a1c2e', bookCount: 2 }, ['知らせ']);
const FAILED = createFailedReadingFetchStatus(ATTEMPTED_AT, 'サインインの期限が切れています', []);

describe('読んだ位置の取得の記録', () => {
    test('成功の記録は、取得の ID と、位置を読めた冊数と、知らせを持つ', () => {
        assert.deepEqual(SUCCEEDED, {
            attemptedAt: '2026-12-30T15:30:02.000Z', captureId: '3f9a1c2e', succeeded: true, bookCount: 2, errorMessage: null, notices: ['知らせ']
        });
    });

    test('失敗の記録は、理由を持ち、取得の ID と冊数を持たない', () => {
        assert.deepEqual(FAILED, {
            attemptedAt: '2026-12-30T15:30:02.000Z', captureId: null, succeeded: false, bookCount: null,
            errorMessage: 'サインインの期限が切れています', notices: []
        });
    });

    for (const status of [SUCCEEDED, FAILED]) {
        test(`書き出した記録（succeeded: ${status.succeeded}）を JSON にして読むと、元に戻る`, () => {
            assert.deepEqual(parseReadingFetchStatus(JSON.parse(JSON.stringify(status))), status);
        });
    }

    for (const [description, broken] of [
        ['オブジェクトでない', []],
        ['日時が読めない', { ...FAILED, attemptedAt: 'きのう' }],
        ['知らせが配列でない', { ...FAILED, notices: null }],
        ['成功なのに取得の ID がない', { ...SUCCEEDED, captureId: null }],
        ['失敗なのに理由がない', { ...FAILED, errorMessage: null }]
    ]) {
        test(`${description}記録は、InvalidReadingFetchStatusError で断る`, () => {
            assert.throws(() => parseReadingFetchStatus(broken), InvalidReadingFetchStatusError);
        });
    }
});
