// @ts-check
// アプリを開く E2E テストの土台。テストごとに、空のデータベースを使うサーバーを起動する。
// テストを並べて流しても、ほかのテストが保存した内容が見えないようにするためである
const { test: baseTest, expect } = require('@playwright/test');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const REPOSITORY_ROOT = path.join(__dirname, '..', '..');
const SERVER_BIND_ADDRESS = '127.0.0.1';
/** サーバーに、空いているポートを選ばせる指定 */
const ANY_FREE_PORT = 0;
const SERVER_START_TIMEOUT_MS = 15000;
/** サーバーが起動したときに標準出力へ書く行から、待ち受けているポートを読み取る */
const SERVER_STARTED_PATTERN = /http:\/\/localhost:(\d+)/;
/** Kindle の本の一覧を取得するスクリプトの代わり。Amazon には問い合わせず、呼ばれた記録を残して、決められた終了コードで終わる */
const FAKE_KINDLE_FETCH_COMMAND = path.join(REPOSITORY_ROOT, 'tests', 'fixtures', 'fake-kindle-fetch.sh');
/** 代わりのスクリプトが、呼ばれた記録と終了コードを置くフォルダの中の、ファイルの名前 */
const FAKE_KINDLE_FETCH_CALLS_FILE = 'calls';
const FAKE_KINDLE_FETCH_EXIT_CODE_FILE = 'exit-code';
/** 取得と取得の間に空ける秒数。1 つのテストの間には過ぎない長さにして、続けて押した 2 回目が断られることを確かめられるようにする */
const KINDLE_FETCH_MIN_INTERVAL_SECONDS = 3600;

/** テストごとの一時フォルダの中の、読んだ位置の控えのフォルダの名前 */
const READING_LOG_DIRECTORY_NAME = 'reading-log';

/**
 * テスト用のサーバー。
 * @typedef {Object} AppServer
 * @property {string} url - アプリを開くアドレス（末尾は /）
 * @property {() => Promise<void>} restartWithEmptyDatabase - サーバーを止め、同じアドレスで、空のデータベースを使って起動し直す。
 *     「データベースに、まだ何も取り込んでいない」状態に戻したいときに使う
 * @property {(exitCode: number) => void} setKindleFetchExitCode - 画面からの求めでサーバーが起動する、
 *     取得のスクリプトの代わりの、終了コードを決める。決めなければ 0（成功）
 * @property {() => string[]} readKindleFetchCalls - 取得のスクリプトの代わりが呼ばれたときの引数を、呼ばれた順に返す
 * @property {string} readingLogDirectory - サーバーが、読んだ位置の控えのフォルダとして読む場所。初めは、ない
 */

/**
 * サーバーを起動し、待ち受けを始めるまで待つ。
 * @param {string} databasePath - 使うデータベースのファイル。なければサーバーが作る
 * @param {number} port - 待ち受けるポート。ANY_FREE_PORT なら、空いているポートをサーバーが選ぶ
 * @param {string} fakeKindleFetchDirectory - 取得のスクリプトの代わりが、呼ばれた記録と終了コードを置くフォルダ
 * @returns {Promise<{serverProcess: import('node:child_process').ChildProcess, port: number}>}
 */
function startServer(databasePath, port, fakeKindleFetchDirectory) {
    const serverProcess = spawn('python3', [
        '-m', 'server', '--port', String(port), '--bind', SERVER_BIND_ADDRESS,
        '--database', databasePath, '--static-root', REPOSITORY_ROOT,
        '--kindle-fetch-command', FAKE_KINDLE_FETCH_COMMAND,
        '--reading-log-dir', path.join(fakeKindleFetchDirectory, READING_LOG_DIRECTORY_NAME),
        '--kindle-fetch-min-interval-seconds', String(KINDLE_FETCH_MIN_INTERVAL_SECONDS)
    ], {
        cwd: REPOSITORY_ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, FAKE_KINDLE_FETCH_DIR: fakeKindleFetchDirectory }
    });

    return new Promise((resolve, reject) => {
        let output = '';
        let errorOutput = '';
        const timer = setTimeout(() => {
            serverProcess.kill();
            reject(new Error(`サーバーが ${SERVER_START_TIMEOUT_MS} ミリ秒以内に起動しませんでした: ${errorOutput}`));
        }, SERVER_START_TIMEOUT_MS);
        serverProcess.stdout.on('data', chunk => {
            output += chunk;
            const match = SERVER_STARTED_PATTERN.exec(output);
            if (match !== null) {
                clearTimeout(timer);
                resolve({ serverProcess, port: Number(match[1]) });
            }
        });
        // サーバーは要求のたびに標準エラー出力へ記録を書く。読み続けないと、書き込みが詰まってサーバーが止まる
        serverProcess.stderr.on('data', chunk => {
            errorOutput += chunk;
        });
        serverProcess.on('error', error => {
            clearTimeout(timer);
            reject(error);
        });
        serverProcess.on('exit', code => {
            clearTimeout(timer);
            reject(new Error(`サーバーが起動せずに終わりました（終了コード ${code}）: ${errorOutput}`));
        });
    });
}

/**
 * サーバーを止め、止まるまで待つ。
 * @param {import('node:child_process').ChildProcess} serverProcess
 * @returns {Promise<void>}
 */
function stopServer(serverProcess) {
    return new Promise(resolve => {
        serverProcess.once('exit', () => resolve());
        serverProcess.kill();
    });
}

const test = baseTest.extend({
    /** @type {import('@playwright/test').TestFixture<AppServer, {}>} */
    // eslint-disable-next-line no-empty-pattern -- Playwright は、使うフィクスチャを分割代入の形から読み取る
    appServer: async ({}, use) => {
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'book-log-e2e-'));
        let databaseCount = 0;
        const nextDatabasePath = () => {
            databaseCount += 1;
            return path.join(directory, `book_log-${databaseCount}.sqlite3`);
        };
        const callsFile = path.join(directory, FAKE_KINDLE_FETCH_CALLS_FILE);
        const setKindleFetchExitCode = exitCode => {
            fs.writeFileSync(path.join(directory, FAKE_KINDLE_FETCH_EXIT_CODE_FILE), String(exitCode));
        };
        setKindleFetchExitCode(0);
        const readKindleFetchCalls = () => {
            // 代わりのスクリプトは、初めて呼ばれたときに、記録のファイルを作る
            if (!fs.existsSync(callsFile)) {
                return [];
            }
            return fs.readFileSync(callsFile, 'utf8').split('\n').filter(line => line !== '');
        };
        let { serverProcess, port } = await startServer(nextDatabasePath(), ANY_FREE_PORT, directory);

        await use({
            url: `http://${SERVER_BIND_ADDRESS}:${port}/`,
            restartWithEmptyDatabase: async () => {
                await stopServer(serverProcess);
                ({ serverProcess } = await startServer(nextDatabasePath(), port, directory));
            },
            setKindleFetchExitCode,
            readKindleFetchCalls,
            readingLogDirectory: path.join(directory, READING_LOG_DIRECTORY_NAME)
        });

        await stopServer(serverProcess);
        fs.rmSync(directory, { recursive: true, force: true });
    },

    baseURL: async ({ appServer }, use) => {
        await use(appServer.url);
    }
});

module.exports = { test, expect };
