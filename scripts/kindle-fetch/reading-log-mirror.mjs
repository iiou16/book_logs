// この PC の中の控えのフォルダと、保存先の写しを比べて、片方にしかないファイルを写す
import fs from 'node:fs';
import path from 'node:path';
import { findReadingLogFileKindOrNull } from '../../js/domain/reading-log.js';
import { ReadingLogFileExistsError } from './errors.mjs';
import { copyAsNewFile } from './json-file.mjs';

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
            if (!(error instanceof ReadingLogFileExistsError) && typeof error?.code !== 'string') {
                throw error;
            }
            notices.push(`控えのファイル ${name} を、${destinationDir} へ写せませんでした（${error.message}）。次の取得で、もう 1 度写します`);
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
            if (typeof error?.code !== 'string') {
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
 * @returns {string[]} 利用者に知らせること（保存先が見えない、読めない、写せなかった、同じ名前で中身が違う）。なければ空の配列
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
        if (typeof error?.code !== 'string') {
            throw error;
        }
        return [`保存先の控えのフォルダ（${mirrorDir}）を作れませんでした（${error.message}）`];
    }
    const localNames = new Set(listReadingLogNames(localDir));
    let mirrorNames;
    try {
        mirrorNames = new Set(listReadingLogNames(mirrorDir));
    } catch (error) {
        if (typeof error?.code !== 'string') {
            throw error;
        }
        return [`保存先の控えのフォルダ（${mirrorDir}）を読めないので、控えを写せませんでした（${error.message}）。次の取得で、もう 1 度写します`];
    }
    return [
        ...copyMissingFiles(localDir, mirrorDir, [...localNames].filter(name => !mirrorNames.has(name))),
        ...copyMissingFiles(mirrorDir, localDir, [...mirrorNames].filter(name => !localNames.has(name))),
        ...compareSharedFiles(localDir, mirrorDir, [...localNames].filter(name => mirrorNames.has(name)))
    ];
}

export { syncReadingLogFolders };
