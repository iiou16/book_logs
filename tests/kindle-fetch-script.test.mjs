// Kindle の本の一覧を取得するスクリプト（scripts/kindle-fetch/）のうち、ブラウザを使わない部分を確かめるテスト
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseKindleFile } from '../js/adapters/kindle-file-parser.js';
import {
    createBrowserLaunchError, KindleBrowserLaunchError, KindleFetchArgumentError, KindleFetchRecordError,
    KindleListRejectedError, KindleResponseFormatError, KindleSignInRequiredError
} from '../scripts/kindle-fetch/errors.mjs';
import { saveFetchedBooks } from '../scripts/kindle-fetch/fetch-record.mjs';
import { writeJsonFile } from '../scripts/kindle-fetch/json-file.mjs';
import { readOptions } from '../scripts/kindle-fetch/options.mjs';
import { fetchAfterSignInIfNeeded } from '../scripts/kindle-fetch/sign-in-on-demand.mjs';
import { withTimeLimit } from '../scripts/kindle-fetch/time-limit.mjs';
import {
    BATCH_SIZE, buildOwnershipRequest, collectOwnedBooks, parseOwnershipBatch
} from '../scripts/kindle-fetch/ownership-data.mjs';

const ATTEMPTED_AT = new Date('2026-12-24T04:00:00.000Z');

/**
 * Amazon が返す形の本を作る。書き出すファイルには写さない項目（sortableTitle）も持たせる。
 * @param {number} number - 本を見分ける番号
 */
function createItem(number) {
    return {
        asin: `B${String(number).padStart(9, '0')}`,
        title: `本 ${number}`,
        authors: '著者',
        acquiredTime: 1700000000000 + number,
        readStatus: 'READ',
        productImage: `https://example.com/${number}.jpg`,
        sortableTitle: `ホン ${number}`
    };
}

/**
 * Amazon が返す形の、1 回分の応答の本文を作る。
 * @param {number} numberOfItems - 購入済みの本の総数
 * @param {Object[]} items - この応答に入れる本
 */
function createResponseText(numberOfItems, items) {
    return JSON.stringify({ GetContentOwnershipData: { numberOfItems, items } });
}

/**
 * このテストの間だけ使う、空のフォルダを作る。テストが終わったら消す。
 * @param {import('node:test').TestContext} t
 * @returns {string}
 */
function createTemporaryDir(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kindle-fetch-test-'));
    t.after(() => fs.rmSync(dir, { recursive: true }));
    return dir;
}

describe('buildOwnershipRequest', () => {
    test('購入した電子書籍を、新しく買った順に、指定した位置から 1 回分だけ問い合わせる', () => {
        const request = buildOwnershipRequest(200);

        assert.equal(request.contentType, 'Ebook');
        assert.deepEqual(request.originTypes, ['Purchase', 'Pottermore']);
        assert.deepEqual(request.fetchCriteria, {
            sortOrder: 'DESCENDING', sortIndex: 'DATE', startIndex: 200, batchSize: BATCH_SIZE, totalContentCount: -1
        });
    });
});

describe('parseOwnershipBatch', () => {
    test('本の総数と、アプリの取り込みと同じ 6 項目だけを持つ本を返す', () => {
        const batch = parseOwnershipBatch(createResponseText(321, [createItem(1)]));

        assert.equal(batch.numberOfItems, 321);
        assert.deepEqual(batch.entries, [{
            title: '本 1', authors: '著者', acquiredTime: 1700000000001, readStatus: 'READ', asin: 'B000000001',
            productImage: 'https://example.com/1.jpg'
        }]);
    });

    test('返した本を JSON にすると、アプリの Kindle のファイルの読み取りで、本として読める', () => {
        const { entries } = parseOwnershipBatch(createResponseText(1, [createItem(1)]));

        const [book] = parseKindleFile(JSON.stringify(entries));

        assert.equal(book.bookId, 'B000000001');
        assert.equal(book.title, '本 1');
    });

    test('JSON として読めない応答（サインインの画面の HTML など）は、応答の本文をメッセージに入れずに KindleResponseFormatError を投げる', () => {
        assert.throws(() => parseOwnershipBatch('SECRET-TOKEN<html>Sign in</html>'), error =>
            error instanceof KindleResponseFormatError && error.message.includes('サインイン')
                && !error.message.includes('SECRET'));
    });

    test('Amazon が失敗を返したら、返された理由をメッセージに入れずに KindleResponseFormatError を投げる', () => {
        assert.throws(() => parseOwnershipBatch(JSON.stringify({ success: false, error: 'CSRF_ERROR' })), error =>
            error instanceof KindleResponseFormatError && error.message.includes('失敗したと返しました')
                && !error.message.includes('CSRF_ERROR'));
    });

    const invalidResponses = [
        ['null', 'null'],
        ['一覧がない', '{}'],
        ['総数が数でない', JSON.stringify({ GetContentOwnershipData: { numberOfItems: '1', items: [] } })],
        ['総数が負の数の', JSON.stringify({ GetContentOwnershipData: { numberOfItems: -1, items: [] } })],
        ['本が配列でない', JSON.stringify({ GetContentOwnershipData: { numberOfItems: 1, items: {} } })]
    ];
    for (const [label, responseText] of invalidResponses) {
        test(`${label}応答は、KindleResponseFormatError を投げる`, () => {
            assert.throws(() => parseOwnershipBatch(responseText), KindleResponseFormatError);
        });
    }

    const invalidItems = [
        ['オブジェクトでない', null],
        ['asin がない', { ...createItem(1), asin: undefined }],
        ['title が文字列でない', { ...createItem(1), title: 1 }],
        ['authors がない', { ...createItem(1), authors: undefined }],
        ['acquiredTime が数でない', { ...createItem(1), acquiredTime: '2026-12-01' }]
    ];
    for (const [label, item] of invalidItems) {
        test(`${label}本があれば、KindleResponseFormatError を投げる`, () => {
            assert.throws(() => parseOwnershipBatch(createResponseText(1, [item])), KindleResponseFormatError);
        });
    }
});

describe('collectOwnedBooks', () => {
    /**
     * 決まった冊数の本を、1 回分ずつ返す問い合わせの代わりを作る。
     * @param {number} numberOfItems - 購入済みの本の総数
     */
    function createRequestStub(numberOfItems) {
        const items = Array.from({ length: numberOfItems }, (unused, index) => createItem(index));
        const startIndexes = [];
        const requestBatch = async startIndex => {
            startIndexes.push(startIndex);
            return createResponseText(numberOfItems, items.slice(startIndex, startIndex + BATCH_SIZE));
        };
        return { requestBatch, startIndexes };
    }

    test('総数に届くまで、1 回分ずつ位置をずらして問い合わせ、すべての本を順に返す', async () => {
        const { requestBatch, startIndexes } = createRequestStub(BATCH_SIZE * 2 + 5);

        const entries = await collectOwnedBooks(requestBatch, async () => {}, []);

        assert.equal(entries.length, BATCH_SIZE * 2 + 5);
        assert.equal(entries[0].asin, 'B000000000');
        assert.equal(entries.at(-1).asin, `B${String(BATCH_SIZE * 2 + 4).padStart(9, '0')}`);
        assert.deepEqual(startIndexes, [0, BATCH_SIZE, BATCH_SIZE * 2]);
    });

    test('2 回目以降の問い合わせの前にだけ、間隔を空ける', async () => {
        const stub = createRequestStub(BATCH_SIZE * 2 + 5);
        const steps = [];

        await collectOwnedBooks(async startIndex => {
            steps.push('問い合わせ');
            return stub.requestBatch(startIndex);
        }, async () => {
            steps.push('待つ');
        }, []);

        assert.deepEqual(steps, ['問い合わせ', '待つ', '問い合わせ', '待つ', '問い合わせ']);
    });

    test('総数がちょうど 1 回分なら、1 回だけ問い合わせる', async () => {
        const { requestBatch, startIndexes } = createRequestStub(BATCH_SIZE);

        await collectOwnedBooks(requestBatch, async () => {}, []);

        assert.deepEqual(startIndexes, [0]);
    });

    test('購入済みの本が 1 冊もなければ、空の配列を返す', async () => {
        const { requestBatch } = createRequestStub(0);

        assert.deepEqual(await collectOwnedBooks(requestBatch, async () => {}, []), []);
    });

    test('総数に届く前に本が返らなくなったら、途中までの一覧を返さずに KindleResponseFormatError を投げる', async () => {
        const requestBatch = async startIndex => createResponseText(
            BATCH_SIZE + 1, startIndex === 0 ? Array.from({ length: BATCH_SIZE }, (unused, index) => createItem(index)) : []
        );

        await assert.rejects(collectOwnedBooks(requestBatch, async () => {}, []), error =>
            error instanceof KindleResponseFormatError && error.message.includes('途切れ'));
    });
});

describe('collectOwnedBooks: 前に取得した一覧があるとき', () => {
    /**
     * 新しく買った順に並んだ本を、1 回分ずつ返す問い合わせの代わりを作る。
     * @param {Object[]} items - Amazon が持っている、すべての本
     */
    function createRequestStub(items) {
        const startIndexes = [];
        const requestBatch = async startIndex => {
            startIndexes.push(startIndex);
            return createResponseText(items.length, items.slice(startIndex, startIndex + BATCH_SIZE));
        };
        return { requestBatch, startIndexes };
    }

    /**
     * 番号が大きいほど新しい本を、新しく買った順に並べて作る。
     * @param {number} newestNumber - いちばん新しい本の番号
     * @param {number} count - 冊数
     */
    function createItemsFrom(newestNumber, count) {
        return Array.from({ length: count }, (unused, index) => createItem(newestNumber - index));
    }

    /**
     * 前に取得した一覧として、本を書き出すファイルの形に変える。
     * @param {Object[]} items
     */
    function toPreviousEntries(items) {
        return parseOwnershipBatch(createResponseText(items.length, items)).entries;
    }

    test('新しい本が 1 回分に収まれば、1 回だけ問い合わせ、新しい本を前の一覧の前に足して返す', async () => {
        const items = createItemsFrom(BATCH_SIZE * 3, BATCH_SIZE * 3);
        const previousEntries = toPreviousEntries(items.slice(2));
        const { requestBatch, startIndexes } = createRequestStub(items);

        const entries = await collectOwnedBooks(requestBatch, async () => {}, previousEntries);

        assert.deepEqual(startIndexes, [0]);
        assert.deepEqual(entries.map(entry => entry.asin), items.map(item => item.asin));
    });

    test('新しい本がなければ、1 回だけ問い合わせ、前の一覧をそのまま返す', async () => {
        const items = createItemsFrom(BATCH_SIZE * 3, BATCH_SIZE * 3);
        const previousEntries = toPreviousEntries(items);
        const { requestBatch, startIndexes } = createRequestStub(items);

        const entries = await collectOwnedBooks(requestBatch, async () => {}, previousEntries);

        assert.deepEqual(startIndexes, [0]);
        assert.deepEqual(entries, previousEntries);
    });

    test('新しい本が 1 回分を超えていれば、総数が合うまで問い合わせを続ける', async () => {
        const items = createItemsFrom(BATCH_SIZE * 3, BATCH_SIZE * 3);
        const previousEntries = toPreviousEntries(items.slice(BATCH_SIZE + 5));
        const { requestBatch, startIndexes } = createRequestStub(items);

        const entries = await collectOwnedBooks(requestBatch, async () => {}, previousEntries);

        assert.deepEqual(startIndexes, [0, BATCH_SIZE]);
        assert.deepEqual(entries.map(entry => entry.asin), items.map(item => item.asin));
    });

    test('前の一覧に、Amazon からなくなった本があれば、総数が合わないので、すべてを問い合わせて、その本のない一覧を返す', async () => {
        const items = createItemsFrom(BATCH_SIZE * 2, BATCH_SIZE * 2);
        const removedItem = createItem(BATCH_SIZE * 5);
        const previousEntries = toPreviousEntries([removedItem, ...items]);
        const { requestBatch, startIndexes } = createRequestStub(items);

        const entries = await collectOwnedBooks(requestBatch, async () => {}, previousEntries);

        assert.deepEqual(startIndexes, [0, BATCH_SIZE]);
        assert.deepEqual(entries.map(entry => entry.asin), items.map(item => item.asin));
    });

    test('前の一覧に古い本が欠けていれば、総数が合わないので、すべてを問い合わせて、欠けのない一覧を返す', async () => {
        const items = createItemsFrom(BATCH_SIZE * 2, BATCH_SIZE * 2);
        const previousEntries = toPreviousEntries(items.slice(0, BATCH_SIZE + 50));
        const { requestBatch, startIndexes } = createRequestStub(items);

        const entries = await collectOwnedBooks(requestBatch, async () => {}, previousEntries);

        assert.deepEqual(startIndexes, [0, BATCH_SIZE]);
        assert.deepEqual(entries.map(entry => entry.asin), items.map(item => item.asin));
    });

    test('前の一覧の途中が欠けていれば、総数が合っても、すべてを問い合わせて、新しく買った順の一覧を返す', async () => {
        const items = createItemsFrom(BATCH_SIZE * 2, BATCH_SIZE * 2);
        const previousEntries = toPreviousEntries([...items.slice(0, 10), ...items.slice(20)]);
        const { requestBatch, startIndexes } = createRequestStub(items);

        const entries = await collectOwnedBooks(requestBatch, async () => {}, previousEntries);

        assert.deepEqual(startIndexes, [0, BATCH_SIZE]);
        assert.deepEqual(entries.map(entry => entry.asin), items.map(item => item.asin));
    });

    test('前の一覧の本の項目は、Amazon の側で変わっていても、前のまま返す', async () => {
        const items = createItemsFrom(3, 3);
        const previousEntries = toPreviousEntries(items.slice(1)).map(entry => ({ ...entry, readStatus: 'UNREAD' }));
        const { requestBatch } = createRequestStub(items);

        const entries = await collectOwnedBooks(requestBatch, async () => {}, previousEntries);

        assert.deepEqual(entries.map(entry => entry.readStatus), ['READ', 'UNREAD', 'UNREAD']);
    });
});

describe('writeJsonFile', () => {
    test('フォルダがなければ作って、値を JSON で書き出す', t => {
        const filePath = path.join(createTemporaryDir(t), 'nested', 'kindle.json');

        writeJsonFile(filePath, [{ asin: 'B000000001' }]);

        assert.deepEqual(JSON.parse(fs.readFileSync(filePath, 'utf8')), [{ asin: 'B000000001' }]);
    });

    test('すでにあるファイルを置き換え、書き出しに使った別名のファイルを残さない', t => {
        const dir = createTemporaryDir(t);
        const filePath = path.join(dir, 'kindle.json');
        fs.writeFileSync(filePath, '["前の中身"]');

        writeJsonFile(filePath, ['新しい中身']);

        assert.deepEqual(JSON.parse(fs.readFileSync(filePath, 'utf8')), ['新しい中身']);
        assert.deepEqual(fs.readdirSync(dir), ['kindle.json']);
    });

    test('置き換える前から開いていた読み手には、前の中身がそのまま見える（書きかけの中身を見せない）', t => {
        const filePath = path.join(createTemporaryDir(t), 'kindle.json');
        fs.writeFileSync(filePath, '["前の中身"]');
        const openedBeforeWrite = fs.openSync(filePath, 'r');
        t.after(() => fs.closeSync(openedBeforeWrite));

        writeJsonFile(filePath, ['新しい中身']);

        assert.equal(fs.readFileSync(openedBeforeWrite, 'utf8'), '["前の中身"]');
    });

    test('置き換えられなかったら、書き出しに使った別名のファイルを残さない', t => {
        const dir = createTemporaryDir(t);
        fs.mkdirSync(path.join(dir, 'kindle.json'));

        assert.throws(() => writeJsonFile(path.join(dir, 'kindle.json'), []));

        assert.deepEqual(fs.readdirSync(dir), ['kindle.json']);
    });

    test('書き出す先が、相対パスで書かれたリンクでも、リンクの先に書き出す', t => {
        const dir = createTemporaryDir(t);
        fs.mkdirSync(path.join(dir, 'store'));
        fs.mkdirSync(path.join(dir, 'data'));
        const linkPath = path.join(dir, 'data', 'kindle.json');
        fs.symlinkSync(path.join('..', 'store', 'kindle.json'), linkPath);

        writeJsonFile(linkPath, ['新しい中身']);

        assert.equal(fs.lstatSync(linkPath).isSymbolicLink(), true);
        assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'store', 'kindle.json'), 'utf8')), ['新しい中身']);
    });

    for (const [label, createsTarget] of [['すでにあるファイル', true], ['まだないファイル', false]]) {
        test(`書き出す先が${label}へのリンクなら、リンクを残して、リンクの先に書き出す`, t => {
            const dir = createTemporaryDir(t);
            const targetPath = path.join(dir, 'store', 'kindle.json');
            const linkPath = path.join(dir, 'kindle.json');
            fs.mkdirSync(path.dirname(targetPath));
            if (createsTarget) {
                fs.writeFileSync(targetPath, '["前の中身"]');
            }
            fs.symlinkSync(targetPath, linkPath);

            writeJsonFile(linkPath, ['新しい中身']);

            assert.equal(fs.lstatSync(linkPath).isSymbolicLink(), true);
            assert.deepEqual(JSON.parse(fs.readFileSync(targetPath, 'utf8')), ['新しい中身']);
        });
    }
});

describe('saveFetchedBooks', () => {
    /**
     * 本の一覧と記録を書き出す先を、このテストだけのフォルダに作る。
     * @param {import('node:test').TestContext} t
     */
    function createFiles(t) {
        const dir = createTemporaryDir(t);
        return { booksFile: path.join(dir, 'kindle.json'), statusFile: path.join(dir, 'kindle-fetch-status.json') };
    }

    test('取得した本を書き出し、成功と冊数を記録して、冊数を返す', async t => {
        const files = createFiles(t);
        const { entries } = parseOwnershipBatch(createResponseText(2, [createItem(1), createItem(2)]));

        const saved = await saveFetchedBooks(files, async () => ({ entries, notices: [] }), ATTEMPTED_AT);

        assert.deepEqual(saved, { bookCount: 2, notices: [] });
        assert.deepEqual(JSON.parse(fs.readFileSync(files.booksFile, 'utf8')), entries);
        assert.deepEqual(JSON.parse(fs.readFileSync(files.statusFile, 'utf8')), {
            attemptedAt: '2026-12-24T04:00:00.000Z', succeeded: true, bookCount: 2, errorMessage: null, notices: []
        });
    });

    test('取得の中でできなかったことの知らせを、成功の記録に書いて、返す（R-決まり-8）', async t => {
        const files = createFiles(t);
        const { entries } = parseOwnershipBatch(createResponseText(1, [createItem(1)]));

        const saved = await saveFetchedBooks(files, async () => ({ entries, notices: ['値を受け取れませんでした'] }), ATTEMPTED_AT);

        assert.deepEqual(saved.notices, ['値を受け取れませんでした']);
        const status = JSON.parse(fs.readFileSync(files.statusFile, 'utf8'));
        assert.equal(status.succeeded, true);
        assert.deepEqual(status.notices, ['値を受け取れませんでした']);
    });

    test('取得に失敗したら、理由の 1 行目を記録し、前の一覧を残して、元の例外を投げる', async t => {
        const files = createFiles(t);
        fs.writeFileSync(files.booksFile, '["前の一覧"]');
        const failure = new Error('サインインの期限が切れています\nCall log:\n  - navigating');

        await assert.rejects(saveFetchedBooks(files, async () => {
            throw failure;
        }, ATTEMPTED_AT), error => error === failure);

        assert.equal(fs.readFileSync(files.booksFile, 'utf8'), '["前の一覧"]');
        assert.deepEqual(JSON.parse(fs.readFileSync(files.statusFile, 'utf8')), {
            attemptedAt: '2026-12-24T04:00:00.000Z', succeeded: false, bookCount: null,
            errorMessage: 'サインインの期限が切れています', notices: []
        });
    });

    test('前に書き出した一覧の本を、取得する関数に渡す', async t => {
        const files = createFiles(t);
        const { entries } = parseOwnershipBatch(createResponseText(2, [createItem(1), createItem(2)]));
        fs.writeFileSync(files.booksFile, JSON.stringify(entries));
        const received = [];

        await saveFetchedBooks(files, async previousEntries => {
            received.push(previousEntries);
            return { entries: previousEntries, notices: [] };
        }, ATTEMPTED_AT);

        assert.deepEqual(received, [entries]);
    });

    const unusablePreviousFiles = [
        ['ない', null], ['JSON として読めない', '{"壊れた": '], ['配列でない', '{}'], ['asin のない本を含む', '[{"title":"本"}]']
    ];
    for (const [label, previousText] of unusablePreviousFiles) {
        test(`前の一覧が${label}ときは、取得する関数に空の配列を渡す（すべてを取得し直す）`, async t => {
            const files = createFiles(t);
            if (previousText !== null) {
                fs.writeFileSync(files.booksFile, previousText);
            }
            const received = [];

            await saveFetchedBooks(files, async previousEntries => {
                received.push(previousEntries);
                return { entries: parseOwnershipBatch(createResponseText(1, [createItem(1)])).entries, notices: [] };
            }, ATTEMPTED_AT);

            assert.deepEqual(received, [[]]);
        });
    }

    test('一覧を書き出せなかったら、失敗として記録する', async t => {
        const files = createFiles(t);
        fs.mkdirSync(files.booksFile);
        const { entries } = parseOwnershipBatch(createResponseText(1, [createItem(1)]));

        await assert.rejects(saveFetchedBooks(files, async () => ({ entries, notices: [] }), ATTEMPTED_AT));

        assert.equal(JSON.parse(fs.readFileSync(files.statusFile, 'utf8')).succeeded, false);
    });

    test('前の一覧に本があるのに 0 冊が返ったら、前の一覧を残し、失敗として記録して、KindleListRejectedError を投げる', async t => {
        const files = createFiles(t);
        fs.writeFileSync(files.booksFile, '[{"asin":"B000000001"},{"asin":"B000000002"}]');

        await assert.rejects(saveFetchedBooks(files, async () => ({ entries: [], notices: [] }), ATTEMPTED_AT), error =>
            error instanceof KindleListRejectedError && error.message.includes('2 冊'));

        assert.equal(fs.readFileSync(files.booksFile, 'utf8'), '[{"asin":"B000000001"},{"asin":"B000000002"}]');
        assert.equal(JSON.parse(fs.readFileSync(files.statusFile, 'utf8')).succeeded, false);
    });

    for (const [label, previousText] of [['空の', '[]'], ['本の配列として読めない', '{"壊れた": ']]) {
        test(`前の一覧が${label}ファイルなら、0 冊の一覧で置き換える`, async t => {
            const files = createFiles(t);
            fs.writeFileSync(files.booksFile, previousText);

            await saveFetchedBooks(files, async () => ({ entries: [], notices: [] }), ATTEMPTED_AT);

            assert.deepEqual(JSON.parse(fs.readFileSync(files.booksFile, 'utf8')), []);
        });
    }

    test('取得に失敗し、その記録も書けなかったら、両方の理由を含む KindleFetchRecordError を投げる', async t => {
        const files = createFiles(t);
        // 記録のファイルの置き場所を、フォルダではなくファイルにして、記録を書けなくする
        fs.writeFileSync(files.booksFile, '[]');
        const statusFile = path.join(files.booksFile, 'kindle-fetch-status.json');
        const failure = new Error('サインインの期限が切れています');

        await assert.rejects(saveFetchedBooks({ ...files, statusFile }, async () => {
            throw failure;
        }, ATTEMPTED_AT), error => error instanceof KindleFetchRecordError && error.cause === failure
            && error.message.includes('サインインの期限が切れています') && error.message.includes('記録も書けません'));
    });

    test('前の取得が成功していても、失敗したら失敗の記録に置き換える', async t => {
        const files = createFiles(t);
        await saveFetchedBooks(files, async () => ({ entries: [], notices: [] }), ATTEMPTED_AT);

        await assert.rejects(saveFetchedBooks(files, async () => {
            throw new Error('失敗');
        }, ATTEMPTED_AT));

        assert.equal(JSON.parse(fs.readFileSync(files.statusFile, 'utf8')).succeeded, false);
    });
});

describe('createBrowserLaunchError', () => {
    const MISSING_DISPLAY_MESSAGE = 'browserType.launchPersistentContext: Target page, context or browser has been closed\n'
        + 'Browser logs:\nLooks like you launched a headed browser without having a XServer running.\nCall log:\n  - <launching>';

    test('画面を出す起動で、画面を出す先がなければ、WSL を起動し直す対処を含み、起動の記録を含まない例外を作る', () => {
        const failure = new Error(MISSING_DISPLAY_MESSAGE);

        const error = createBrowserLaunchError(failure, false);

        assert.equal(error instanceof KindleBrowserLaunchError, true);
        assert.match(error.message, /画面を出せません/);
        assert.match(error.message, /wsl --shutdown/);
        assert.doesNotMatch(error.message, /Call log|\n/);
        assert.equal(error.cause, failure);
    });

    test('画面を出さない起動の失敗は、理由の 1 行目と、ブラウザを入れる対処を含む例外を作る', () => {
        const error = createBrowserLaunchError(new Error("Executable doesn't exist at /chrome\nCall log:\n  - x"), true);

        assert.match(error.message, /Executable doesn't exist at \/chrome/);
        assert.match(error.message, /npx playwright install chromium/);
        assert.doesNotMatch(error.message, /Call log|\n/);
    });
});

describe('readOptions', () => {
    const PATH_ARGUMENTS = ['--profile-dir', '/profile', '--books-file', '/data/kindle.json', '--status-file', '/data/status.json'];
    const REQUIRED_ARGUMENTS = [...PATH_ARGUMENTS, '--time-limit-seconds', '600'];

    test('fetch と、フォルダやファイル、制限時間の指定を読む。画面は出さない', () => {
        assert.deepEqual(readOptions(['fetch', ...REQUIRED_ARGUMENTS]), {
            command: 'fetch', profileDir: '/profile', booksFile: '/data/kindle.json', statusFile: '/data/status.json',
            timeLimitSeconds: 600, headed: false, signInIfNeeded: false
        });
    });

    test('制限時間は、タイマーの待てる長さの上限（2147483 秒）まで読む', () => {
        assert.equal(readOptions(['fetch', ...PATH_ARGUMENTS, '--time-limit-seconds', '2147483']).timeLimitSeconds, 2147483);
    });

    test('--headed を付けると、画面を出す指定になる', () => {
        assert.equal(readOptions(['fetch', '--headed', ...REQUIRED_ARGUMENTS]).headed, true);
    });

    test('--sign-in-if-needed を付けると、サインインが要るときに利用者のサインインを待つ指定になる', () => {
        assert.equal(readOptions(['fetch', '--sign-in-if-needed', ...REQUIRED_ARGUMENTS]).signInIfNeeded, true);
    });

    test('login を読む', () => {
        assert.equal(readOptions(['login', ...REQUIRED_ARGUMENTS]).command, 'login');
    });

    const invalidArguments = [
        ['login も fetch もない', REQUIRED_ARGUMENTS, 'login・fetch・fetch-reading のどれか 1 つ'],
        ['知らない言葉を指定した', ['sync', ...REQUIRED_ARGUMENTS], 'sync'],
        ['login と fetch を両方指定した', ['login', 'fetch', ...REQUIRED_ARGUMENTS], 'login・fetch・fetch-reading のどれか 1 つ'],
        ['ファイルと制限時間の指定が欠けている', ['fetch', '--profile-dir', '/profile'], '--books-file --status-file --time-limit-seconds'],
        ['制限時間が 0 だ', ['fetch', ...PATH_ARGUMENTS, '--time-limit-seconds', '0'], '--time-limit-seconds は 1 以上 2147483 以下の整数'],
        ['制限時間が整数でない', ['fetch', ...PATH_ARGUMENTS, '--time-limit-seconds', '1.5'], '--time-limit-seconds は 1 以上 2147483 以下の整数'],
        ['制限時間が数でない', ['fetch', ...PATH_ARGUMENTS, '--time-limit-seconds', '10m'], '--time-limit-seconds は 1 以上 2147483 以下の整数'],
        ['制限時間が、タイマーの待てる長さを超えている', ['fetch', ...PATH_ARGUMENTS, '--time-limit-seconds', '2147484'], '--time-limit-seconds は 1 以上 2147483 以下の整数'],
        ['login で、制限時間が整数でない', ['login', ...PATH_ARGUMENTS, '--time-limit-seconds', '10m'], '--time-limit-seconds は 1 以上 2147483 以下の整数'],
        ['知らない引数がある', ['fetch', '--unknown', ...REQUIRED_ARGUMENTS], '--unknown']
    ];
    for (const [label, argv, expectedText] of invalidArguments) {
        test(`${label}と、何が正しくないかを含む KindleFetchArgumentError を投げる`, () => {
            assert.throws(() => readOptions(argv), error =>
                error instanceof KindleFetchArgumentError && error.message.includes(expectedText));
        });
    }
});

describe('fetchAfterSignInIfNeeded', () => {
    /**
     * 決めた結果を順に返し、呼ばれた回数を数える、取得の代わりの関数を作る。
     * @param {Array<string[]|Error>} outcomes - 呼ばれるたびに、先頭から 1 つずつ使う。Error なら、それで拒否する
     */
    function createFetchOnce(outcomes) {
        const fetchOnce = async () => {
            const outcome = outcomes[fetchOnce.callCount];
            fetchOnce.callCount += 1;
            if (outcome instanceof Error) {
                throw outcome;
            }
            return outcome;
        };
        fetchOnce.callCount = 0;
        return fetchOnce;
    }

    /** 呼ばれた回数を数える、サインインを待つ代わりの関数を作る。 */
    function createWaitForUserSignIn() {
        const waitForUserSignIn = async () => {
            waitForUserSignIn.callCount += 1;
        };
        waitForUserSignIn.callCount = 0;
        return waitForUserSignIn;
    }

    test('サインイン済みなら、サインインを待たずに、1 度の取得の結果を返す', async () => {
        const fetchOnce = createFetchOnce([['B000000001']]);
        const waitForUserSignIn = createWaitForUserSignIn();

        assert.deepEqual(await fetchAfterSignInIfNeeded(fetchOnce, waitForUserSignIn), ['B000000001']);
        assert.deepEqual([fetchOnce.callCount, waitForUserSignIn.callCount], [1, 0]);
    });

    test('サインインが要ると分かったら、サインインを待ってから、もう 1 度取得して、その結果を返す（R-即時-6）', async () => {
        const fetchOnce = createFetchOnce([new KindleSignInRequiredError('サインインが要ります'), ['B000000001']]);
        const waitForUserSignIn = createWaitForUserSignIn();

        assert.deepEqual(await fetchAfterSignInIfNeeded(fetchOnce, waitForUserSignIn), ['B000000001']);
        assert.deepEqual([fetchOnce.callCount, waitForUserSignIn.callCount], [2, 1]);
    });

    test('サインインのほかの理由で取得に失敗したら、サインインを待たずに、その例外を投げる', async () => {
        const fetchOnce = createFetchOnce([new KindleResponseFormatError('画面の作りが変わりました')]);
        const waitForUserSignIn = createWaitForUserSignIn();

        await assert.rejects(fetchAfterSignInIfNeeded(fetchOnce, waitForUserSignIn), KindleResponseFormatError);
        assert.deepEqual([fetchOnce.callCount, waitForUserSignIn.callCount], [1, 0]);
    });

    test('サインインが終わらなかったら、取得をやり直さずに、その例外を投げる', async () => {
        const fetchOnce = createFetchOnce([new KindleSignInRequiredError('サインインが要ります')]);
        const signInFailure = new KindleSignInRequiredError('ウィンドウが閉じられました');

        await assert.rejects(fetchAfterSignInIfNeeded(fetchOnce, async () => {
            throw signInFailure;
        }), error => error === signInFailure);
        assert.equal(fetchOnce.callCount, 1);
    });

    test('サインインの後の取得でも、サインインが要ると分かったら、待つのを繰り返さずに、その例外を投げる', async () => {
        const fetchOnce = createFetchOnce([new KindleSignInRequiredError('1 度目'), new KindleSignInRequiredError('2 度目')]);
        const waitForUserSignIn = createWaitForUserSignIn();

        await assert.rejects(fetchAfterSignInIfNeeded(fetchOnce, waitForUserSignIn), { message: '2 度目' });
        assert.deepEqual([fetchOnce.callCount, waitForUserSignIn.callCount], [2, 1]);
    });
});

describe('withTimeLimit', () => {
    const LIMIT_MS = 1000;
    const createTimeLimitError = () => new Error('制限時間を過ぎた');

    test('制限時間のうちに処理が終われば、その結果を返す', async t => {
        t.mock.timers.enable({ apis: ['setTimeout'] });

        const result = await withTimeLimit(async () => '結果', LIMIT_MS, createTimeLimitError);

        assert.equal(result, '結果');
    });

    test('制限時間のうちに処理が失敗すれば、その例外をそのまま投げる', async t => {
        t.mock.timers.enable({ apis: ['setTimeout'] });
        const failure = new Error('取得の失敗');

        await assert.rejects(withTimeLimit(async () => { throw failure; }, LIMIT_MS, createTimeLimitError), failure);
    });

    test('制限時間を過ぎても処理が終わらなければ、渡した関数が作った例外を投げる', async t => {
        t.mock.timers.enable({ apis: ['setTimeout'] });

        const pending = withTimeLimit(() => new Promise(() => {}), LIMIT_MS, createTimeLimitError);
        t.mock.timers.tick(LIMIT_MS);

        await assert.rejects(pending, /制限時間を過ぎた/);
    });

    test('制限時間になる直前までは、待ち続ける', async t => {
        t.mock.timers.enable({ apis: ['setTimeout'] });
        let finish;

        const pending = withTimeLimit(() => new Promise(resolve => { finish = resolve; }), LIMIT_MS, createTimeLimitError);
        t.mock.timers.tick(LIMIT_MS - 1);
        finish('間に合った結果');

        assert.equal(await pending, '間に合った結果');
    });

    test('処理が終わった後は、制限時間を過ぎても、例外を作らない', async t => {
        t.mock.timers.enable({ apis: ['setTimeout'] });
        let createdCount = 0;

        await withTimeLimit(async () => '結果', LIMIT_MS, () => {
            createdCount += 1;
            return new Error('制限時間を過ぎた');
        });
        t.mock.timers.tick(LIMIT_MS);

        assert.equal(createdCount, 0);
    });
});
