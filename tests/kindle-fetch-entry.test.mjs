// Kindle の本の一覧を取得するスクリプトの入口（scripts/fetch-kindle-library.sh と scripts/kindle-fetch/main.mjs）を、
// 一時フォルダに写して起動して確かめるテスト。
// 写しには依存パッケージ（Playwright）がないので、ブラウザは起動せず、Amazon にも通信しない
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { parseKindleFetchStatus } from '../js/domain/kindle-fetch-status.js';
import { parseReadingFetchStatus } from '../js/domain/reading-fetch-status.js';

const REPOSITORY_ROOT = path.resolve(import.meta.dirname, '..');
const STATUS_FILE = path.join('data', 'kindle-fetch-status.json');
const READING_STATUS_FILE = path.join('data', 'reading-fetch-status.json');
const LOCK_FILE = path.join('data', 'kindle-fetch.lock');
const WEBHOOK_URL = 'https://hooks.slack.com/services/T000/B000/secret';
/** ほかの取得かサインインの途中で、断られたときの終了コード */
const EXIT_CODE_BUSY = 75;
/** flock コマンドがないときの終了コード */
const EXIT_CODE_LOCK_UNAVAILABLE = 69;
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
        const nodeBin = path.join(root, 'recording-then-failing-node');
        const writtenStatus = '{"attemptedAt":"2026-12-30T15:30:02.000Z","succeeded":false,"bookCount":null,"errorMessage":"スクリプトが書いた理由"}';
        fs.writeFileSync(nodeBin, `#!/bin/bash\nif [ "$1" = "-e" ]; then exit 0; fi\nprintf '%s' '${writtenStatus}' > ${STATUS_FILE}\nexit 1\n`, { mode: 0o755 });

        const result = runShellEntry(root, ['fetch'], { KINDLE_NODE_BIN: nodeBin });

        assert.equal(result.status, 1);
        assert.equal(fs.readFileSync(path.join(root, STATUS_FILE), 'utf8'), writtenStatus);
    });

    for (const [command, statusFile] of [['fetch', STATUS_FILE], ['fetch-reading', READING_STATUS_FILE]]) {
        test(`${command} のスクリプトが、結果を記録せずに失敗で終わったら（途中で落ちた、など）、前の成功の記録を残さずに、失敗を記録する`, t => {
            const root = createScriptCopy(t);
            fs.mkdirSync(path.join(root, 'data'), { recursive: true });
            fs.writeFileSync(path.join(root, statusFile), '{"attemptedAt":"2026-12-29T15:30:02.000Z","captureId":"3f9a1c2e","succeeded":true,"bookCount":2,"errorMessage":null,"notices":[]}');
            const { nodeBin } = createFakeNode(root, { versionCheckExitCode: 0, exitCode: 134 });

            const result = runShellEntry(root, [command], { KINDLE_NODE_BIN: nodeBin });

            assert.equal(result.status, 134);
            const status = JSON.parse(fs.readFileSync(path.join(root, statusFile), 'utf8'));
            assert.equal(status.succeeded, false);
            assert.match(status.errorMessage, /結果を記録せずに、失敗で終わりました/);
        });
    }

    test('login のスクリプトが失敗で終わっても、取得の記録は書かない', t => {
        const root = createScriptCopy(t);
        const { nodeBin } = createFakeNode(root, { versionCheckExitCode: 0, exitCode: 1 });

        const result = runShellEntry(root, ['login'], { KINDLE_NODE_BIN: nodeBin });

        assert.equal(result.status, 1);
        assert.equal(fs.existsSync(path.join(root, STATUS_FILE)), false);
    });
});

describe('scripts/fetch-kindle-library.sh: 取得とサインインのロック', () => {
    /**
     * ロックを持ったまま、合図を受けるまで終わらないプロセスを起動する。テストが終わったら止める。
     * @param {import('node:test').TestContext} t
     * @param {string} root - 写したフォルダ
     */
    function holdLock(t, root) {
        const lockPath = path.join(root, LOCK_FILE);
        const holder = spawn('flock', [lockPath, 'sleep', '60'], { stdio: 'ignore' });
        t.after(() => holder.kill());
        // ロックを取り終えるまで待つ
        const deadlineMs = performance.now() + RUN_MAIN_TIMEOUT_MS;
        while (spawnSync('flock', ['--nonblock', lockPath, 'true']).status === 0) {
            assert.ok(performance.now() < deadlineMs, 'ロックを取り終えなかった');
        }
    }

    for (const command of ['login', 'fetch', 'fetch-reading']) {
        test(`ほかの取得かサインインの途中に ${command} を始めると、スクリプトを呼ばず、何も記録せずに、終了コード 75 で終わる`, t => {
            const root = createScriptCopy(t);
            const { nodeBin, argumentsFile } = createFakeNode(root, { versionCheckExitCode: 0, exitCode: 0 });
            holdLock(t, root);

            const result = runShellEntry(root, [command], { KINDLE_NODE_BIN: nodeBin, KINDLE_READING_SLACK_WEBHOOK_URL: WEBHOOK_URL });

            assert.equal(result.status, EXIT_CODE_BUSY);
            assert.match(result.stderr, /ほかの取得かサインインの途中です/);
            assert.equal(fs.existsSync(argumentsFile), false);
            assert.equal(fs.existsSync(path.join(root, STATUS_FILE)), false);
            assert.equal(fs.existsSync(path.join(root, READING_STATUS_FILE)), false);
        });
    }

    test('断られた取得は、先の取得が書いた記録を、書き換えない', t => {
        const root = createScriptCopy(t);
        const previousStatus = '{"attemptedAt":"2026-12-30T15:30:02.000Z","captureId":"3f9a1c2e","succeeded":true,"bookCount":2,"errorMessage":null,"notices":[]}';
        fs.writeFileSync(path.join(root, READING_STATUS_FILE), previousStatus);
        holdLock(t, root);

        runShellEntry(root, ['fetch-reading'], { KINDLE_NODE_BIN: '/nonexistent/node' });

        assert.equal(fs.readFileSync(path.join(root, READING_STATUS_FILE), 'utf8'), previousStatus);
    });

    test('flock コマンドがなければ、何も記録せずに、終了コード 69 で終わる', t => {
        const root = createScriptCopy(t);
        const binDir = path.join(root, 'bin-without-flock');
        fs.mkdirSync(binDir);
        for (const command of ['bash', 'dirname', 'date', 'mkdir', 'timeout']) {
            fs.symlinkSync(spawnSync('bash', ['-c', `command -v ${command}`], { encoding: 'utf8' }).stdout.trim(), path.join(binDir, command));
        }

        const result = spawnSync(path.join(binDir, 'bash'), [path.join(root, 'scripts', 'fetch-kindle-library.sh'), 'fetch-reading'], {
            env: { PATH: binDir, HOME: path.join(root, 'home') }, encoding: 'utf8'
        });

        assert.equal(result.status, EXIT_CODE_LOCK_UNAVAILABLE);
        assert.match(result.stderr, /flock コマンドが見つかりません/);
        assert.equal(fs.existsSync(path.join(root, READING_STATUS_FILE)), false);
    });

    test('ほかの取得の途中ではないのにロックできなければ、「途中」とは答えず、何も記録せずに、終了コード 69 で終わる', t => {
        const root = createScriptCopy(t);
        const binDir = path.join(root, 'bin-with-failing-flock');
        fs.mkdirSync(binDir);
        // ロックを使えない場所のときと同じく、競合の終了コードではない失敗で終わる flock
        fs.writeFileSync(path.join(binDir, 'flock'), '#!/bin/bash\nexit 1\n', { mode: 0o755 });

        const result = spawnSync('bash', [path.join(root, 'scripts', 'fetch-kindle-library.sh'), 'fetch-reading'], {
            env: { PATH: `${binDir}:${process.env.PATH}`, HOME: path.join(root, 'home') }, encoding: 'utf8'
        });

        assert.equal(result.status, EXIT_CODE_LOCK_UNAVAILABLE);
        assert.match(result.stderr, /ロックできません（flock の終了コード 1）/);
        assert.doesNotMatch(result.stderr, /ほかの取得かサインインの途中/);
        assert.equal(fs.existsSync(path.join(root, READING_STATUS_FILE)), false);
    });

    test('ロックのファイルを開けなければ、何も記録せずに、終了コード 69 で終わる', t => {
        const root = createScriptCopy(t);
        // ロックのファイルのはずの場所に、フォルダがある
        fs.mkdirSync(path.join(root, LOCK_FILE), { recursive: true });

        const result = runShellEntry(root, ['fetch-reading'], { KINDLE_NODE_BIN: '/nonexistent/node' });

        assert.equal(result.status, EXIT_CODE_LOCK_UNAVAILABLE);
        assert.match(result.stderr, /kindle-fetch\.lock を開けません/);
        assert.equal(fs.existsSync(path.join(root, READING_STATUS_FILE)), false);
    });

    test('取得のスクリプトは、ロックを引き継いで動く（入口だけが止められても、ロックが外れない）', t => {
        const root = createScriptCopy(t);
        const nodeBin = path.join(root, 'lock-checking-node');
        const resultFile = path.join(root, 'lock-check.txt');
        // 取得のスクリプトの代わりに、別の口から同じロックを取れるかを試して、結果を書き出す
        fs.writeFileSync(nodeBin, [
            '#!/bin/bash', 'if [ "$1" = "-e" ]; then exit 0; fi',
            `if flock --nonblock "${path.join(root, LOCK_FILE)}" true; then echo free > "${resultFile}"; else echo held > "${resultFile}"; fi`,
            `ls /proc/$$/fd > "${resultFile}.fds"`, ''
        ].join('\n'), { mode: 0o755 });

        runShellEntry(root, ['fetch'], { KINDLE_NODE_BIN: nodeBin });

        assert.equal(fs.readFileSync(resultFile, 'utf8').trim(), 'held');
        assert.ok(fs.readFileSync(`${resultFile}.fds`, 'utf8').split('\n').includes('9'), '取得のスクリプトが、ロックのファイルを引き継いでいない');
    });
});

describe('scripts/fetch-kindle-library.sh: fetch-reading', () => {
    /**
     * 写したフォルダに書かれた、読んだ位置の取得の記録を、アプリと同じ読み方で読む。
     * @param {string} root
     */
    function readReadingStatus(root) {
        return parseReadingFetchStatus(JSON.parse(fs.readFileSync(path.join(root, READING_STATUS_FILE), 'utf8')));
    }

    /**
     * node の代わりに呼ばれて、呼ばれるたびに、受け取った引数を 1 行に書き足すプログラムを作る。
     * @param {string} root - 写したフォルダ
     * @param {number} exitCode - 取得のスクリプトの呼び出しに返す終了コード
     * @returns {{nodeBin: string, callsFile: string}}
     */
    function createCallRecordingNode(root, exitCode) {
        const nodeBin = path.join(root, 'recording-node');
        const callsFile = path.join(root, 'node-calls.txt');
        fs.writeFileSync(nodeBin, [
            '#!/bin/bash', 'if [ "$1" = "-e" ]; then exit 0; fi',
            `echo "$* url=\${KINDLE_READING_SLACK_WEBHOOK_URL:-}" >> "${callsFile}"`,
            `if [ "$1" = "scripts/kindle-fetch/main.mjs" ]; then exit ${exitCode}; fi`, ''
        ].join('\n'), { mode: 0o755 });
        return { nodeBin, callsFile };
    }

    test('控えのフォルダ、冊数の上限、読んだ位置の取得の記録の場所を、スクリプトに渡す', t => {
        const root = createScriptCopy(t);
        const { nodeBin, argumentsFile } = createFakeNode(root, { versionCheckExitCode: 0, exitCode: 0 });

        const result = runShellEntry(root, ['fetch-reading', '--sign-in-if-needed'], { KINDLE_NODE_BIN: nodeBin });

        assert.equal(result.status, 0);
        assert.deepEqual(fs.readFileSync(argumentsFile, 'utf8').trimEnd().split('\n'), [
            'scripts/kindle-fetch/main.mjs', 'fetch-reading', '--sign-in-if-needed',
            '--profile-dir', path.join(root, 'home', '.local', 'share', 'book_logs', 'kindle-profile'),
            '--books-file', 'data/kindle.json',
            '--status-file', READING_STATUS_FILE,
            '--time-limit-seconds', '600',
            '--reading-log-dir', 'data/reading-log', '--reading-book-count', '50'
        ]);
    });

    test('個人データの保存先があれば、その中の reading-log を、写しのフォルダとして渡す。控えのフォルダは、この PC の中のままにする', t => {
        const root = createScriptCopy(t);
        const { nodeBin, argumentsFile } = createFakeNode(root, { versionCheckExitCode: 0, exitCode: 0 });

        runShellEntry(root, ['fetch-reading'], { KINDLE_NODE_BIN: nodeBin, BOOKSHELF_DATA_DIR: '/sync-folder', KINDLE_READING_BOOK_COUNT: '7' });

        const scriptArguments = fs.readFileSync(argumentsFile, 'utf8').trimEnd().split('\n');
        assert.equal(scriptArguments[scriptArguments.indexOf('--reading-log-dir') + 1], 'data/reading-log');
        assert.equal(scriptArguments[scriptArguments.indexOf('--reading-log-mirror-dir') + 1], '/sync-folder/reading-log');
        assert.equal(scriptArguments[scriptArguments.indexOf('--reading-book-count') + 1], '7');
    });

    for (const bookCount of ['0', '51', '5冊', '100']) {
        test(`冊数の上限が ${bookCount} なら、スクリプトを呼ばずに、読んだ位置の取得の失敗として記録する`, t => {
            const root = createScriptCopy(t);
            const { nodeBin, argumentsFile } = createFakeNode(root, { versionCheckExitCode: 0, exitCode: 0 });

            const result = runShellEntry(root, ['fetch-reading'], { KINDLE_NODE_BIN: nodeBin, KINDLE_READING_BOOK_COUNT: bookCount });

            assert.equal(result.status, 1);
            assert.match(readReadingStatus(root).errorMessage, /KINDLE_READING_BOOK_COUNT を、1 以上 50 以下の整数/);
            assert.equal(fs.existsSync(argumentsFile), false);
            assert.equal(fs.existsSync(path.join(root, STATUS_FILE)), false);
        });
    }

    test('node が見つからなければ、読んだ位置の取得の記録に、アプリが読める形で失敗を書く', t => {
        const root = createScriptCopy(t);

        const result = runShellEntry(root, ['fetch-reading'], { KINDLE_NODE_BIN: '/nonexistent/node' });

        assert.equal(result.status, 1);
        const status = readReadingStatus(root);
        assert.equal(status.succeeded, false);
        assert.equal(status.captureId, null);
        assert.deepEqual(status.notices, []);
        assert.equal(fs.existsSync(path.join(root, STATUS_FILE)), false);
    });

    test('スクリプトが固まって、外から止めたときは、位置の控えは保存できていることがあると記録する', t => {
        const root = createScriptCopy(t);
        const nodeBin = path.join(root, 'hanging-node');
        fs.writeFileSync(nodeBin, '#!/bin/bash\nif [ "$1" = "-e" ]; then exit 0; fi\nexec sleep 60\n', { mode: 0o755 });

        const result = runShellEntry(root, ['fetch-reading'], { KINDLE_NODE_BIN: nodeBin, KINDLE_FETCH_TIME_LIMIT_SECONDS: '1' });

        assert.equal(result.status, 1);
        assert.match(readReadingStatus(root).errorMessage, /読んだ位置の取得が、制限時間を過ぎても.*位置の控えは、止める前に保存できていることがあります/);
    });

    test('Slack の送り先があれば、取得の初めに、送らない呼び出しを、終わりに、送る呼び出しをする。送り先は、引数に出さない', t => {
        const root = createScriptCopy(t);
        const { nodeBin, callsFile } = createCallRecordingNode(root, 1);

        const result = runShellEntry(root, ['fetch-reading'], { KINDLE_NODE_BIN: nodeBin, KINDLE_READING_SLACK_WEBHOOK_URL: WEBHOOK_URL });

        assert.equal(result.status, 1);
        const calls = fs.readFileSync(callsFile, 'utf8').trimEnd().split('\n');
        const notifyArguments = `scripts/kindle-fetch/notify-reading-fetch.mjs --status-file ${READING_STATUS_FILE} --state-file data/reading-fetch-notify-state.json`;
        assert.equal(calls.length, 3);
        assert.equal(calls[0], `${notifyArguments} url=${WEBHOOK_URL}`);
        assert.match(calls[1], /^scripts\/kindle-fetch\/main\.mjs fetch-reading /);
        assert.equal(calls[2], `${notifyArguments} --deliver url=${WEBHOOK_URL}`);
        assert.doesNotMatch(calls[1].split(' url=')[0], /hooks\.slack\.com/);
    });

    test('入口が自分で記録した失敗（設定の誤り）も、終わりに、Slack へ送る呼び出しをする', t => {
        const root = createScriptCopy(t);
        const { nodeBin, callsFile } = createCallRecordingNode(root, 0);

        const result = runShellEntry(root, ['fetch-reading'], {
            KINDLE_NODE_BIN: nodeBin, KINDLE_READING_SLACK_WEBHOOK_URL: WEBHOOK_URL, KINDLE_READING_BOOK_COUNT: '0'
        });

        assert.equal(result.status, 1);
        assert.equal(readReadingStatus(root).succeeded, false);
        const calls = fs.readFileSync(callsFile, 'utf8').trimEnd().split('\n');
        assert.match(calls.at(-1), /^scripts\/kindle-fetch\/notify-reading-fetch\.mjs .* --deliver /);
        assert.equal(calls.some(call => call.startsWith('scripts/kindle-fetch/main.mjs')), false);
    });

    test('Slack の送り先がなければ、知らせのスクリプトを呼ばない', t => {
        const root = createScriptCopy(t);
        const { nodeBin, callsFile } = createCallRecordingNode(root, 0);

        runShellEntry(root, ['fetch-reading'], { KINDLE_NODE_BIN: nodeBin });

        const calls = fs.readFileSync(callsFile, 'utf8').trimEnd().split('\n');
        assert.equal(calls.length, 1);
        assert.match(calls[0], /^scripts\/kindle-fetch\/main\.mjs /);
    });

    test('fetch では、Slack の送り先があっても、知らせのスクリプトを呼ばない', t => {
        const root = createScriptCopy(t);
        const { nodeBin, callsFile } = createCallRecordingNode(root, 0);

        runShellEntry(root, ['fetch'], { KINDLE_NODE_BIN: nodeBin, KINDLE_READING_SLACK_WEBHOOK_URL: WEBHOOK_URL });

        assert.equal(fs.readFileSync(callsFile, 'utf8').trimEnd().split('\n').length, 1);
    });

    test('Slack の送り先が Incoming Webhook の形でなければ、取得を始めずに失敗を記録し、書かれていた値は、記録にも表示にも出さない', t => {
        const root = createScriptCopy(t);
        const { nodeBin, callsFile } = createCallRecordingNode(root, 0);

        const result = runShellEntry(root, ['fetch-reading'], { KINDLE_NODE_BIN: nodeBin, KINDLE_READING_SLACK_WEBHOOK_URL: 'https://example.com/secret-hook' });

        assert.equal(result.status, 1);
        assert.match(readReadingStatus(root).errorMessage, /KINDLE_READING_SLACK_WEBHOOK_URL/);
        assert.doesNotMatch(readReadingStatus(root).errorMessage + result.stderr, /secret-hook/);
        assert.equal(fs.existsSync(callsFile), false);
    });

    test('知らせのスクリプトが失敗しても、取得の終了コードを変えない', t => {
        const root = createScriptCopy(t);
        const nodeBin = path.join(root, 'notify-failing-node');
        fs.writeFileSync(nodeBin, [
            '#!/bin/bash', 'if [ "$1" = "-e" ]; then exit 0; fi',
            'if [ "$1" = "scripts/kindle-fetch/notify-reading-fetch.mjs" ]; then exit 1; fi', 'exit 0', ''
        ].join('\n'), { mode: 0o755 });

        const result = runShellEntry(root, ['fetch-reading'], { KINDLE_NODE_BIN: nodeBin, KINDLE_READING_SLACK_WEBHOOK_URL: WEBHOOK_URL });

        assert.equal(result.status, 0);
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

    test('fetch-reading で、依存パッケージを読み込めなければ、終了コード 1 で終わり、読んだ位置の取得の失敗として記録する', t => {
        const root = createScriptCopy(t);

        const result = runMain(root, [
            'fetch-reading', '--profile-dir', path.join(root, 'profile'), '--books-file', path.join(root, 'data', 'kindle.json'),
            '--status-file', path.join(root, READING_STATUS_FILE), '--time-limit-seconds', '600',
            '--reading-log-dir', path.join(root, 'data', 'reading-log'), '--reading-book-count', '50'
        ]);

        assert.equal(result.status, 1);
        const status = parseReadingFetchStatus(JSON.parse(fs.readFileSync(path.join(root, READING_STATUS_FILE), 'utf8')));
        assert.equal(status.succeeded, false);
        assert.match(status.errorMessage, /@playwright\/test/);
        assert.deepEqual(fs.readdirSync(path.join(root, 'data', 'reading-log')), []);
    });

    /**
     * 写したフォルダの、ブラウザを起動する部品を、起動の引数と開いた画面を書き出して、作り物の画面を渡すものに置き換える。
     * 作り物の画面は、「最近の順」に漫画 1 冊と小説 1 冊を返し、本の画面と、読んだ日を返す。
     * @param {string} root - 写したフォルダ
     * @returns {string} 起動の引数と、開いた画面の URL を、JSON で書き出すファイル
     */
    function replaceBrowserWithRecordingOne(root) {
        const recordFile = path.join(root, 'browser-record.json');
        fs.writeFileSync(path.join(root, 'scripts', 'kindle-fetch', 'browser.mjs'), String.raw`
import fs from 'node:fs';
async function withBrowserPage(launch, usePage) {
    const record = { launch, openedUrls: [], requestedUrls: [] };
    let currentUrl = 'about:blank';
    const page = {
        goto: async url => { currentUrl = url; record.openedUrls.push(url); },
        url: () => currentUrl,
        evaluate: async (pageFunction, argument) => {
            if (argument === undefined) {
                return ['2026-12-28', '2026-12-29'];
            }
            record.requestedUrls.push(argument.target);
            if (argument.target.includes('sortType=recency')) {
                const itemsList = [{ asin: 'B0MANGA', mangaOrComicAsin: true }, { asin: 'B0NOVEL', mangaOrComicAsin: false }];
                return { outcome: 'ok', status: 200, text: JSON.stringify({ itemsList }) };
            }
            const text = argument.target.includes('/manga/') ? '{"mrpr":461}' : '{\\x22mostRecentPositionRead\\x22:117730}{\\x22endReadingPosition\\x22:118391}';
            return { outcome: 'ok', status: 200, text };
        }
    };
    try {
        return await usePage(page);
    } finally {
        fs.writeFileSync(${JSON.stringify(recordFile)}, JSON.stringify(record));
    }
}
export { withBrowserPage };
`);
        return recordFile;
    }

    test('fetch-reading は、画面を出すブラウザで、Kindle for Web の一覧と本の画面、Amazon の読書インサイトを使い、控えを書く', t => {
        const root = createScriptCopy(t);
        const recordFile = replaceBrowserWithRecordingOne(root);
        const readingLogDir = path.join(root, 'data', 'reading-log');

        const result = runMain(root, [
            'fetch-reading', '--profile-dir', path.join(root, 'profile'), '--books-file', path.join(root, 'data', 'kindle.json'),
            '--status-file', path.join(root, READING_STATUS_FILE), '--time-limit-seconds', '600',
            '--reading-log-dir', readingLogDir, '--reading-book-count', '50'
        ]);

        assert.equal(result.status, 0, result.stderr);
        const record = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
        // 画面なしのブラウザでは、漫画の位置を受け取れない
        assert.deepEqual(record.launch, { profileDir: path.join(root, 'profile'), headless: false });
        assert.deepEqual(record.openedUrls, ['https://read.amazon.co.jp/kindle-library', 'https://www.amazon.co.jp/kindle/reading/insights']);
        assert.deepEqual(record.requestedUrls.slice(1, 3), ['https://read.amazon.co.jp/manga/B0MANGA', 'https://read.amazon.co.jp/?asin=B0NOVEL']);
        const status = parseReadingFetchStatus(JSON.parse(fs.readFileSync(path.join(root, READING_STATUS_FILE), 'utf8')));
        assert.equal(status.succeeded, true);
        assert.equal(status.bookCount, 2);
        const names = fs.readdirSync(readingLogDir).sort();
        assert.equal(names.length, 2);
        const followup = JSON.parse(fs.readFileSync(path.join(readingLogDir, names.find(name => name.endsWith('.followup.json'))), 'utf8'));
        assert.deepEqual(followup.daysRead.days, ['2026-12-28', '2026-12-29']);
    });

    /**
     * 写したフォルダの、ブラウザを起動する部品を、購入済みの本 2 冊と、Kindle for Web の「最近の順」を返す、作り物の画面を渡すものに置き換える。
     * 「最近の順」には、1 冊目だけが、漫画として入っている。
     * @param {string} root - 写したフォルダ
     * @param {number} recencyStatus - 「最近の順」の問い合わせに返す、HTTP の状態
     * @returns {string} 開いた画面の URL を、JSON で書き出すファイル
     */
    function replaceBrowserWithOwnedBooksOne(root, recencyStatus) {
        const recordFile = path.join(root, 'browser-record.json');
        fs.writeFileSync(path.join(root, 'scripts', 'kindle-fetch', 'browser.mjs'), String.raw`
import fs from 'node:fs';
async function withBrowserPage(launch, usePage) {
    const record = { openedUrls: [] };
    let currentUrl = 'about:blank';
    const createItem = asin => ({ asin, title: asin, authors: '著者', acquiredTime: 1 });
    const page = {
        goto: async url => { currentUrl = url; record.openedUrls.push(url); },
        url: () => currentUrl,
        evaluate: async (pageFunction, argument) => {
            if (argument === undefined) {
                return 'token';
            }
            if (argument.url !== undefined) {
                const items = [createItem('B0LISTED'), createItem('B0UNLISTED')];
                return { timedOut: false, status: 200, text: JSON.stringify({ GetContentOwnershipData: { numberOfItems: 2, items } }) };
            }
            const itemsList = [{ asin: 'B0LISTED', mangaOrComicAsin: true }];
            return { outcome: 'ok', status: ${recencyStatus}, text: JSON.stringify({ itemsList }) };
        }
    };
    try {
        return await usePage(page);
    } finally {
        fs.writeFileSync(${JSON.stringify(recordFile)}, JSON.stringify(record));
    }
}
export { withBrowserPage };
`);
        return recordFile;
    }

    /**
     * 写したフォルダで、fetch を起動する。
     * @param {string} root - 写したフォルダ
     * @returns {import('node:child_process').SpawnSyncReturns<string>}
     */
    function runFetchCommand(root) {
        return runMain(root, [
            'fetch', '--profile-dir', path.join(root, 'profile'), '--books-file', path.join(root, 'data', 'kindle.json'),
            '--status-file', path.join(root, STATUS_FILE), '--time-limit-seconds', '600'
        ]);
    }

    const KINDLE_LIBRARY_URL = 'https://read.amazon.co.jp/kindle-library';

    test('fetch は、購入済みの本の一覧の後に、Kindle for Web の一覧から、漫画かどうかの値を受け取って書く。値がそろえば、次は開かない（R-決まり-8）', t => {
        const root = createScriptCopy(t);
        const recordFile = replaceBrowserWithOwnedBooksOne(root, 200);

        const first = runFetchCommand(root);
        const firstOpenedUrls = JSON.parse(fs.readFileSync(recordFile, 'utf8')).openedUrls;
        const second = runFetchCommand(root);
        const secondOpenedUrls = JSON.parse(fs.readFileSync(recordFile, 'utf8')).openedUrls;

        assert.equal(first.status, 0, first.stderr);
        assert.equal(second.status, 0, second.stderr);
        const books = JSON.parse(fs.readFileSync(path.join(root, 'data', 'kindle.json'), 'utf8'));
        assert.deepEqual(books.map(book => [book.asin, book.mangaOrComic]), [['B0LISTED', true], ['B0UNLISTED', null]]);
        assert.equal(firstOpenedUrls.includes(KINDLE_LIBRARY_URL), true);
        assert.equal(secondOpenedUrls.includes(KINDLE_LIBRARY_URL), false);
        assert.deepEqual(parseKindleFetchStatus(readStatus(root)).notices, []);
    });

    test('fetch は、漫画かどうかの値を受け取れなくても、本の一覧を書いて成功で終わり、受け取れなかったことを記録に残す（R-決まり-8）', t => {
        const root = createScriptCopy(t);
        replaceBrowserWithOwnedBooksOne(root, 500);

        const result = runFetchCommand(root);

        assert.equal(result.status, 0, result.stderr);
        const books = JSON.parse(fs.readFileSync(path.join(root, 'data', 'kindle.json'), 'utf8'));
        assert.deepEqual(books.map(book => [book.asin, Object.hasOwn(book, 'mangaOrComic')]), [['B0LISTED', false], ['B0UNLISTED', false]]);
        const status = parseKindleFetchStatus(readStatus(root));
        assert.equal(status.succeeded, true);
        assert.equal(status.notices.length, 1);
        assert.match(status.notices[0], /2 冊について受け取れませんでした/);
    });

    test('引数が誤っていれば、何が正しくないかを表示して、終了コード 2 で終わる', t => {
        const root = createScriptCopy(t);

        const result = runMain(root, ['fech']);

        assert.equal(result.status, 2);
        assert.match(result.stderr, /login・fetch・fetch-reading のどれか 1 つ/);
    });
});

describe('scripts/kindle-fetch/notify-reading-fetch.mjs', () => {
    /**
     * 知らせのスクリプトを、本物の node で起動して、終わるのを待つ。
     * 送り先のサーバーが、このプロセスの中にあるので、終わるまで止まって待つ起動のしかたは使えない。
     * @param {string} root - 写したフォルダ
     * @param {string[]} scriptArguments
     * @param {string} webhookUrl - 環境変数で渡す送り先
     * @returns {Promise<{status: number|null, output: string}>}
     */
    function runNotify(root, scriptArguments, webhookUrl) {
        return new Promise((resolve, reject) => {
            const child = spawn(process.execPath, [path.join(root, 'scripts', 'kindle-fetch', 'notify-reading-fetch.mjs'), ...scriptArguments], {
                cwd: root, env: { PATH: process.env.PATH, KINDLE_READING_SLACK_WEBHOOK_URL: webhookUrl }
            });
            let output = '';
            child.stdout.on('data', chunk => { output += chunk; });
            child.stderr.on('data', chunk => { output += chunk; });
            child.on('error', reject);
            child.on('close', status => resolve({ status, output }));
        });
    }

    test('失敗の記録を、環境変数の送り先へ、1 件送り、次の呼び出しでは、同じ失敗を送らない。送り先は表示しない', async t => {
        const root = createScriptCopy(t);
        const received = [];
        const server = http.createServer((request, response) => {
            let body = '';
            request.on('data', chunk => { body += chunk; });
            request.on('end', () => { received.push({ path: request.url, body: JSON.parse(body) }); response.end('ok'); });
        });
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        t.after(() => server.close());
        const webhookUrl = `http://127.0.0.1:${server.address().port}/services/T000/B000/secret`;
        fs.writeFileSync(path.join(root, READING_STATUS_FILE), JSON.stringify({
            attemptedAt: '2026-12-29T15:30:02.000Z', captureId: null, succeeded: false, bookCount: null,
            errorMessage: 'Amazon にサインインしていません', notices: []
        }));
        const scriptArguments = ['--status-file', READING_STATUS_FILE, '--state-file', path.join('data', 'reading-fetch-notify-state.json'), '--deliver'];

        const first = await runNotify(root, scriptArguments, webhookUrl);
        const second = await runNotify(root, scriptArguments, webhookUrl);

        assert.equal(first.status, 0, first.output);
        assert.equal(second.status, 0, second.output);
        assert.equal(received.length, 1);
        assert.equal(received[0].path, '/services/T000/B000/secret');
        assert.match(received[0].body.text, /Amazon にサインインしていません/);
        assert.doesNotMatch(first.output + second.output, /127\.0\.0\.1|secret/);
    });

    test('送り先がなければ、理由を表示して、終了コード 1 で終わる', async t => {
        const root = createScriptCopy(t);

        const result = await runNotify(root, ['--status-file', READING_STATUS_FILE, '--state-file', path.join('data', 'state.json')], '');

        assert.equal(result.status, 1);
        assert.match(result.output, /KINDLE_READING_SLACK_WEBHOOK_URL が要ります/);
    });
});
