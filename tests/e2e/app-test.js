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

/**
 * テスト用のサーバー。
 * @typedef {Object} AppServer
 * @property {string} url - アプリを開くアドレス（末尾は /）
 * @property {() => Promise<void>} restartWithEmptyDatabase - サーバーを止め、同じアドレスで、空のデータベースを使って起動し直す。
 *     「データベースに、まだ何も取り込んでいない」状態に戻したいときに使う
 */

/**
 * サーバーを起動し、待ち受けを始めるまで待つ。
 * @param {string} databasePath - 使うデータベースのファイル。なければサーバーが作る
 * @param {number} port - 待ち受けるポート。ANY_FREE_PORT なら、空いているポートをサーバーが選ぶ
 * @returns {Promise<{serverProcess: import('node:child_process').ChildProcess, port: number}>}
 */
function startServer(databasePath, port) {
    const serverProcess = spawn('python3', [
        '-m', 'server', '--port', String(port), '--bind', SERVER_BIND_ADDRESS,
        '--database', databasePath, '--static-root', REPOSITORY_ROOT
    ], { cwd: REPOSITORY_ROOT, stdio: ['ignore', 'pipe', 'pipe'] });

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
        let { serverProcess, port } = await startServer(nextDatabasePath(), ANY_FREE_PORT);

        await use({
            url: `http://${SERVER_BIND_ADDRESS}:${port}/`,
            restartWithEmptyDatabase: async () => {
                await stopServer(serverProcess);
                ({ serverProcess } = await startServer(nextDatabasePath(), port));
            }
        });

        await stopServer(serverProcess);
        fs.rmSync(directory, { recursive: true, force: true });
    },

    baseURL: async ({ appServer }, use) => {
        await use(appServer.url);
    }
});

module.exports = { test, expect };
