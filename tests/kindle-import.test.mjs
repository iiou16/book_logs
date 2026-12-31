// Amazon の「データをリクエスト」のファイルの取り込み（scripts/import-kindle-data.sh と scripts/kindle-import/）のテスト。
// エクスポートは、作り物を、テストごとの一時フォルダに書いて使う。入口は、一時フォルダに写して起動する
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseReadingLogFile } from '../js/domain/reading-log-file.js';
import { buildSessionHistory } from '../js/domain/session-history.js';
import { readLocalReadingLog } from '../scripts/kindle-fetch/reading-record.mjs';
import { syncReadingLogFolders } from '../scripts/kindle-fetch/reading-log-mirror.mjs';
import { readExportSessions, readOwnershipTitles } from '../scripts/kindle-import/amazon-export.mjs';
import { parseCsv } from '../scripts/kindle-import/csv.mjs';
import { KindleExportFormatError, UnreadableSessionImportError } from '../scripts/kindle-import/errors.mjs';
import { importExportSessions } from '../scripts/kindle-import/import-sessions.mjs';

const REPOSITORY_ROOT = path.resolve(import.meta.dirname, '..');
const SESSIONS_FILE = path.join('Kindle.Devices.ReadingSession', 'Kindle.Devices.ReadingSession.csv');
const OWNERSHIP_DIR = 'Digital.Content.Ownership';
const HEADER = 'start_timestamp,end_timestamp,ASIN,purchased_marketplace,preferred_marketplace,device_family,device_serial_number,'
    + 'device_software_version,content_type,total_reading_millis,number_of_page_flips';
/** 読んだ時間のない行（古いアプリ）と、読んだ時間のある行。端末の番号は、引用符ごと入っているものと、そうでないもの */
const UNTIMED_ROW = 'Not Available,2019-05-03T12:30:00Z,B0OLD,,,Kindle for PC,"""SERIAL-OLD""",,E-Book,,';
const TIMED_ROW = '2026-12-01T12:00:00.500Z,2026-12-01T12:30:00Z,B0NEW,www.amazon.co.jp,www.amazon.co.jp,Kindle for PC,SERIAL-NEW,1.0,E-Book,1500000,40';
const CSV = `\uFEFF${[HEADER, UNTIMED_ROW, TIMED_ROW].join('\r\n')}\r\n`;
const OWNERSHIP = JSON.stringify([
    { resource: { resourceType: 'KindleEBook', ASIN: 'B0OLD', 'Product Name': '借りて読んだ本 1 (Japanese Edition)' } },
    { resource: { resourceType: 'KindleEBook', ASIN: 'B0UNREAD', 'Product Name': '読んでいない本' } },
    { resource: { resourceType: 'Other' } }
]);
const CAPTURE = { captureId: '3f9a1c2e', fetchedAt: new Date('2026-12-31T03:00:02.000Z') };
const FILE_NAME = '20261231T030002Z-3f9a1c2e.sessions.json';

/**
 * このテストの間だけ使う、空のフォルダを作る。テストが終わったら消す。
 * @param {import('node:test').TestContext} t
 */
function createTemporaryDir(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kindle-import-test-'));
    t.after(() => fs.rmSync(dir, { recursive: true }));
    return dir;
}

/**
 * 作り物の、広げたエクスポートのフォルダを作る。
 * @param {string} root - 置き場所
 * @param {{csv?: string|null, ownership?: string|null}} [content] - null なら、そのファイルを置かない
 * @returns {string} エクスポートのフォルダ
 */
function writeExport(root, { csv = CSV, ownership = OWNERSHIP } = {}) {
    const exportDir = path.join(root, 'export');
    if (csv !== null) {
        fs.mkdirSync(path.dirname(path.join(exportDir, SESSIONS_FILE)), { recursive: true });
        fs.writeFileSync(path.join(exportDir, SESSIONS_FILE), csv);
    }
    if (ownership !== null) {
        fs.mkdirSync(path.join(exportDir, OWNERSHIP_DIR), { recursive: true });
        fs.writeFileSync(path.join(exportDir, OWNERSHIP_DIR, 'Digital.Content.Ownership.1.json'), ownership);
    }
    return exportDir;
}

describe('parseCsv', () => {
    test('引用符で囲んだ欄の中の、区切り・改行・重ねた引用符を読む。バイト順マークと、空の行は捨てる', () => {
        const rows = parseCsv('\uFEFFa,b\r\n"x,1","say ""hi""\nthere"\r\n\r\n,\n', 'test.csv');

        assert.deepEqual(rows, [['a', 'b'], ['x,1', 'say "hi"\nthere'], ['', '']]);
    });

    test('引用符が閉じていなければ、ファイルの名前を持つ例外にする', () => {
        assert.throws(() => parseCsv('a,"b', 'test.csv'), error => error instanceof KindleExportFormatError && /test\.csv/.test(error.message));
    });
});

describe('readExportSessions（R-過去-1、R-過去-3）', () => {
    test('本、始まりと終わりの日時、読んだ時間、端末を読む。値のない欄は null にする', () => {
        const { sessions, skippedRowCount } = readExportSessions(CSV);

        assert.equal(skippedRowCount, 0);
        assert.deepEqual(sessions.map(({ deviceId, ...rest }) => rest), [
            { asin: 'B0OLD', startedAt: null, endedAt: '2019-05-03T12:30:00.000Z', readingMillis: null, deviceFamily: 'Kindle for PC' },
            { asin: 'B0NEW', startedAt: '2026-12-01T12:00:00.500Z', endedAt: '2026-12-01T12:30:00.000Z', readingMillis: 1500000, deviceFamily: 'Kindle for PC' }
        ]);
    });

    test('端末の番号は、そのまま残さず、端末ごとに決まる名前に置き換える。引用符ごと入っていても、同じ端末は同じ名前になる', () => {
        const quoted = UNTIMED_ROW;
        const plain = UNTIMED_ROW.replace('"""SERIAL-OLD"""', 'SERIAL-OLD').replace('2019-05-03', '2019-05-04');

        const { sessions } = readExportSessions([HEADER, quoted, plain, TIMED_ROW].join('\n'));

        assert.match(sessions[0].deviceId, /^[0-9a-f]{12}$/);
        assert.equal(sessions[0].deviceId, sessions[1].deviceId);
        assert.notEqual(sessions[0].deviceId, sessions[2].deviceId);
        assert.ok(!JSON.stringify(sessions).includes('SERIAL'));
    });

    test('端末の番号のない行は、端末を null にする', () => {
        const { sessions } = readExportSessions([HEADER, UNTIMED_ROW.replace('"""SERIAL-OLD"""', 'Not Available')].join('\n'));

        assert.equal(sessions[0].deviceId, null);
    });

    test('本の ID のない行は、数えて、飛ばす', () => {
        const { sessions, skippedRowCount } = readExportSessions([HEADER, UNTIMED_ROW.replace('B0OLD', 'Not Available'), TIMED_ROW].join('\n'));

        assert.deepEqual([sessions.map(session => session.asin), skippedRowCount], [['B0NEW'], 1]);
    });

    const invalidCases = [
        ['中身が空', '', /中身が空/],
        ['列がない', [HEADER.replace('total_reading_millis', 'reading'), TIMED_ROW].join('\n'), /列がありません: total_reading_millis/],
        ['欄の数が見出しと合わない行がある', [HEADER, TIMED_ROW, 'Not Available,2019-05-03T12:30:00Z,B0OLD'].join('\n'), /3 行目の欄の数（3）が、見出し（11）と合いません/],
        ['終わりの日時がない行がある', [HEADER, TIMED_ROW, TIMED_ROW.replace('2026-12-01T12:30:00Z', 'Not Available')].join('\n'), /3 行目の end_timestamp が、空/],
        ['日時として読めない行がある', [HEADER, TIMED_ROW.replace('2026-12-01T12:30:00Z', '2026/12/01 12:30')].join('\n'), /2 行目の end_timestamp が、日時として読めません/],
        ['ない日付の行がある', [HEADER, TIMED_ROW.replace('2026-12-01T12:30:00Z', '2026-02-30T12:30:00Z')].join('\n'), /2 行目の end_timestamp が、日時として読めません/],
        ['読んだ時間が数でない行がある', [HEADER, TIMED_ROW.replace('1500000', '25min')].join('\n'), /2 行目の total_reading_millis/]
    ];
    for (const [label, csv, pattern] of invalidCases) {
        test(`${label}ときは、読めた行だけを返さずに、場所を持つ例外にする`, () => {
            assert.throws(() => readExportSessions(csv), error => error instanceof KindleExportFormatError && pattern.test(error.message));
        });
    }
});

describe('readOwnershipTitles（R-過去-10）', () => {
    test('asin から題名を読む。言語の版の表記は外す。asin か題名のない項目は入れない', () => {
        const titles = readOwnershipTitles(OWNERSHIP, 'ownership.json');

        assert.deepEqual([...titles], [['B0OLD', '借りて読んだ本 1'], ['B0UNREAD', '読んでいない本']]);
    });

    test('JSON として読めないとき、配列でないときは、ファイルの名前を持つ例外にする', () => {
        for (const text of ['{', '{}']) {
            assert.throws(() => readOwnershipTitles(text, 'ownership.json'),
                error => error instanceof KindleExportFormatError && /ownership\.json/.test(error.message));
        }
    });
});

describe('importExportSessions（R-過去-1〜3）', () => {
    test('控えのフォルダに、読書のセッションの記録を、新しいファイルとして書く。題名は、セッションのある本の分だけ入れる', t => {
        const root = createTemporaryDir(t);
        const readingLogDir = path.join(root, 'reading-log');

        const result = importExportSessions(writeExport(root), readingLogDir, CAPTURE);

        assert.deepEqual(result, {
            fileName: FILE_NAME, existingFileName: null, sessionCount: 2, bookCount: 2, titleCount: 1, skippedRowCount: 0,
            firstEndedAt: '2019-05-03T12:30:00.000Z', lastEndedAt: '2026-12-01T12:30:00.000Z'
        });
        assert.deepEqual(fs.readdirSync(readingLogDir), [FILE_NAME]);
        const { kind, content } = parseReadingLogFile(JSON.parse(fs.readFileSync(path.join(readingLogDir, FILE_NAME), 'utf8')), FILE_NAME);
        assert.equal(kind, 'sessions');
        assert.deepEqual(content.titles, { B0OLD: '借りて読んだ本 1' });
        assert.deepEqual(buildSessionHistory([content], date => date.toISOString().slice(0, 10)).map(entry => [entry.entryId, entry.kind]),
            [['B0OLD:day:2019-05-03', 'read'], ['B0NEW:day:2026-12-01', 'read']]);
    });

    test('本の権利の記録のファイルが複数あれば、すべてから題名を読む', t => {
        const root = createTemporaryDir(t);
        const readingLogDir = path.join(root, 'reading-log');
        const exportDir = writeExport(root);
        fs.writeFileSync(path.join(exportDir, OWNERSHIP_DIR, 'Digital.Content.Ownership.2.json'),
            JSON.stringify([{ resource: { ASIN: 'B0NEW', 'Product Name': '新しい本' } }]));

        const result = importExportSessions(exportDir, readingLogDir, CAPTURE);

        assert.equal(result.titleCount, 2);
        assert.deepEqual(JSON.parse(fs.readFileSync(path.join(readingLogDir, FILE_NAME), 'utf8')).titles, { B0NEW: '新しい本', B0OLD: '借りて読んだ本 1' });
    });

    test('同じエクスポートを、もう 1 度取り込んでも、ファイルを増やさない。前のファイルは、書き換えない', t => {
        const root = createTemporaryDir(t);
        const readingLogDir = path.join(root, 'reading-log');
        const exportDir = writeExport(root);
        importExportSessions(exportDir, readingLogDir, CAPTURE);
        const before = fs.readFileSync(path.join(readingLogDir, FILE_NAME), 'utf8');

        const result = importExportSessions(exportDir, readingLogDir, { captureId: 'aaaaaaaa', fetchedAt: new Date('2027-01-05T00:00:00.000Z') });

        assert.deepEqual([result.fileName, result.existingFileName], [null, FILE_NAME]);
        assert.deepEqual(fs.readdirSync(readingLogDir), [FILE_NAME]);
        assert.equal(fs.readFileSync(path.join(readingLogDir, FILE_NAME), 'utf8'), before);
    });

    test('中身の違うエクスポートを取り込むと、前のファイルを残して、新しいファイルを足す', t => {
        const root = createTemporaryDir(t);
        const readingLogDir = path.join(root, 'reading-log');
        importExportSessions(writeExport(root), readingLogDir, CAPTURE);
        const newerRow = TIMED_ROW.replaceAll('2026-12-01', '2027-01-04');

        const result = importExportSessions(writeExport(root, { csv: [HEADER, UNTIMED_ROW, TIMED_ROW, newerRow].join('\n') }), readingLogDir,
            { captureId: 'aaaaaaaa', fetchedAt: new Date('2027-01-05T00:00:00.000Z') });

        assert.equal(result.fileName, '20270105T000000Z-aaaaaaaa.sessions.json');
        assert.deepEqual(fs.readdirSync(readingLogDir).sort(), [FILE_NAME, '20270105T000000Z-aaaaaaaa.sessions.json']);
    });

    for (const [label, text] of [['JSON として読めない', '{"formatVersion":1'], ['形が合わない', '{"formatVersion":1}']]) {
        test(`控えのフォルダに、${label}記録があるときは、何も書かずに、そのファイルの名前を持つ例外にする`, t => {
            const root = createTemporaryDir(t);
            const readingLogDir = path.join(root, 'reading-log');
            const brokenName = '20261230T000000Z-bbbbbbbb.sessions.json';
            fs.mkdirSync(readingLogDir);
            fs.writeFileSync(path.join(readingLogDir, brokenName), text);

            assert.throws(() => importExportSessions(writeExport(root), readingLogDir, CAPTURE),
                error => error instanceof UnreadableSessionImportError && error.message.includes(brokenName));
            assert.deepEqual(fs.readdirSync(readingLogDir), [brokenName]);
        });
    }

    const brokenExports = [
        ['読書のセッションのファイルがない', { csv: null }, /Kindle\.Devices\.ReadingSession\.csv を読めません/],
        ['本の権利の記録のフォルダがない', { ownership: null }, /Digital\.Content\.Ownership を読めません/],
        ['読めない行がある', { csv: [HEADER, TIMED_ROW, TIMED_ROW.replace('1500000', '-1')].join('\n') }, /3 行目/],
        ['本の権利の記録を読めない', { ownership: '{' }, /JSON として読めません/]
    ];
    for (const [label, content, pattern] of brokenExports) {
        test(`${label}ときは、何も書かずに、理由を持つ例外にする`, t => {
            const root = createTemporaryDir(t);
            const readingLogDir = path.join(root, 'reading-log');

            assert.throws(() => importExportSessions(writeExport(root, content), readingLogDir, CAPTURE),
                error => error instanceof KindleExportFormatError && pattern.test(error.message));
            assert.equal(fs.existsSync(readingLogDir), false);
        });
    }
});

describe('読書のセッションの記録と、読んだ位置の取得', () => {
    /** @param {import('node:test').TestContext} t */
    function createImportedFolder(t) {
        const root = createTemporaryDir(t);
        const localDir = path.join(root, 'data', 'reading-log');
        importExportSessions(writeExport(root), localDir, CAPTURE);
        return { root, localDir };
    }

    test('保存先との写し合いは、読書のセッションの記録も、控えと同じように写す', t => {
        const { root, localDir } = createImportedFolder(t);
        const mirrorDir = path.join(root, 'sync-folder', 'reading-log');
        fs.mkdirSync(path.dirname(mirrorDir));

        assert.deepEqual(syncReadingLogFolders(localDir, mirrorDir), []);

        assert.equal(fs.readFileSync(path.join(mirrorDir, FILE_NAME), 'utf8'), fs.readFileSync(path.join(localDir, FILE_NAME), 'utf8'));
    });

    test('保存先にだけある、読める形でない読書のセッションの記録は、この PC の中へ写さない', t => {
        const { root, localDir } = createImportedFolder(t);
        const mirrorDir = path.join(root, 'sync-folder', 'reading-log');
        const otherName = '20270105T000000Z-aaaaaaaa.sessions.json';
        fs.mkdirSync(mirrorDir, { recursive: true });
        fs.writeFileSync(path.join(mirrorDir, otherName), '{"formatVersion":1');

        const notices = syncReadingLogFolders(localDir, mirrorDir);

        assert.equal(notices.length, 1);
        assert.match(notices[0], /読める形でない/);
        assert.equal(fs.existsSync(path.join(localDir, otherName)), false);
    });

    test('位置の取得が、前の控えを読むときは、読書のセッションの記録を、控えにも、読めないファイルにも数えない', t => {
        const { localDir } = createImportedFolder(t);

        assert.deepEqual(readLocalReadingLog(localDir), { snapshots: [], followups: [], unreadableNames: [] });
    });

    test('読める形でない読書のセッションの記録は、読めないファイルとして知らせる', t => {
        const { localDir } = createImportedFolder(t);
        const brokenName = '20270105T000000Z-aaaaaaaa.sessions.json';
        fs.writeFileSync(path.join(localDir, brokenName), '{}');

        assert.deepEqual(readLocalReadingLog(localDir).unreadableNames, [brokenName]);
    });
});

describe('入口（scripts/import-kindle-data.sh）', () => {
    const EXIT_CODE_INVALID_ARGUMENTS = 2;

    /**
     * 入口のスクリプトを写した、このテストだけのフォルダを作る。
     * @param {import('node:test').TestContext} t
     * @returns {string} 写したフォルダ。リポジトリと同じ並びで scripts/ と js/ を持つ
     */
    function createScriptCopy(t) {
        const root = createTemporaryDir(t);
        for (const relativePath of [
            'scripts/import-kindle-data.sh', 'scripts/_env.sh', 'scripts/kindle-import', 'scripts/kindle-fetch', 'js/package.json', 'js/domain'
        ]) {
            fs.cpSync(path.join(REPOSITORY_ROOT, relativePath), path.join(root, relativePath), { recursive: true });
        }
        return root;
    }

    /**
     * 写した入口を起動する。親の環境は引き継がず、PATH と HOME と、node の場所だけを渡す。
     * @param {string} root - 写したフォルダ
     * @param {string[]} scriptArguments
     * @param {string} [cwd] - 起動するときの作業フォルダ
     */
    function runEntry(root, scriptArguments, cwd = root) {
        return spawnSync('bash', [path.join(root, 'scripts', 'import-kindle-data.sh'), ...scriptArguments], {
            cwd, env: { PATH: process.env.PATH, HOME: path.join(root, 'home'), KINDLE_NODE_BIN: process.execPath }, encoding: 'utf8'
        });
    }

    /** @param {string} root */
    const listReadingLog = root => {
        const dir = path.join(root, 'data', 'reading-log');
        return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
    };

    test('広げたフォルダを渡すと、data/reading-log/ に記録を書き、結果を表示する。場所は、起動したフォルダからの相対でも渡せる', t => {
        const root = createScriptCopy(t);
        const work = createTemporaryDir(t);
        writeExport(work);

        const result = runEntry(root, ['export'], work);

        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stdout, /セッション 2 件（2019-05-03〜2026-12-01）、本 2 冊（題名が分かった本 1 冊）/);
        assert.equal(listReadingLog(root).length, 1);
        assert.match(listReadingLog(root)[0], /^\d{8}T\d{6}Z-[0-9a-f]{8}\.sessions\.json$/);
    });

    test('ZIP を渡すと、使うファイルだけを広げて、取り込む', t => {
        const root = createScriptCopy(t);
        const work = createTemporaryDir(t);
        const exportDir = writeExport(work);
        fs.writeFileSync(path.join(exportDir, 'registration.csv'), 'serial\nSECRET-SERIAL\n');
        const zipPath = path.join(work, 'Kindle.zip');
        const zipped = spawnSync('python3', ['-m', 'zipfile', '-c', zipPath, 'Kindle.Devices.ReadingSession', OWNERSHIP_DIR, 'registration.csv'],
            { cwd: exportDir, encoding: 'utf8' });
        assert.equal(zipped.status, 0, zipped.stderr);

        const result = runEntry(root, [zipPath]);

        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stdout, /セッション 2 件/);
        assert.equal(listReadingLog(root).length, 1);
    });

    test('読めない行のあるエクスポートは、何も書かずに、理由を表示して、終了コード 1 で終わる', t => {
        const root = createScriptCopy(t);
        const work = createTemporaryDir(t);
        const exportDir = writeExport(work, { csv: [HEADER, TIMED_ROW.replace('1500000', 'abc')].join('\n') });

        const result = runEntry(root, [exportDir]);

        assert.equal(result.status, 1);
        assert.match(result.stderr, /❌ .*2 行目の total_reading_millis/);
        assert.deepEqual(listReadingLog(root), []);
    });

    test('使うファイルの入っていない ZIP は、どのファイルがないかを表示して、終了コード 1 で終わる', t => {
        const root = createScriptCopy(t);
        const work = createTemporaryDir(t);
        fs.writeFileSync(path.join(work, 'registration.csv'), 'serial\n');
        const zipPath = path.join(work, 'Other.zip');
        assert.equal(spawnSync('python3', ['-m', 'zipfile', '-c', zipPath, 'registration.csv'], { cwd: work }).status, 0);

        const result = runEntry(root, [zipPath]);

        assert.equal(result.status, 1);
        assert.match(result.stderr, /Kindle\.Devices\.ReadingSession\.csv を読めません/);
    });

    test('ZIP でないファイルは、広げられないことを表示して、終了コード 1 で終わる', t => {
        const root = createScriptCopy(t);
        const filePath = path.join(root, 'not-a-zip.txt');
        fs.writeFileSync(filePath, 'これは ZIP ではない');

        const result = runEntry(root, [filePath]);

        assert.equal(result.status, 1);
        assert.match(result.stderr, /ZIP を広げられません/);
    });

    for (const [label, scriptArguments] of [['引数がない', []], ['引数が多い', ['a', 'b']], ['ない場所を渡した', ['no-such-export']]]) {
        test(`${label}ときは、何も書かずに、終了コード 2 で終わる`, t => {
            const root = createScriptCopy(t);

            const result = runEntry(root, scriptArguments);

            assert.equal(result.status, EXIT_CODE_INVALID_ARGUMENTS);
            assert.match(result.stderr, /❌/);
            assert.deepEqual(listReadingLog(root), []);
        });
    }
});
