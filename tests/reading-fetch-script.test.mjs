// 読んだ位置を取得するスクリプト（scripts/kindle-fetch/）のうち、ブラウザを使わない部分を確かめるテスト。
// 画面の操作は、作り物の部品に差し替える。Amazon にも Slack にも通信しない
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseReadingFetchStatus } from '../js/domain/reading-fetch-status.js';
import { createReadingSnapshot, parseReadingFollowup, parseReadingSnapshot } from '../js/domain/reading-log.js';
import {
    KindleFetchArgumentError, KindleFetchTimeLimitError, KindleRequestTimeoutError, KindleResponseFormatError,
    KindleSignInRequiredError, ReadingLogFileExistsError, ReadingPositionsUnreadableError, SlackNotificationError
} from '../scripts/kindle-fetch/errors.mjs';
import { writeNewJsonFile } from '../scripts/kindle-fetch/json-file.mjs';
import { readOptions } from '../scripts/kindle-fetch/options.mjs';
import { parseDaysRead, parseRecencyList, readPositionFromBookHtml } from '../scripts/kindle-fetch/reading-data.mjs';
import { runReadingFetch } from '../scripts/kindle-fetch/reading-fetch.mjs';
import { notifyReadingFetchResult } from '../scripts/kindle-fetch/reading-fetch-notifier.mjs';
import { ReadingLogSyncError } from '../scripts/kindle-fetch/errors.mjs';
import { syncReadingLogFolders, syncReadingLogFoldersWithin } from '../scripts/kindle-fetch/reading-log-mirror.mjs';
import { sendToSlack } from '../scripts/kindle-fetch/slack-webhook.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_DAY = new Date('2026-12-29T15:30:02.000Z');
const TIME_LIMIT_SECONDS = 600;

/**
 * 小説の、本の画面の HTML を作る。位置は、スクリプトの中の文字列に、引用符を \x22 と書いて埋め込まれている。
 * @param {number} position
 * @param {number|null} endPosition - null なら、終わりの位置の項目を入れない
 */
function novelHtml(position, endPosition) {
    const end = endPosition === null ? '' : String.raw`var m = JSON.parse('{\x22endReadingPosition\x22:${endPosition},\x22token\x22:\x22secret\x22}');`;
    return String.raw`<html><script>var s = JSON.parse('{\x22mostRecentPositionRead\x22:${position}}');${end}</script></html>`;
}

/** @param {number} position */
function mangaHtml(position) {
    return `<html><script>window.customerData = {"mrpr":${position},"lprs":1};</script></html>`;
}

/**
 * このテストの間だけ使う、空のフォルダを作る。テストが終わったら消す。
 * @param {import('node:test').TestContext} t
 */
function createTemporaryDir(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reading-fetch-test-'));
    t.after(() => fs.rmSync(dir, { recursive: true }));
    return dir;
}

/**
 * 作り物の Amazon。本の並びと、本ごとの画面の HTML を持ち、受けた求めを記録する。
 * @param {{asin: string, isManga?: boolean, html?: string, result?: Object}[]} books - 「最近の順」の本。result があれば、HTML の代わりにそれを返す
 */
function createFakeAmazon(books) {
    const amazon = {
        books, isSignedIn: true, daysRead: ['2026-12-28', '2026-12-29'], bookRequests: [], recencyRequestCount: 0,
        failSecondRecencyRequest: false, daysReadError: null,
        reader: {
            openLibrary: async () => {
                if (!amazon.isSignedIn) {
                    throw new KindleSignInRequiredError('Amazon にサインインしていません');
                }
            },
            requestRecencyList: async () => {
                amazon.recencyRequestCount += 1;
                if (amazon.failSecondRecencyRequest && amazon.recencyRequestCount > 1) {
                    throw new KindleRequestTimeoutError('「最近の順」の問い合わせに、Amazon が応答しませんでした');
                }
                return JSON.stringify({ itemsList: amazon.books.map(book => ({ asin: book.asin, mangaOrComicAsin: book.isManga === true })) });
            },
            requestBookHtml: async ({ asin }) => {
                amazon.bookRequests.push(asin);
                const book = amazon.books.find(candidate => candidate.asin === asin);
                return book.result ?? { outcome: 'ok', html: book.html };
            },
            readDaysReadValue: async () => {
                if (amazon.daysReadError !== null) {
                    throw amazon.daysReadError;
                }
                return amazon.daysRead;
            }
        }
    };
    return amazon;
}

/**
 * 取得の引数と、外の仕組みを作る。
 * @param {string} root - 一時フォルダ
 * @param {ReturnType<typeof createFakeAmazon>} amazon
 * @param {{attemptedAt?: Date, mirrorDir?: string|null, bookCount?: number, signInIfNeeded?: boolean, secondsPerRequest?: number}} [settings]
 */
function createRun(root, amazon, settings = {}) {
    const attemptedAt = settings.attemptedAt ?? FIRST_DAY;
    let elapsedMs = 0;
    const options = {
        command: 'fetch-reading', profileDir: path.join(root, 'profile'), booksFile: path.join(root, 'kindle.json'),
        statusFile: path.join(root, 'reading-fetch-status.json'), timeLimitSeconds: TIME_LIMIT_SECONDS, headed: false,
        signInIfNeeded: settings.signInIfNeeded ?? false, readingLogDir: path.join(root, 'reading-log'),
        readingLogMirrorDir: settings.mirrorDir ?? null, readingBookCount: settings.bookCount ?? 50
    };
    const environment = {
        attemptedAt,
        now: () => new Date(attemptedAt.getTime() + elapsedMs),
        // 待つ代わりに、時計を進める。本 1 冊の求めにかかる時間も、ここで進める
        wait: async () => { elapsedMs += (settings.secondsPerRequest ?? 2) * 1000; },
        withReader: useReader => useReader(amazon.reader),
        // テストでは、別のプロセスを起動せずに、そのまま写し合う
        syncReadingLog: (localDir, mirrorDir) => syncReadingLogFolders(localDir, mirrorDir),
        waitForUserSignIn: async () => { amazon.isSignedIn = true; }
    };
    return { options, environment };
}

/** @param {string} dir */
function listFiles(dir) {
    return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
}

/**
 * @param {string} dir
 * @param {'snapshot'|'followup'} kind
 */
function readCaptures(dir, kind) {
    return listFiles(dir).filter(name => name.endsWith(`.${kind}.json`)).map(name => {
        const value = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
        return kind === 'snapshot' ? parseReadingSnapshot(value, name) : parseReadingFollowup(value, name);
    });
}

/** @param {{statusFile: string}} options */
function readStatus(options) {
    return parseReadingFetchStatus(JSON.parse(fs.readFileSync(options.statusFile, 'utf8')));
}

describe('parseRecencyList', () => {
    test('応答の順に、asin と、漫画かどうかを返す', () => {
        const text = JSON.stringify({ itemsList: [{ asin: 'B0A', mangaOrComicAsin: true, title: '題名' }, { asin: 'B0B', mangaOrComicAsin: false }] });
        assert.deepEqual(parseRecencyList(text), [{ asin: 'B0A', isManga: true }, { asin: 'B0B', isManga: false }]);
    });

    test('JSON として読めない応答は、本文をメッセージに入れずに KindleResponseFormatError を投げる', () => {
        assert.throws(() => parseRecencyList('<html>秘密の本文</html>'), error => {
            assert.ok(error instanceof KindleResponseFormatError);
            assert.doesNotMatch(error.message, /秘密の本文/);
            return true;
        });
    });

    test('itemsList のない応答は、KindleResponseFormatError を投げる', () => {
        assert.throws(() => parseRecencyList('{"items":[]}'), KindleResponseFormatError);
    });
});

describe('readPositionFromBookHtml', () => {
    for (const [name, value] of [['小数', '117730.5'], ['指数の書き方', '1.25e4'], ['数字の後ろに文字', '117730abc'], ['大きすぎる数', '99999999999999999999']]) {
        test(`読んだ位置の値が、0 以上の整数だけでできていなければ（${name}）、数字の先頭だけを受け取らずに、読めなかったものとする`, () => {
            const html = String.raw`<script>JSON.parse('{\x22mostRecentPositionRead\x22:${value},\x22a\x22:1}')</script>`;
            assert.equal(readPositionFromBookHtml(html, false).position, null);
            assert.equal(readPositionFromBookHtml(`<script>var data = {"mrpr":${value}};</script>`, true).position, null);
        });
    }

    test('小説は、読んだ位置と、終わりの位置を読む', () => {
        assert.deepEqual(readPositionFromBookHtml(novelHtml(117730, 118391), false), { position: 117730, endPosition: 118391 });
    });

    test('小説で、終わりの位置がなければ、終わりの位置だけを null にする', () => {
        assert.deepEqual(readPositionFromBookHtml(novelHtml(117730, null), false), { position: 117730, endPosition: null });
    });

    test('漫画は、読んだ位置だけを読む', () => {
        assert.deepEqual(readPositionFromBookHtml(mangaHtml(461), true), { position: 461, endPosition: null });
    });

    test('読んだ位置の項目がなければ、位置を null にする', () => {
        assert.deepEqual(readPositionFromBookHtml('<html>このブラウザでは使えません</html>', true), { position: null, endPosition: null });
    });
});

describe('parseDaysRead', () => {
    test('日付の文字列の配列を返す', () => {
        assert.deepEqual(parseDaysRead(['2026-12-29']), ['2026-12-29']);
    });

    test('配列でない値（画面に値がない）は、KindleResponseFormatError を投げる', () => {
        assert.throws(() => parseDaysRead(undefined), KindleResponseFormatError);
    });
});

describe('writeNewJsonFile', () => {
    test('同じ名前のファイルがもうあれば、書き換えずに ReadingLogFileExistsError を投げる', t => {
        const filePath = path.join(createTemporaryDir(t), 'reading-log', 'a.json');
        writeNewJsonFile(filePath, { value: 1 });

        assert.throws(() => writeNewJsonFile(filePath, { value: 2 }), ReadingLogFileExistsError);

        assert.deepEqual(JSON.parse(fs.readFileSync(filePath, 'utf8')), { value: 1 });
        assert.deepEqual(listFiles(path.dirname(filePath)), ['a.json']);
    });
});

describe('writeNewJsonFile: あるかどうかを確かめた後に、同じ名前のファイルができたとき', () => {
    test('ほかの PC や同期の道具が、確かめた後に置いたファイルを、置き換えずに、ReadingLogFileExistsError で断る', t => {
        const filePath = path.join(createTemporaryDir(t), 'reading-log', 'a.snapshot.json');
        fs.mkdirSync(path.dirname(filePath));
        fs.writeFileSync(filePath, 'ほかの PC が置いた控え');
        // 確かめたときには、まだなかったことにする
        t.mock.method(fs, 'existsSync', () => false);

        assert.throws(() => writeNewJsonFile(filePath, { value: 2 }), ReadingLogFileExistsError);

        assert.equal(fs.readFileSync(filePath, 'utf8'), 'ほかの PC が置いた控え');
        assert.deepEqual(fs.readdirSync(path.dirname(filePath)), ['a.snapshot.json']);
    });

    test('もう 1 つの名前を付ける操作を使えないファイルシステムでは、名前の付け替えで書き出す', t => {
        const filePath = path.join(createTemporaryDir(t), 'reading-log', 'a.snapshot.json');
        t.mock.method(fs, 'linkSync', () => { throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' }); });

        writeNewJsonFile(filePath, { value: 1 });

        assert.deepEqual(JSON.parse(fs.readFileSync(filePath, 'utf8')), { value: 1 });
        assert.deepEqual(fs.readdirSync(path.dirname(filePath)), ['a.snapshot.json']);
    });
});

describe('readOptions: fetch-reading', () => {
    const baseArguments = ['fetch-reading', '--profile-dir', 'p', '--books-file', 'b', '--status-file', 's', '--time-limit-seconds', '600'];

    test('控えのフォルダ、保存先の写し、冊数を読む', () => {
        const options = readOptions([...baseArguments, '--reading-log-dir', 'd', '--reading-log-mirror-dir', 'm', '--reading-book-count', '50']);
        assert.equal(options.readingLogDir, 'd');
        assert.equal(options.readingLogMirrorDir, 'm');
        assert.equal(options.readingBookCount, 50);
    });

    test('保存先の写しの指定がなければ、null にする', () => {
        assert.equal(readOptions([...baseArguments, '--reading-log-dir', 'd', '--reading-book-count', '1']).readingLogMirrorDir, null);
    });

    for (const bookCount of ['0', '51', '1.5', 'abc']) {
        test(`冊数が ${bookCount} なら、KindleFetchArgumentError を投げる`, () => {
            assert.throws(() => readOptions([...baseArguments, '--reading-log-dir', 'd', '--reading-book-count', bookCount]), KindleFetchArgumentError);
        });
    }

    test('控えのフォルダの指定がなければ、KindleFetchArgumentError を投げる', () => {
        assert.throws(() => readOptions([...baseArguments, '--reading-book-count', '50']), KindleFetchArgumentError);
    });
});

describe('runReadingFetch', () => {
    const threeBooks = () => createFakeAmazon([
        { asin: 'B0MANGA', isManga: true, html: mangaHtml(461) },
        { asin: 'B0NOVEL', html: novelHtml(117730, 118391) },
        { asin: 'B0BROKEN', html: '<html>読めない本</html>' }
    ]);

    test('位置を読めた本と読めなかった本を控えに書き、後の並びと読んだ日を、取得の後の記録に書く', async t => {
        const root = createTemporaryDir(t);
        const { options, environment } = createRun(root, threeBooks());

        const result = await runReadingFetch(options, environment);

        const [snapshot] = readCaptures(options.readingLogDir, 'snapshot');
        assert.deepEqual(snapshot.listOrder, ['B0MANGA', 'B0NOVEL', 'B0BROKEN']);
        assert.deepEqual(snapshot.books, [
            { asin: 'B0MANGA', isManga: true, position: 461, endPosition: null },
            { asin: 'B0NOVEL', isManga: false, position: 117730, endPosition: 118391 },
            { asin: 'B0BROKEN', isManga: false, position: null, endPosition: null }
        ]);
        const [followup] = readCaptures(options.readingLogDir, 'followup');
        assert.equal(followup.captureId, snapshot.captureId);
        assert.deepEqual(followup.orderAfterFetch, snapshot.listOrder);
        assert.deepEqual(followup.daysRead.days, ['2026-12-28', '2026-12-29']);
        assert.equal(followup.daysRead.since, null);
        const status = readStatus(options);
        assert.equal(status.succeeded, true);
        assert.equal(status.captureId, snapshot.captureId);
        assert.equal(status.bookCount, 2);
        assert.equal(result.bookCount, 2);
        assert.equal(status.notices.length, 1);
        assert.match(status.notices[0], /1 冊の読んだ位置を読めませんでした。読んだ位置の項目が見つかりません.*B0BROKEN/);
    });

    test('サインインしていなければ、失敗を記録し、控えを書かずに、KindleSignInRequiredError を投げる', async t => {
        const root = createTemporaryDir(t);
        const amazon = threeBooks();
        amazon.isSignedIn = false;
        const { options, environment } = createRun(root, amazon);

        await assert.rejects(runReadingFetch(options, environment), KindleSignInRequiredError);

        const status = readStatus(options);
        assert.equal(status.succeeded, false);
        assert.match(status.errorMessage, /サインイン/);
        assert.deepEqual(listFiles(options.readingLogDir), []);
    });

    test('--sign-in-if-needed なら、サインインを待ってから、もう 1 度取得する', async t => {
        const root = createTemporaryDir(t);
        const amazon = threeBooks();
        amazon.isSignedIn = false;
        const { options, environment } = createRun(root, amazon, { signInIfNeeded: true });

        await runReadingFetch(options, environment);

        assert.equal(readStatus(options).succeeded, true);
    });

    test('位置を取得しようとした本の、どれも読めなければ、失敗を記録し、控えを書かない', async t => {
        const root = createTemporaryDir(t);
        const amazon = createFakeAmazon([{ asin: 'B0A', html: '<html></html>' }, { asin: 'B0B', result: { outcome: 'timeout' } }, { asin: 'B0C', html: '' }]);
        const { options, environment } = createRun(root, amazon);

        await assert.rejects(runReadingFetch(options, environment), ReadingPositionsUnreadableError);

        assert.match(readStatus(options).errorMessage, /どれも読めませんでした.*読んだ位置の項目が見つかりません/);
        assert.deepEqual(listFiles(options.readingLogDir), []);
    });

    test('小説で終わりの位置がなければ、位置は控えて、知らせに出す', async t => {
        const root = createTemporaryDir(t);
        const { options, environment } = createRun(root, createFakeAmazon([{ asin: 'B0NOEND', html: novelHtml(100, null) }]));

        await runReadingFetch(options, environment);

        assert.deepEqual(readCaptures(options.readingLogDir, 'snapshot')[0].books, [{ asin: 'B0NOEND', isManga: false, position: 100, endPosition: null }]);
        assert.match(readStatus(options).notices.join('\n'), /終わりの位置が見つかりませんでした.*B0NOEND/);
    });

    test('Amazon が成功以外の状態を返した本は、状態の番号を知らせに出す', async t => {
        const root = createTemporaryDir(t);
        const amazon = createFakeAmazon([{ asin: 'B0OK', html: mangaHtml(5), isManga: true }, { asin: 'B0NG', result: { outcome: 'http-status', status: 503 } }]);
        const { options, environment } = createRun(root, amazon);

        await runReadingFetch(options, environment);

        assert.match(readStatus(options).notices.join('\n'), /HTTP 503.*B0NG/);
    });

    describe('位置を取得する本', () => {
        const tenBooks = () => createFakeAmazon(Array.from({ length: 10 }, (unused, index) => ({ asin: `B0BOOK${index}`, html: novelHtml(100 + index, 1000) })));

        test('控えが 1 つもなければ、上から順に取得する。2 回目は、位置が変わっていない本が 3 冊続いたところでやめる', async t => {
            const root = createTemporaryDir(t);
            const amazon = tenBooks();
            await runReadingFetch(...Object.values(createRun(root, amazon)));
            assert.equal(amazon.bookRequests.length, 10);
            amazon.bookRequests.length = 0;

            const second = createRun(root, amazon, { attemptedAt: new Date(FIRST_DAY.getTime() + DAY_MS) });
            await runReadingFetch(second.options, second.environment);

            assert.deepEqual(amazon.bookRequests, ['B0BOOK0', 'B0BOOK1', 'B0BOOK2']);
            const snapshots = readCaptures(second.options.readingLogDir, 'snapshot');
            assert.equal(snapshots[1].books.length, 3);
            assert.equal(snapshots[1].listOrder.length, 10);
        });

        test('位置が変わった本と、前の控えにない本が間にあれば、先へ進む', async t => {
            const root = createTemporaryDir(t);
            const amazon = tenBooks();
            await runReadingFetch(...Object.values(createRun(root, amazon)));
            amazon.bookRequests.length = 0;
            amazon.books[2].html = novelHtml(500, 1000);
            amazon.books.splice(4, 0, { asin: 'B0BOUGHT', html: novelHtml(1, 1000) });

            const second = createRun(root, amazon, { attemptedAt: new Date(FIRST_DAY.getTime() + DAY_MS) });
            await runReadingFetch(second.options, second.environment);

            assert.deepEqual(amazon.bookRequests, ['B0BOOK0', 'B0BOOK1', 'B0BOOK2', 'B0BOOK3', 'B0BOUGHT', 'B0BOOK4', 'B0BOOK5', 'B0BOOK6']);
        });

        test('動いた本が上限まで続いたら、上限でやめて、知らせに出す。並びは、上限に関わらず、すべて控える', async t => {
            const root = createTemporaryDir(t);
            const amazon = tenBooks();
            await runReadingFetch(...Object.values(createRun(root, amazon)));
            amazon.bookRequests.length = 0;
            amazon.books.forEach((book, index) => { book.html = novelHtml(200 + index, 1000); });

            const second = createRun(root, amazon, { attemptedAt: new Date(FIRST_DAY.getTime() + DAY_MS), bookCount: 4 });
            await runReadingFetch(second.options, second.environment);

            assert.equal(amazon.bookRequests.length, 4);
            assert.match(readStatus(second.options).notices.join('\n'), /上限の 4 冊まで進みました.*50 まで増やせます/);
            const snapshot = readCaptures(second.options.readingLogDir, 'snapshot')[1];
            assert.equal(snapshot.listOrder.length, 10);
            assert.equal(readCaptures(second.options.readingLogDir, 'followup')[1].orderAfterFetch.length, 10);
        });

        test('やめた位置より下に、前に読めなかった本があれば、その本だけを取得する', async t => {
            const root = createTemporaryDir(t);
            const amazon = tenBooks();
            amazon.books[7].html = '<html>読めない</html>';
            await runReadingFetch(...Object.values(createRun(root, amazon)));
            amazon.bookRequests.length = 0;
            amazon.books[7].html = novelHtml(777, 1000);

            const second = createRun(root, amazon, { attemptedAt: new Date(FIRST_DAY.getTime() + DAY_MS) });
            await runReadingFetch(second.options, second.environment);

            assert.deepEqual(amazon.bookRequests, ['B0BOOK0', 'B0BOOK1', 'B0BOOK2', 'B0BOOK7']);
        });

        test('前の控えのファイルに読めないものがあっても、取得を続けて、知らせに出す', async t => {
            const root = createTemporaryDir(t);
            const { options, environment } = createRun(root, tenBooks());
            fs.mkdirSync(options.readingLogDir);
            fs.writeFileSync(path.join(options.readingLogDir, '20261228T153002Z-aaaaaaaa.snapshot.json'), '{ 壊れた');

            await runReadingFetch(options, environment);

            const status = readStatus(options);
            assert.equal(status.succeeded, true);
            assert.match(status.notices.join('\n'), /読めないものがあります.*20261228T153002Z-aaaaaaaa\.snapshot\.json/);
        });
    });

    describe('控えを書いた後', () => {
        test('「最近の順」の取り直しと、読んだ日の取得が失敗しても、控えが残り、成功の記録に知らせが出る', async t => {
            const root = createTemporaryDir(t);
            const amazon = threeBooks();
            amazon.failSecondRecencyRequest = true;
            amazon.daysReadError = new KindleSignInRequiredError('読書インサイトの画面が、サインインを求めました');
            const { options, environment } = createRun(root, amazon);

            await runReadingFetch(options, environment);

            assert.equal(readCaptures(options.readingLogDir, 'snapshot').length, 1);
            const [followup] = readCaptures(options.readingLogDir, 'followup');
            assert.equal(followup.orderAfterFetch, null);
            assert.equal(followup.daysRead, null);
            const status = readStatus(options);
            assert.equal(status.succeeded, true);
            assert.match(status.notices.join('\n'), /並びを、確かめられませんでした/);
            assert.match(status.notices.join('\n'), /読んだ日を取得できませんでした/);
        });

        test('後の問い合わせが、思わぬ理由で止まっても、失敗の記録にしない', async t => {
            const root = createTemporaryDir(t);
            const amazon = threeBooks();
            amazon.daysReadError = new Error('page.goto: Timeout 30000ms exceeded.\nCall log: ...');
            const { options, environment } = createRun(root, amazon);
            t.mock.method(console, 'error', () => {});

            await runReadingFetch(options, environment);

            const status = readStatus(options);
            assert.equal(status.succeeded, true);
            assert.match(status.notices.join('\n'), /途中で止まりました（page\.goto: Timeout 30000ms exceeded\.）/);
            assert.equal(readCaptures(options.readingLogDir, 'followup').length, 1);
        });

        test('取得の前と後で並びが変わっていたら、知らせに出す', async t => {
            const root = createTemporaryDir(t);
            const amazon = threeBooks();
            const requestRecencyList = amazon.reader.requestRecencyList;
            amazon.reader.requestRecencyList = async timeoutMs => {
                const text = await requestRecencyList(timeoutMs);
                amazon.books.reverse();
                return text;
            };
            const { options, environment } = createRun(root, amazon);

            await runReadingFetch(options, environment);

            assert.match(readStatus(options).notices.join('\n'), /並びが変わりました/);
        });
    });

    test('求めと求めの間は、どこでも待つ。求めは、一覧を開く、「最近の順」、本、「最近の順」の取り直し、読んだ日の順に行う（R-位置-5）', async t => {
        const root = createTemporaryDir(t);
        const amazon = threeBooks();
        const { options, environment } = createRun(root, amazon);
        const steps = [];
        for (const name of Object.keys(amazon.reader)) {
            const request = amazon.reader[name];
            amazon.reader[name] = async (...requestArguments) => { steps.push(name); return request(...requestArguments); };
        }
        const advanceClock = environment.wait;
        environment.wait = async milliseconds => { steps.push(`wait ${milliseconds}`); await advanceClock(); };

        await runReadingFetch(options, environment);

        const bookSteps = amazon.books.flatMap(() => ['wait 1500', 'requestBookHtml']);
        assert.deepEqual(steps, [
            'openLibrary', 'wait 1500', 'requestRecencyList', ...bookSteps, 'wait 1500', 'requestRecencyList', 'wait 1500', 'readDaysReadValue'
        ]);
    });

    test('控えと、成功の記録は、後の問い合わせ（並びの取り直し、読んだ日）より前に書く。後の問い合わせの途中で止まっても、その日の位置が残る（R-控え-2）', async t => {
        const root = createTemporaryDir(t);
        const amazon = threeBooks();
        const { options, environment } = createRun(root, amazon);
        const seenDuringFollowup = [];
        const observe = () => seenDuringFollowup.push({
            snapshotCount: readCaptures(options.readingLogDir, 'snapshot').length, succeeded: readStatus(options).succeeded
        });
        const { requestRecencyList, readDaysReadValue } = amazon.reader;
        amazon.reader.requestRecencyList = async timeoutMs => {
            if (amazon.recencyRequestCount >= 1) {
                observe();
            }
            return requestRecencyList(timeoutMs);
        };
        amazon.reader.readDaysReadValue = async () => { observe(); return readDaysReadValue(); };

        await runReadingFetch(options, environment);

        assert.deepEqual(seenDuringFollowup, [{ snapshotCount: 1, succeeded: true }, { snapshotCount: 1, succeeded: true }]);
    });

    test('前の控えに、形の違うもの（知らない版など）が 1 つあっても、取得を続けて、ファイルの名前を知らせる（R-控え-7）', async t => {
        const root = createTemporaryDir(t);
        const amazon = threeBooks();
        const { options, environment } = createRun(root, amazon);
        fs.mkdirSync(options.readingLogDir, { recursive: true });
        fs.writeFileSync(path.join(options.readingLogDir, '20261228T153002Z-aaaaaaaa.snapshot.json'), JSON.stringify({ formatVersion: 2, captureId: 'aaaaaaaa' }));

        await runReadingFetch(options, environment);

        const status = readStatus(options);
        assert.equal(status.succeeded, true);
        assert.match(status.notices.join('\n'), /読めないものがあります.*20261228T153002Z-aaaaaaaa\.snapshot\.json/);
    });

    test('控えの positionsReadAt は、取得を始めた日時ではなく、最後の本の位置を受け取った日時', async t => {
        const root = createTemporaryDir(t);
        const amazon = threeBooks();
        const { options, environment } = createRun(root, amazon);
        const { requestBookHtml } = amazon.reader;
        let lastBookReceivedAt = null;
        amazon.reader.requestBookHtml = async request => {
            const result = await requestBookHtml(request);
            lastBookReceivedAt = environment.now();
            return result;
        };

        await runReadingFetch(options, environment);

        const [snapshot] = readCaptures(options.readingLogDir, 'snapshot');
        assert.equal(snapshot.fetchedAt, FIRST_DAY.toISOString());
        assert.ok(lastBookReceivedAt.getTime() > FIRST_DAY.getTime());
        assert.equal(snapshot.positionsReadAt, lastBookReceivedAt.toISOString());
    });

    test('本の画面の HTML と、その中のトークンは、書いたファイルにも、表示にも出さない（R-データ-2）', async t => {
        const root = createTemporaryDir(t);
        const amazon = createFakeAmazon([
            { asin: 'B0NOVEL', html: novelHtml(117730, 118391) },
            { asin: 'B0BROKEN', html: String.raw`<html><script>var m = JSON.parse('{\x22token\x22:\x22secret\x22}');</script></html>` }
        ]);
        const { options, environment } = createRun(root, amazon);
        const shown = [];
        for (const method of ['log', 'error', 'warn']) {
            t.mock.method(console, method, (...values) => shown.push(values.join(' ')));
        }

        await runReadingFetch(options, environment);

        const written = fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
            .map(entry => fs.readFileSync(path.join(entry.parentPath, entry.name), 'utf8'));
        assert.ok(written.length >= 3, '控え、取得の後の記録、結果の記録を書いている');
        for (const text of [...written, ...shown]) {
            assert.doesNotMatch(text, /secret|<script|x22/);
        }
    });

    test('位置の取得の途中で、ブラウザの画面を使えなくなったら、後の本を問い合わせずに、それまでに読めた位置を控える', async t => {
        const root = createTemporaryDir(t);
        const amazon = threeBooks();
        amazon.books[1].result = { outcome: 'page-failed' };
        const { options, environment } = createRun(root, amazon);

        await runReadingFetch(options, environment);

        const [snapshot] = readCaptures(options.readingLogDir, 'snapshot');
        assert.deepEqual(snapshot.books.map(book => book.position === null), [false, true, true]);
        assert.equal(amazon.bookRequests.length, 2);
        const status = readStatus(options);
        assert.equal(status.succeeded, true);
        assert.equal(status.bookCount, 1);
        assert.match(status.notices.join('\n'), /2 冊の読んだ位置を読めませんでした。ブラウザの画面を使えなくなりました/);
    });

    test('1 冊目で、ブラウザの画面を使えなくなったら、控えを書かずに、失敗にする', async t => {
        const root = createTemporaryDir(t);
        const amazon = threeBooks();
        amazon.books[0].result = { outcome: 'page-failed' };
        const { options, environment } = createRun(root, amazon);

        await assert.rejects(runReadingFetch(options, environment), /ブラウザの画面を使えなくなりました/);

        assert.equal(readStatus(options).succeeded, false);
        assert.deepEqual(listFiles(options.readingLogDir), []);
    });

    test('取得の終わりの写し合いが失敗しても、それまでの知らせを、成功の記録に残す', async t => {
        const root = createTemporaryDir(t);
        const amazon = threeBooks();
        amazon.daysReadError = new KindleResponseFormatError('読書インサイトの画面に、読んだ日がありません');
        const { options, environment } = createRun(root, amazon, { mirrorDir: path.join(root, 'sync-folder', 'reading-log') });
        let syncCount = 0;
        environment.syncReadingLog = () => {
            syncCount += 1;
            if (syncCount === 2) {
                throw new ReadingLogSyncError('控えの写し合いに失敗しました: この PC の中のフォルダを読めません');
            }
            return [];
        };

        await runReadingFetch(options, environment);

        const status = readStatus(options);
        assert.equal(status.succeeded, true);
        assert.match(status.notices.join('\n'), /読んだ日を取得できませんでした/);
        assert.match(status.notices.join('\n'), /取得の終わりに、保存先へ控えを写せませんでした（.*この PC の中のフォルダを読めません）/);
    });

    test('制限時間を過ぎてから終わるときは、外から止められないように、終わりの写し合いを次の取得に回して、知らせる', async t => {
        const root = createTemporaryDir(t);
        const amazon = threeBooks();
        const { options, environment } = createRun(root, amazon, { mirrorDir: path.join(root, 'sync-folder', 'reading-log') });
        const budgets = [];
        environment.syncReadingLog = (localDir, mirrorDir, timeoutMs) => { budgets.push(timeoutMs); return []; };
        // 読んだ日の取得の途中で、制限時間を使い切る
        amazon.reader.readDaysReadValue = async () => { await Promise.all(Array.from({ length: 400 }, () => environment.wait())); return amazon.daysRead; };

        await runReadingFetch(options, environment);

        assert.deepEqual(budgets, [30000]);
        assert.match(readStatus(options).notices.join('\n'), /取得の終わりに、保存先へ控えを写しませんでした。次の取得で写します/);
    });

    test('取得に失敗したときも、前の控えに読めないものがあることを、失敗の記録の知らせに残す（R-失敗-4）', async t => {
        const root = createTemporaryDir(t);
        const amazon = threeBooks();
        amazon.isSignedIn = false;
        const { options, environment } = createRun(root, amazon);
        fs.mkdirSync(options.readingLogDir, { recursive: true });
        fs.writeFileSync(path.join(options.readingLogDir, '20261228T153002Z-aaaaaaaa.snapshot.json'), '壊れた控え');

        await assert.rejects(runReadingFetch(options, environment), KindleSignInRequiredError);

        assert.match(readStatus(options).notices.join('\n'), /読めないものがあります.*20261228T153002Z-aaaaaaaa\.snapshot\.json/);
    });

    test('全期間の読んだ日が 1 日もなければ、全期間の記録として残さずに、知らせる。次の取得で、もう 1 度、全期間を取得する', async t => {
        const root = createTemporaryDir(t);
        const amazon = threeBooks();
        amazon.daysRead = [];
        const first = createRun(root, amazon);

        await runReadingFetch(first.options, first.environment);

        assert.equal(readCaptures(first.options.readingLogDir, 'followup')[0].daysRead, null);
        assert.match(readStatus(first.options).notices.join('\n'), /読んだ日が、1 日もなかったので、全期間の読んだ日を記録しませんでした/);

        amazon.daysRead = ['2026-01-05', '2026-12-29'];
        const second = createRun(root, amazon, { attemptedAt: new Date(FIRST_DAY.getTime() + DAY_MS) });
        await runReadingFetch(second.options, second.environment);

        assert.deepEqual(readCaptures(second.options.readingLogDir, 'followup')[1].daysRead.days, ['2026-01-05', '2026-12-29']);
        assert.equal(readCaptures(second.options.readingLogDir, 'followup')[1].daysRead.since, null);
    });

    test('上限が、指定できるいちばん大きい値のときは、上限まで進んでも、増やせるとは案内しない', async t => {
        const root = createTemporaryDir(t);
        const amazon = createFakeAmazon(Array.from({ length: 50 }, (unused, index) => ({ asin: `B0FULL${index}`, html: novelHtml(index + 1, 1000) })));
        const first = createRun(root, amazon, { bookCount: 50, secondsPerRequest: 1 });
        await runReadingFetch(first.options, first.environment);
        amazon.books.forEach((book, index) => { book.html = novelHtml(200 + index, 1000); });

        const second = createRun(root, amazon, { attemptedAt: new Date(FIRST_DAY.getTime() + DAY_MS), bookCount: 50, secondsPerRequest: 1 });
        await runReadingFetch(second.options, second.environment);

        const notices = readStatus(second.options).notices.join('\n');
        assert.match(notices, /上限の 50 冊まで進みました.*これより増やせません/);
        assert.doesNotMatch(notices, /増やせます/);
    });

    describe('制限時間', () => {
        test('応答の遅い本が続いて、残りが足りなくなったら、取得するはずだった残りの本を、問い合わせずに、読めなかった本として、控えを残す', async t => {
            const root = createTemporaryDir(t);
            const amazon = createFakeAmazon(Array.from({ length: 10 }, (unused, index) => ({ asin: `B0SLOW${index}`, html: novelHtml(index + 1, 1000) })));
            // 求め 1 回に 200 秒かかると、「最近の順」と 2 冊の後、3 冊目の前に、残りが 70 秒より短くなる
            const { options, environment } = createRun(root, amazon, { secondsPerRequest: 200 });

            await runReadingFetch(options, environment);

            const [snapshot] = readCaptures(options.readingLogDir, 'snapshot');
            assert.deepEqual(snapshot.books.map(book => book.position), [1, 2, null, null, null, null, null, null, null, null]);
            assert.deepEqual(amazon.bookRequests, ['B0SLOW0', 'B0SLOW1']);
            const status = readStatus(options);
            assert.equal(status.succeeded, true);
            assert.match(status.notices.join('\n'), /制限時間までの残りが足りず、問い合わせませんでした.*B0SLOW2.*B0SLOW9/);
            assert.match(status.notices.join('\n'), /取得の後の並びの確かめと、読んだ日の取得を行いませんでした/);
            assert.doesNotMatch(status.notices.join('\n'), /上限の .* 冊まで進みました/);
        });

        test('動いた本が続く途中で残りが足りなくなっても、上限まで進んだとは知らせない', async t => {
            const root = createTemporaryDir(t);
            const amazon = createFakeAmazon(Array.from({ length: 10 }, (unused, index) => ({ asin: `B0MOVE${index}`, html: novelHtml(index + 1, 1000) })));
            await runReadingFetch(...Object.values(createRun(root, amazon)));
            amazon.books.forEach((book, index) => { book.html = novelHtml(200 + index, 1000); });

            const second = createRun(root, amazon, { attemptedAt: new Date(FIRST_DAY.getTime() + DAY_MS), bookCount: 10, secondsPerRequest: 200 });
            await runReadingFetch(second.options, second.environment);

            const notices = readStatus(second.options).notices.join('\n');
            assert.match(notices, /8 冊の読んだ位置を読めませんでした。制限時間までの残りが足りず/);
            assert.doesNotMatch(notices, /冊まで進みました/);
        });

        test('1 冊も位置を読めないうちに、残りが足りなくなったら、時間切れの失敗にする', async t => {
            const root = createTemporaryDir(t);
            const amazon = threeBooks();
            const { options, environment } = createRun(root, amazon, { signInIfNeeded: true });
            amazon.isSignedIn = false;
            // サインインを待つ間に、制限時間のほとんどを使う
            environment.waitForUserSignIn = async () => { amazon.isSignedIn = true; await Promise.all(Array.from({ length: 280 }, () => environment.wait())); };

            await assert.rejects(runReadingFetch(options, environment), KindleFetchTimeLimitError);

            assert.equal(readStatus(options).succeeded, false);
            assert.deepEqual(listFiles(options.readingLogDir), []);
        });
    });

    describe('保存先の写し', () => {
        test('保存先が見えなければ、この PC の中に控えを書き、知らせに出す。見えるようになった後の取得で、前の回の控えも写る', async t => {
            const root = createTemporaryDir(t);
            const mirrorDir = path.join(root, 'sync-folder', 'reading-log');
            const amazon = threeBooks();
            const first = createRun(root, amazon, { mirrorDir });

            await runReadingFetch(first.options, first.environment);

            assert.equal(listFiles(first.options.readingLogDir).length, 2);
            assert.equal(fs.existsSync(path.dirname(mirrorDir)), false);
            // 取得の初めと終わりの 2 度、写し合いを試みるが、同じ知らせは 1 つだけにする
            assert.equal(readStatus(first.options).notices.filter(notice => /控えを写せませんでした/.test(notice)).length, 1);
            assert.match(readStatus(first.options).notices.join('\n'), /保存先.*が見えないので、控えを写せませんでした/);

            fs.mkdirSync(path.dirname(mirrorDir));
            const second = createRun(root, amazon, { mirrorDir, attemptedAt: new Date(FIRST_DAY.getTime() + DAY_MS) });
            await runReadingFetch(second.options, second.environment);

            assert.deepEqual(listFiles(mirrorDir), listFiles(second.options.readingLogDir));
            assert.equal(listFiles(mirrorDir).length, 4);
            assert.doesNotMatch(readStatus(second.options).notices.join('\n'), /写せませんでした/);
        });

        test('保存先の側のファイルを読めなくても、位置の取得をやめずに、控えを書いて、知らせに出す', async t => {
            const root = createTemporaryDir(t);
            const mirrorDir = path.join(root, 'sync-folder', 'reading-log');
            fs.mkdirSync(path.dirname(mirrorDir));
            const amazon = threeBooks();
            await runReadingFetch(...Object.values(createRun(root, amazon, { mirrorDir })));
            // 同期の途中などで、保存先の側の控えが、ファイルとして読めない状態を作る
            const [brokenName] = listFiles(mirrorDir);
            fs.renameSync(path.join(mirrorDir, brokenName), path.join(mirrorDir, 'moved-away'));
            fs.mkdirSync(path.join(mirrorDir, brokenName));

            const second = createRun(root, amazon, { mirrorDir, attemptedAt: new Date(FIRST_DAY.getTime() + DAY_MS) });
            await runReadingFetch(second.options, second.environment);

            assert.equal(readCaptures(second.options.readingLogDir, 'snapshot').length, 2);
            const status = readStatus(second.options);
            assert.equal(status.succeeded, true);
            assert.equal(status.notices.filter(notice => notice.includes(`${brokenName} を読めず`)).length, 1);
        });

        test('保存先の控えのフォルダを読めなくても、位置の取得をやめずに、控えを書いて、知らせに出す', async t => {
            const root = createTemporaryDir(t);
            const mirrorDir = path.join(root, 'sync-folder', 'reading-log');
            fs.mkdirSync(path.dirname(mirrorDir));
            // フォルダのはずの場所に、ファイルがある
            fs.writeFileSync(mirrorDir, '');
            const { options, environment } = createRun(root, threeBooks(), { mirrorDir });

            await runReadingFetch(options, environment);

            assert.equal(readCaptures(options.readingLogDir, 'snapshot').length, 1);
            assert.equal(readStatus(options).succeeded, true);
            assert.match(readStatus(options).notices.join('\n'), /保存先の控えのフォルダ.*(作れませんでした|読めない)/);
        });

        test('サインインが切れていても、保存先が見えないことは、失敗の記録の知らせに出す', async t => {
            const root = createTemporaryDir(t);
            const amazon = threeBooks();
            amazon.isSignedIn = false;
            const { options, environment } = createRun(root, amazon, { mirrorDir: path.join(root, 'sync-folder', 'reading-log') });

            await assert.rejects(runReadingFetch(options, environment), KindleSignInRequiredError);

            assert.match(readStatus(options).notices.join('\n'), /控えを写せませんでした/);
        });
    });
});

describe('syncReadingLogFolders', () => {
    const NAME = '20261229T153002Z-3f9a1c2e.snapshot.json';
    const SNAPSHOT_CONTENT = JSON.stringify(createReadingSnapshot(
        { captureId: '3f9a1c2e', fetchedAt: FIRST_DAY, positionsReadAt: FIRST_DAY }, ['B0A'],
        [{ asin: 'B0A', isManga: false, position: 1, endPosition: 2 }]
    ));

    /** @param {import('node:test').TestContext} t */
    function createFolders(t) {
        const root = createTemporaryDir(t);
        const localDir = path.join(root, 'data', 'reading-log');
        const mirrorDir = path.join(root, 'sync-folder', 'reading-log');
        fs.mkdirSync(localDir, { recursive: true });
        fs.mkdirSync(mirrorDir, { recursive: true });
        return { localDir, mirrorDir };
    }

    test('保存先にだけあるファイル（ほかの PC の控え）を、この PC の中へ写す', t => {
        const { localDir, mirrorDir } = createFolders(t);
        fs.writeFileSync(path.join(mirrorDir, NAME), SNAPSHOT_CONTENT);

        assert.deepEqual(syncReadingLogFolders(localDir, mirrorDir), []);

        assert.equal(fs.readFileSync(path.join(localDir, NAME), 'utf8'), SNAPSHOT_CONTENT);
    });

    for (const [state, content] of [['空', ''], ['書きかけ', SNAPSHOT_CONTENT.slice(0, 40)], ['名前と中身の取得の ID が合わない', SNAPSHOT_CONTENT.replace('3f9a1c2e', 'aaaaaaaa')]]) {
        test(`保存先にだけあるファイルが、読める形でなければ（${state}）、この PC の中へ写さずに知らせ、読める形になった後の取得で写す`, t => {
            const { localDir, mirrorDir } = createFolders(t);
            fs.writeFileSync(path.join(mirrorDir, NAME), content);

            const notices = syncReadingLogFolders(localDir, mirrorDir);

            assert.equal(notices.length, 1);
            assert.match(notices[0], /読める形でない.*この PC の中へ写しませんでした/);
            assert.deepEqual(fs.readdirSync(localDir), []);

            fs.writeFileSync(path.join(mirrorDir, NAME), SNAPSHOT_CONTENT);
            assert.deepEqual(syncReadingLogFolders(localDir, mirrorDir), []);
            assert.equal(fs.readFileSync(path.join(localDir, NAME), 'utf8'), SNAPSHOT_CONTENT);
        });
    }

    test('保存先の写しを消しても、次に写し直す', t => {
        const { localDir, mirrorDir } = createFolders(t);
        fs.writeFileSync(path.join(localDir, NAME), '控え');
        syncReadingLogFolders(localDir, mirrorDir);
        fs.rmSync(path.join(mirrorDir, NAME));

        syncReadingLogFolders(localDir, mirrorDir);

        assert.equal(fs.readFileSync(path.join(mirrorDir, NAME), 'utf8'), '控え');
    });

    test('同じ名前で中身が違うファイルは、どちらも書き換えずに、知らせる', t => {
        const { localDir, mirrorDir } = createFolders(t);
        fs.writeFileSync(path.join(localDir, NAME), 'この PC');
        fs.writeFileSync(path.join(mirrorDir, NAME), '保存先');

        const notices = syncReadingLogFolders(localDir, mirrorDir);

        assert.equal(notices.length, 1);
        assert.match(notices[0], /中身が違います/);
        assert.equal(fs.readFileSync(path.join(localDir, NAME), 'utf8'), 'この PC');
        assert.equal(fs.readFileSync(path.join(mirrorDir, NAME), 'utf8'), '保存先');
    });

    test('名前が控えの形に合わないファイル（同期の道具が作る競合の写しなど）は、写さない', t => {
        const { localDir, mirrorDir } = createFolders(t);
        fs.writeFileSync(path.join(mirrorDir, '20261229T153002Z-3f9a1c2e.snapshot (conflict).json'), '競合の写し');

        syncReadingLogFolders(localDir, mirrorDir);

        assert.deepEqual(listFiles(localDir), []);
    });

    test('保存先を決めていなければ、何もしない', t => {
        const { localDir } = createFolders(t);
        assert.deepEqual(syncReadingLogFolders(localDir, null), []);
    });

    test('保存先そのものがなければ、作らずに、知らせる', t => {
        const { localDir, mirrorDir } = createFolders(t);
        fs.rmSync(path.dirname(mirrorDir), { recursive: true });

        const notices = syncReadingLogFolders(localDir, mirrorDir);

        assert.match(notices[0], /が見えないので、控えを写せませんでした/);
        assert.equal(fs.existsSync(path.dirname(mirrorDir)), false);
    });
});

describe('syncReadingLogFoldersWithin', () => {
    /** @param {import('node:test').TestContext} t */
    function createFolders(t) {
        const root = createTemporaryDir(t);
        const localDir = path.join(root, 'data', 'reading-log');
        const mirrorDir = path.join(root, 'sync-folder', 'reading-log');
        fs.mkdirSync(path.dirname(mirrorDir));
        return { root, localDir, mirrorDir };
    }

    test('別のプロセスで写し合い、その知らせを返す', t => {
        const { localDir, mirrorDir } = createFolders(t);
        fs.mkdirSync(localDir, { recursive: true });
        fs.writeFileSync(path.join(localDir, '20261229T153002Z-3f9a1c2e.snapshot.json'), '控え');

        assert.deepEqual(syncReadingLogFoldersWithin(localDir, mirrorDir, 30000), []);

        assert.equal(fs.readFileSync(path.join(mirrorDir, '20261229T153002Z-3f9a1c2e.snapshot.json'), 'utf8'), '控え');
    });

    test('保存先を決めていなければ、この PC の中のフォルダを作るだけで、何も知らせない', t => {
        const { localDir } = createFolders(t);

        assert.deepEqual(syncReadingLogFoldersWithin(localDir, null, 30000), []);

        assert.equal(fs.existsSync(localDir), true);
    });

    test('写し合いが、決めた時間のうちに戻らなければ（保存先が固まった、など）、打ち切って、失敗にせずに知らせる', t => {
        const { root, localDir, mirrorDir } = createFolders(t);
        const hangingScript = path.join(root, 'hanging-sync.mjs');
        fs.writeFileSync(hangingScript, 'setInterval(() => {}, 1000);\n');

        const notices = syncReadingLogFoldersWithin(localDir, mirrorDir, 300, hangingScript);

        assert.equal(notices.length, 1);
        assert.match(notices[0], /終わらなかったので、打ち切りました.*次の取得で写します/);
        assert.equal(fs.existsSync(localDir), true);
    });

    test('写し合いが失敗で終わったら、理由を含む ReadingLogSyncError を投げる', t => {
        const { root, localDir, mirrorDir } = createFolders(t);
        const failingScript = path.join(root, 'failing-sync.mjs');
        fs.writeFileSync(failingScript, 'console.error("この PC の中のフォルダを読めません"); process.exitCode = 1;\n');

        assert.throws(() => syncReadingLogFoldersWithin(localDir, mirrorDir, 30000, failingScript), error => {
            assert.ok(error instanceof ReadingLogSyncError);
            assert.match(error.message, /この PC の中のフォルダを読めません/);
            return true;
        });
    });
});

describe('notifyReadingFetchResult', () => {
    const WEBHOOK_URL = 'https://hooks.slack.com/services/T000/B000/secret';

    /**
     * 記録と控えの置き場所と、送った文をためる、作り物の送り先を作る。
     * @param {import('node:test').TestContext} t
     */
    function createNotifier(t) {
        const root = createTemporaryDir(t);
        const files = { statusFile: path.join(root, 'reading-fetch-status.json'), stateFile: path.join(root, 'reading-fetch-notify-state.json') };
        const sent = [];
        const slack = { isDown: false };
        const send = async text => {
            if (slack.isDown) {
                throw new SlackNotificationError('Slack へ送れませんでした（TypeError）');
            }
            sent.push(text);
        };
        /**
         * @param {number} hours - 初めの日からの時間
         * @param {boolean} succeeded
         */
        const writeStatus = (hours, succeeded) => {
            const attemptedAt = new Date(FIRST_DAY.getTime() + hours * 60 * 60 * 1000).toISOString();
            fs.writeFileSync(files.statusFile, JSON.stringify(succeeded
                ? { attemptedAt, captureId: '3f9a1c2e', succeeded: true, bookCount: 1, errorMessage: null, notices: [] }
                : { attemptedAt, captureId: null, succeeded: false, bookCount: null, errorMessage: 'サインインの期限が切れています', notices: [] }));
        };
        /**
         * @param {number} hours
         * @param {boolean} deliver
         */
        const notify = (hours, deliver) => notifyReadingFetchResult(
            files, { deliver, now: () => new Date(FIRST_DAY.getTime() + hours * 60 * 60 * 1000), send }
        );
        return { files, sent, slack, writeStatus, notify };
    }

    test('失敗が続くと、1 回目に「始まった」を送り、23 時間たつまでは送らない。成功すると「直った」を送る', async t => {
        const { sent, writeStatus, notify } = createNotifier(t);

        writeStatus(0, false);
        assert.deepEqual(await notify(0, true), ['started']);
        writeStatus(1, false);
        assert.deepEqual(await notify(1, true), []);
        writeStatus(24, false);
        assert.deepEqual(await notify(24, true), ['continuing']);
        writeStatus(48, true);
        assert.deepEqual(await notify(48, true), ['recovered']);

        assert.equal(sent.length, 3);
    });

    test('成功が続いている間は、何も送らない', async t => {
        const { sent, writeStatus, notify } = createNotifier(t);

        for (const hours of [0, 24, 48]) {
            writeStatus(hours, true);
            await notify(hours, true);
        }

        assert.deepEqual(sent, []);
    });

    test('送れないうちに取得の結果が変わっても、送れるようになったときに、起きた順に送る', async t => {
        const { sent, slack, writeStatus, notify } = createNotifier(t);
        slack.isDown = true;
        writeStatus(0, false);
        await assert.rejects(notify(0, true), SlackNotificationError);
        writeStatus(24, true);
        await assert.rejects(notify(24, true), SlackNotificationError);
        writeStatus(48, false);
        await assert.rejects(notify(48, true), SlackNotificationError);

        slack.isDown = false;
        assert.deepEqual(await notify(48, true), ['recovered', 'started']);

        assert.match(sent[0], /直りました/);
        assert.match(sent[1], /失敗しました/);
    });

    test('取得の初め（送らない呼び出し）は、控えに足すだけで、何も送らない', async t => {
        const { files, sent, writeStatus, notify } = createNotifier(t);
        writeStatus(0, false);

        assert.deepEqual(await notify(0, false), []);

        assert.deepEqual(sent, []);
        assert.notEqual(JSON.parse(fs.readFileSync(files.stateFile, 'utf8')).failure, null);
    });

    test('控えに足されていない失敗の記録を、次の取得の初めに足すので、記録が成功に書き換わっても「直った」が送られる', async t => {
        const { writeStatus, notify } = createNotifier(t);
        writeStatus(0, false);

        await notify(24, false);
        writeStatus(24, true);

        assert.deepEqual(await notify(24, true), ['recovered']);
    });

    test('取得の結果の記録がなければ、何もしない', async t => {
        const { files, notify } = createNotifier(t);

        assert.deepEqual(await notify(0, true), []);

        assert.equal(fs.existsSync(files.stateFile), false);
    });

    test('sendToSlack は、送れなかったときに、送り先の URL を含まない SlackNotificationError を投げる', async () => {
        const failingFetch = async url => { throw new TypeError(`fetch failed: ${url}`); };
        await assert.rejects(sendToSlack(WEBHOOK_URL, '文', failingFetch), error => {
            assert.ok(error instanceof SlackNotificationError);
            assert.doesNotMatch(error.message, /hooks\.slack\.com|secret/);
            return true;
        });
    });

    test('sendToSlack は、Slack が成功以外の状態を返したら、状態の番号を持つ SlackNotificationError を投げる', async () => {
        await assert.rejects(sendToSlack(WEBHOOK_URL, '文', async () => new Response('no_service', { status: 404 })), /HTTP 404/);
    });

    test('sendToSlack は、文を JSON にして、送り先へ POST する', async () => {
        const requests = [];
        await sendToSlack(WEBHOOK_URL, '知らせ', async (url, init) => { requests.push({ url, init }); return new Response('ok'); });
        assert.equal(requests[0].url, WEBHOOK_URL);
        assert.equal(requests[0].init.method, 'POST');
        assert.deepEqual(JSON.parse(requests[0].init.body), { text: '知らせ' });
    });
});
