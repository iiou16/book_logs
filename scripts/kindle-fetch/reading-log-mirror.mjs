// この PC の中の控えのフォルダと、保存先の写しを比べて、片方にしかないファイルを写す
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { InvalidReadingLogFileError } from '../../js/domain/errors.js';
import { findReadingLogFileKindOrNull, parseReadingFollowup, parseReadingSnapshot } from '../../js/domain/reading-log.js';
import { ReadingLogFileExistsError, ReadingLogSyncError, isFileOperationError } from './errors.mjs';
import { copyAsNewFile, writeAsNewFile } from './json-file.mjs';

const MILLISECONDS_PER_SECOND = 1000;

/**
 * フォルダの中の、控えか、取得の後の記録の形の名前を返す。
 * @param {string} dir - なければ、空として扱う
 * @returns {string[]}
 */
function listReadingLogNames(dir) {
    if (!fs.existsSync(dir)) {
        return [];
    }
    return fs.readdirSync(dir).filter(name => findReadingLogFileKindOrNull(name) !== null);
}

/**
 * 片方のフォルダにしかないファイルを、もう片方へ写す。
 * @param {string} sourceDir
 * @param {string} destinationDir
 * @param {readonly string[]} names - 写すファイルの名前
 * @returns {string[]} 写せなかったファイルについての知らせ
 */
function copyMissingFiles(sourceDir, destinationDir, names) {
    const notices = [];
    for (const name of names) {
        try {
            copyAsNewFile(path.join(sourceDir, name), path.join(destinationDir, name));
        } catch (error) {
            // 写せなかったファイルは、次の取得で写る。1 つの失敗で、位置の取得をやめないように、知らせに変える
            if (!(error instanceof ReadingLogFileExistsError) && !isFileOperationError(error)) {
                throw error;
            }
            notices.push(`控えのファイル ${name} を、${destinationDir} へ写せませんでした（${error.message}）。次の取得で、もう 1 度写します`);
        }
    }
    return notices;
}

/**
 * 控えか、取得の後の記録の中身が、読める形かを確かめる。
 * @param {Buffer} content - ファイルの中身
 * @param {string} name - ファイルの名前
 * @returns {void}
 * @throws {SyntaxError} JSON として読めないとき
 * @throws {InvalidReadingLogFileError} 形が違うとき、名前と中身が合わないとき
 */
function verifyReadingLogContent(content, name) {
    const value = JSON.parse(content.toString('utf8'));
    if (findReadingLogFileKindOrNull(name) === 'snapshot') {
        parseReadingSnapshot(value, name);
    } else {
        parseReadingFollowup(value, name);
    }
}

/**
 * 保存先にしかないファイルを、中身を確かめてから、この PC の中へ写す。
 *
 * 保存先には、同期の道具が、書きかけや空のファイルを見せることがある。確かめずに写すと、この PC の中の控えは書き換えないので、
 * 読めないファイルが、そのまま残り続ける。読める形でなければ写さず、次の取得で、もう 1 度確かめる。
 *
 * @param {string} mirrorDir
 * @param {string} localDir
 * @param {readonly string[]} names - 写すファイルの名前
 * @returns {string[]} 写せなかったファイルについての知らせ
 */
function copyVerifiedFilesFromMirror(mirrorDir, localDir, names) {
    const notices = [];
    for (const name of names) {
        try {
            const content = fs.readFileSync(path.join(mirrorDir, name));
            verifyReadingLogContent(content, name);
            writeAsNewFile(path.join(localDir, name), content);
        } catch (error) {
            if (error instanceof SyntaxError || error instanceof InvalidReadingLogFileError) {
                notices.push(`保存先の控えのファイル ${name} は、読める形でない（同期の途中かもしれない）ので、この PC の中へ写しませんでした。次の取得で、もう 1 度確かめます`);
            } else if (error instanceof ReadingLogFileExistsError || isFileOperationError(error)) {
                notices.push(`控えのファイル ${name} を、${localDir} へ写せませんでした（${error.message}）。次の取得で、もう 1 度写します`);
            } else {
                throw error;
            }
        }
    }
    return notices;
}

/**
 * 両方のフォルダにあるファイルの、中身を比べる。
 * @param {string} localDir
 * @param {string} mirrorDir
 * @param {readonly string[]} names - 両方にあるファイルの名前
 * @returns {string[]} 中身が違うファイルと、保存先の側を読めなかったファイルについての知らせ
 * @throws {Error} この PC の中の側を読めないとき
 */
function compareSharedFiles(localDir, mirrorDir, names) {
    const notices = [];
    for (const name of names) {
        const localContent = fs.readFileSync(path.join(localDir, name));
        try {
            if (!localContent.equals(fs.readFileSync(path.join(mirrorDir, name)))) {
                notices.push(`控えのファイル ${name} が、この PC の中と、保存先とで、中身が違います。どちらも書き換えていません`);
            }
        } catch (error) {
            // 保存先の側の不調（同期の途中で読めない、など）で、位置の取得をやめないように、知らせに変える
            if (!isFileOperationError(error)) {
                throw error;
            }
            notices.push(`保存先の控えのファイル ${name} を読めず、この PC の中のものと比べられませんでした（${error.message}）`);
        }
    }
    return notices;
}

/**
 * この PC の中の控えのフォルダと、保存先の写しを、そろえる。どちらのファイルも、書き換えも消しもしない。
 *
 * @param {string} localDir - この PC の中の控えのフォルダ。なければ作る
 * @param {string|null} mirrorDir - 保存先の写しのフォルダ。保存先を決めていなければ null。
 *     その親（保存先そのもの）がなければ、写さずに知らせる（保存先は作らない）。親があって、このフォルダがなければ作る
 * @returns {string[]} 利用者に知らせること（保存先が見えない、読めない、写せなかった、保存先のファイルが読める形でない、同じ名前で中身が違う）。
 *     なければ空の配列
 * @throws {Error} この PC の中のフォルダを作れない、読めないとき。Node.js のファイル操作の例外をそのまま投げる
 */
function syncReadingLogFolders(localDir, mirrorDir) {
    fs.mkdirSync(localDir, { recursive: true });
    if (mirrorDir === null) {
        return [];
    }
    if (!fs.existsSync(path.dirname(mirrorDir))) {
        return [`個人データの保存先（${path.dirname(mirrorDir)}）が見えないので、控えを写せませんでした。控えは、この PC の中に保存してあり、次の取得で写します`];
    }
    try {
        fs.mkdirSync(mirrorDir, { recursive: true });
    } catch (error) {
        if (!isFileOperationError(error)) {
            throw error;
        }
        return [`保存先の控えのフォルダ（${mirrorDir}）を作れませんでした（${error.message}）`];
    }
    const localNames = new Set(listReadingLogNames(localDir));
    let mirrorNames;
    try {
        mirrorNames = new Set(listReadingLogNames(mirrorDir));
    } catch (error) {
        if (!isFileOperationError(error)) {
            throw error;
        }
        return [`保存先の控えのフォルダ（${mirrorDir}）を読めないので、控えを写せませんでした（${error.message}）。次の取得で、もう 1 度写します`];
    }
    return [
        ...copyMissingFiles(localDir, mirrorDir, [...localNames].filter(name => !mirrorNames.has(name))),
        ...copyVerifiedFilesFromMirror(mirrorDir, localDir, [...mirrorNames].filter(name => !localNames.has(name))),
        ...compareSharedFiles(localDir, mirrorDir, [...localNames].filter(name => mirrorNames.has(name)))
    ];
}

/** 写し合いを行う入口のスクリプト */
const SYNC_SCRIPT_PATH = fileURLToPath(new URL('./sync-reading-log.mjs', import.meta.url));
const EXIT_CODE_SUCCESS = 0;

/**
 * この PC の中の控えのフォルダと、保存先の写しを、決めた時間のうちにそろえる。
 *
 * 保存先は、同期フォルダやネットワークの上にあることがあり、固まると、ファイルの操作が戻ってこない。
 * 位置は、その日にしか取れないので、写し合いが戻らなくても取得へ進めるように、別のプロセスで行い、時間で打ち切る。
 * 打ち切られた回に写せなかったファイルは、次の取得で写る。
 *
 * @param {string} localDir - この PC の中の控えのフォルダ。なければ作る
 * @param {string|null} mirrorDir - 保存先の写しのフォルダ。保存先を決めていなければ null（プロセスを起動せず、何も写さない）
 * @param {number} timeoutMs - 写し合いにかけてよい時間（ミリ秒）。1 以上
 * @param {string} [scriptPath] - 写し合いを行う入口のスクリプト。テストで、戻ってこない写し合いを作るのに差し替える
 * @returns {string[]} 利用者に知らせること（syncReadingLogFolders の知らせと、時間で打ち切ったこと）。なければ空の配列
 * @throws {ReadingLogSyncError} 写し合いのプロセスを起動できないとき、この PC の中のフォルダを作れない、読めないなどで失敗したとき
 */
function syncReadingLogFoldersWithin(localDir, mirrorDir, timeoutMs, scriptPath = SYNC_SCRIPT_PATH) {
    fs.mkdirSync(localDir, { recursive: true });
    if (mirrorDir === null) {
        return [];
    }
    const result = spawnSync(process.execPath, [scriptPath, localDir, mirrorDir], { timeout: timeoutMs, killSignal: 'SIGKILL', encoding: 'utf8' });
    if (result.error?.code === 'ETIMEDOUT') {
        return [`保存先（${mirrorDir}）との控えの写し合いが、${Math.round(timeoutMs / MILLISECONDS_PER_SECOND)} 秒たっても終わらなかったので、打ち切りました。写せなかった控えは、次の取得で写します`];
    }
    if (result.error !== undefined) {
        throw new ReadingLogSyncError(`控えの写し合いを始められません: ${result.error.message}`, { cause: result.error });
    }
    if (result.status !== EXIT_CODE_SUCCESS) {
        throw new ReadingLogSyncError(`控えの写し合いに失敗しました: ${result.stderr.trim()}`);
    }
    return JSON.parse(result.stdout);
}

export { syncReadingLogFolders, syncReadingLogFoldersWithin };
