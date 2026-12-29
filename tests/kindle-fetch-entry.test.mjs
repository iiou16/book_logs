// Kindle の本の一覧を取得するスクリプトの入口（scripts/fetch-kindle-library.sh と scripts/kindle-fetch/main.mjs）を、
// 一時フォルダに写して起動して確かめるテスト。
// 写しには依存パッケージ（Playwright）がないので、ブラウザは起動せず、Amazon にも通信しない
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseKindleFetchStatus } from '../js/domain/kindle-fetch-status.js';

const REPOSITORY_ROOT = path.resolve(import.meta.dirname, '..');
const STATUS_FILE = path.join('data', 'kindle-fetch-status.json');
/** 写した main.mjs が終わるのを待つ時間の上限（ミリ秒）。打ち切りが働かずに終わらないとき、テストを止めないためである */
const RUN_MAIN_TIMEOUT_MS = 30 * 1000;
const MILLISECONDS_PER_SECOND = 1000;

/**
 * 入口のスクリプトを写した、このテストだけのフォルダを作る。テストが終わったら消す。
 * @param {import('node:test').TestContext} t
 * @returns {string} 写したフォルダ。リポジトリと同じ並びで scripts/ と js/ を持ち、空の data/ がある
 */
function createScriptCopy(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kindle-fetch-entry-test-'));
    t.after(() => fs.rmSync(root, { recursive: true }));
    for (const relativePath of [
        'scripts/fetch-kindle-library.sh', 'scripts/_env.sh', 'scripts/kindle-fetch', 'js/package.json', 'js/domain'
    ]) {
        fs.cpSync(path.join(REPOSITORY_ROOT, relativePath), path.join(root, relativePath), { recursive: true });
    }
    fs.mkdirSync(path.join(root, 'data'));
    return root;
}

/**
 * node の代わりに呼ばれて、受け取った引数を記録するだけのプログラムを作る。
 * @param {string} root - 写したフォルダ
 * @param {{versionCheckExitCode: number, exitCode: number}} behavior - versionCheckExitCode は、版を確かめる呼び出し（-e）に返す終了コード。
 *     exitCode は、スクリプトの呼び出しに返す終了コード
 * @returns {{nodeBin: string, argumentsFile: string}} プログラムの場所と、引数を 1 行に 1 つずつ書き出すファイル
 */
function createFakeNode(root, { versionCheckExitCode, exitCode }) {
    const nodeBin = path.join(root, 'fake-node');
    const argumentsFile = path.join(root, 'fake-node-arguments.txt');
    fs.writeFileSync(nodeBin, [
        '#!/bin/bash',
        `if [ "$1" = "-e" ]; then exit ${versionCheckExitCode}; fi`,
        `printf '%s\\n' "$@" > "${argumentsFile}"`,
        `exit ${exitCode}`,
        ''
    ].join('\n'), { mode: 0o755 });
    return { nodeBin, argumentsFile };
}

/**
 * 写したシェルの入口を起動する。親の環境は引き継がず、渡した環境変数だけを使う。
 * @param {string} root - 写したフォルダ
 * @param {string[]} scriptArguments - 入口に渡す引数
 * @param {Object<string, string>} environment - PATH と HOME のほかに渡す環境変数
 */
function runShellEntry(root, scriptArguments, environment) {
    return spawnSync('bash', [path.join(root, 'scripts', 'fetch-kindle-library.sh'), ...scriptArguments], {
        env: { PATH: process.env.PATH, HOME: path.join(root, 'home'), ...environment }, encoding: 'utf8'
    });
}

/**
 * 写したフォルダに書かれた、取得の記録を、アプリと同じ読み方で読む。
 * @param {string} root
 */
function readStatus(root) {
    return parseKindleFetchStatus(JSON.parse(fs.readFileSync(path.join(root, STATUS_FILE), 'utf8')));
}

describe('scripts/fetch-kindle-library.sh', () => {
    test('node が見つからなければ、終了コード 1 で終わり、アプリが読める形で失敗を記録する', t => {
        const root = createScriptCopy(t);

        const result = runShellEntry(root, ['fetch'], { KINDLE_NODE_BIN: '/nonexistent/"node"' });

        assert.equal(result.status, 1);
        const status = readStatus(root);
        assert.equal(status.succeeded, false);
        assert.match(status.errorMessage, /node が見つかりません/);
    });

    test('login のときは、node が見つからなくても、取得の失敗としては記録しない', t => {
        const root = createScriptCopy(t);

        const result = runShellEntry(root, ['login'], { KINDLE_NODE_BIN: '/nonexistent/node' });

        assert.equal(result.status, 1);
        assert.equal(fs.existsSync(path.join(root, STATUS_FILE)), false);
    });

    test('node が古ければ、スクリプトを呼ばずに、失敗を記録する', t => {
        const root = createScriptCopy(t);
        const { nodeBin, argumentsFile } = createFakeNode(root, { versionCheckExitCode: 1, exitCode: 0 });

        const result = runShellEntry(root, ['fetch'], { KINDLE_NODE_BIN: nodeBin });

        assert.equal(result.status, 1);
        assert.match(readStatus(root).errorMessage, /node が古すぎます/);
        assert.equal(fs.existsSync(argumentsFile), false);
    });

    test('個人データの保存先がなければ data/ に、プロファイルは既定の場所に、記録は data/ に書くよう、スクリプトを呼ぶ', t => {
        const root = createScriptCopy(t);
        const { nodeBin, argumentsFile } = createFakeNode(root, { versionCheckExitCode: 0, exitCode: 0 });

        const result = runShellEntry(root, ['fetch', '--headed'], { KINDLE_NODE_BIN: nodeBin });

        assert.equal(result.status, 0);
        assert.deepEqual(fs.readFileSync(argumentsFile, 'utf8').trimEnd().split('\n'), [
            'scripts/kindle-fetch/main.mjs', 'fetch', '--headed',
            '--profile-dir', path.join(root, 'home', '.local', 'share', 'book_logs', 'kindle-profile'),
            '--books-file', 'data/kindle.json',
            '--status-file', STATUS_FILE,
            '--time-limit-seconds', '600'
        ]);
    });

    test('.env の制限時間を、スクリプトに渡す', t => {
        const root = createScriptCopy(t);
        const { nodeBin, argumentsFile } = createFakeNode(root, { versionCheckExitCode: 0, exitCode: 0 });
        fs.writeFileSync(path.join(root, '.env'), 'KINDLE_FETCH_TIME_LIMIT_SECONDS=90\n');

        runShellEntry(root, ['fetch'], { KINDLE_NODE_BIN: nodeBin });

        const scriptArguments = fs.readFileSync(argumentsFile, 'utf8').trimEnd().split('\n');
        assert.equal(scriptArguments[scriptArguments.indexOf('--time-limit-seconds') + 1], '90');
    });

    test('.env の制限時間が空なら、既定の 600 秒を、スクリプトに渡す', t => {
        const root = createScriptCopy(t);
        const { nodeBin, argumentsFile } = createFakeNode(root, { versionCheckExitCode: 0, exitCode: 0 });
        fs.writeFileSync(path.join(root, '.env'), 'KINDLE_FETCH_TIME_LIMIT_SECONDS=\n');

        runShellEntry(root, ['fetch'], { KINDLE_NODE_BIN: nodeBin });

        const scriptArguments = fs.readFileSync(argumentsFile, 'utf8').trimEnd().split('\n');
        assert.equal(scriptArguments[scriptArguments.indexOf('--time-limit-seconds') + 1], '600');
    });

    const invalidTimeLimits = [
        ['整数でない', '10"分"'],
        ['0 だ', '0'],
        ['タイマーの待てる長さを超えている', '2147484'],
        ['数として比べるとあふれるほど桁が多い', '99999999999999999999999']
    ];
    for (const [label, timeLimit] of invalidTimeLimits) {
        test(`制限時間が${label}と、スクリプトを呼ばずに、終了コード 1 で終わり、失敗を記録する`, t => {
            const root = createScriptCopy(t);
            const { nodeBin, argumentsFile } = createFakeNode(root, { versionCheckExitCode: 0, exitCode: 0 });

            const result = runShellEntry(root, ['fetch'], { KINDLE_NODE_BIN: nodeBin, KINDLE_FETCH_TIME_LIMIT_SECONDS: timeLimit });

            assert.equal(result.status, 1);
            assert.match(readStatus(root).errorMessage, /KINDLE_FETCH_TIME_LIMIT_SECONDS を、1 以上 2147483 以下の整数/);
            assert.equal(fs.existsSync(argumentsFile), false);
        });
    }

    test('スクリプトが固まって、制限時間を過ぎても終わらなければ、外から止めて、終了コード 1 で終わり、失敗を記録する', t => {
        const root = createScriptCopy(t);
        const nodeBin = path.join(root, 'hanging-node');
        fs.writeFileSync(nodeBin, '#!/bin/bash\nif [ "$1" = "-e" ]; then exit 0; fi\nexec sleep 60\n', { mode: 0o755 });

        const result = runShellEntry(root, ['fetch'], { KINDLE_NODE_BIN: nodeBin, KINDLE_FETCH_TIME_LIMIT_SECONDS: '1' });

        assert.equal(result.status, 1);
        assert.match(readStatus(root).errorMessage, /自分でも終われなかったので、外から止めました/);
    });

    test('login のときも、制限時間が正しくなければ、スクリプトを呼ばずに、終了コード 1 で終わる。取得の失敗としては記録しない', t => {
        const root = createScriptCopy(t);
        const { nodeBin, argumentsFile } = createFakeNode(root, { versionCheckExitCode: 0, exitCode: 0 });

        const result = runShellEntry(root, ['login'], { KINDLE_NODE_BIN: nodeBin, KINDLE_FETCH_TIME_LIMIT_SECONDS: '0' });

        assert.equal(result.status, 1);
        assert.match(result.stderr, /KINDLE_FETCH_TIME_LIMIT_SECONDS/);
        assert.equal(fs.existsSync(path.join(root, STATUS_FILE)), false);
        assert.equal(fs.existsSync(argumentsFile), false);
    });

    test('.env の保存先とプロファイルの場所を使う。環境変数があれば、そちらを優先する', t => {
        const root = createScriptCopy(t);
        const { nodeBin, argumentsFile } = createFakeNode(root, { versionCheckExitCode: 0, exitCode: 0 });
        fs.writeFileSync(path.join(root, '.env'), 'BOOKSHELF_DATA_DIR=/from-env-file\nKINDLE_PROFILE_DIR=/profile-from-env-file\n');

        runShellEntry(root, ['fetch'], { KINDLE_NODE_BIN: nodeBin, KINDLE_PROFILE_DIR: '/profile-from-environment' });

        const scriptArguments = fs.readFileSync(argumentsFile, 'utf8').trimEnd().split('\n');
        assert.equal(scriptArguments[scriptArguments.indexOf('--books-file') + 1], '/from-env-file/kindle.json');
        assert.equal(scriptArguments[scriptArguments.indexOf('--profile-dir') + 1], '/profile-from-environment');
    });

    test('スクリプトが引数の誤りで終わったら、同じ終了コードで終わり、失敗を記録する', t => {
        const root = createScriptCopy(t);
        const { nodeBin } = createFakeNode(root, { versionCheckExitCode: 0, exitCode: 2 });

        const result = runShellEntry(root, ['fech'], { KINDLE_NODE_BIN: nodeBin });

        assert.equal(result.status, 2);
        assert.match(readStatus(root).errorMessage, /引数が正しくありません/);
    });

    test('スクリプトが引数の誤り以外で失敗したら、同じ終了コードで終わり、スクリプトが書いた記録を書き換えない', t => {
        const root = createScriptCopy(t);
        const { nodeBin } = createFakeNode(root, { versionCheckExitCode: 0, exitCode: 1 });

        const result = runShellEntry(root, ['fetch'], { KINDLE_NODE_BIN: nodeBin });

        assert.equal(result.status, 1);
        assert.equal(fs.existsSync(path.join(root, STATUS_FILE)), false);
    });
});

describe('scripts/kindle-fetch/main.mjs', () => {
    /**
     * 写した main.mjs を起動する。
     * @param {string} root - 写したフォルダ
     * @param {string[]} scriptArguments
     */
    function runMain(root, scriptArguments) {
        return spawnSync(process.execPath, [path.join(root, 'scripts', 'kindle-fetch', 'main.mjs'), ...scriptArguments], {
            cwd: root, encoding: 'utf8', timeout: RUN_MAIN_TIMEOUT_MS
        });
    }

    /**
     * 写したフォルダの、ブラウザを起動する部品を、起動がいつまでも終わらないものに置き換える。
     * 待つ間も、プロセスが自然には終わらないようにしておく（実際のブラウザの起動が止まったときと同じ）。
     * @param {string} root - 写したフォルダ
     */
    function replaceBrowserWithHangingOne(root) {
        fs.writeFileSync(path.join(root, 'scripts', 'kindle-fetch', 'browser.mjs'), [
            'async function withBrowserPage() {',
            '    setInterval(() => {}, 1000);',
            '    await new Promise(() => {});',
            '}',
            'export { withBrowserPage };',
            ''
        ].join('\n'));
    }

    test('依存パッケージを読み込めなければ、終了コード 1 で終わり、失敗を記録する', t => {
        const root = createScriptCopy(t);

        const result = runMain(root, [
            'fetch', '--profile-dir', path.join(root, 'profile'), '--books-file', path.join(root, 'data', 'kindle.json'),
            '--status-file', path.join(root, STATUS_FILE), '--time-limit-seconds', '600'
        ]);

        assert.equal(result.status, 1);
        const status = readStatus(root);
        assert.equal(status.succeeded, false);
        assert.match(status.errorMessage, /@playwright\/test/);
        assert.equal(fs.existsSync(path.join(root, 'data', 'kindle.json')), false);
    });

    test('ブラウザの起動が終わらなければ、制限時間で打ち切って、終了コード 1 で終わり、時間切れを失敗として記録する', t => {
        const root = createScriptCopy(t);
        replaceBrowserWithHangingOne(root);
        const startedAtMs = performance.now();

        const result = runMain(root, [
            'fetch', '--profile-dir', path.join(root, 'profile'), '--books-file', path.join(root, 'data', 'kindle.json'),
            '--status-file', path.join(root, STATUS_FILE), '--time-limit-seconds', '1'
        ]);

        assert.equal(result.status, 1);
        // 秒をミリ秒に直し忘れると、指定した時間を待たずに打ち切ってしまう
        assert.ok(performance.now() - startedAtMs >= MILLISECONDS_PER_SECOND, '指定した 1 秒を待たずに打ち切った');
        const status = readStatus(root);
        assert.equal(status.succeeded, false);
        assert.match(status.errorMessage, /制限時間（1 秒）のうちに終わらなかった.*問い合わせは 0 回まで/);
        assert.equal(fs.existsSync(path.join(root, 'data', 'kindle.json')), false);
    });

    test('引数が誤っていれば、何が正しくないかを表示して、終了コード 2 で終わる', t => {
        const root = createScriptCopy(t);

        const result = runMain(root, ['fech']);

        assert.equal(result.status, 2);
        assert.match(result.stderr, /login か fetch/);
    });
});
