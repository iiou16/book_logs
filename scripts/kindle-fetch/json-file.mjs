// JSON のファイルの書き出し
import fs from 'node:fs';
import path from 'node:path';
import { ReadingLogFileExistsError } from './errors.mjs';

/**
 * 書き出す先がリンクなら、リンクの先のパスを返す。
 * 名前の付け替えはリンクそのものを置き換えるので、リンクの先に書くには、先のパスで書く必要がある。
 * @param {string} filePath
 * @returns {string} リンクの先のパス。先のファイルは、まだなくてもよい。リンクでなければ filePath のまま
 */
function resolveLinkTarget(filePath) {
    const stats = fs.lstatSync(filePath, { throwIfNoEntry: false });
    return stats?.isSymbolicLink() ? path.resolve(path.dirname(filePath), fs.readlinkSync(filePath)) : filePath;
}

/**
 * 値を JSON にして、ファイルに書き出す。filePath の置き場所のフォルダがなければ作る（リンクの先のフォルダは作らない）。
 *
 * 別の名前のファイルに書き終えてから、名前を付け替えて置き換える。
 * 書いている途中でアプリや同期ソフトが読んでも、途中までの中身が見えないようにするためである。
 * 別の名前にはプロセスの番号を入れ、同時に動いたほかの取得と、書きかけのファイルを取り合わないようにする。
 *
 * @param {string} filePath - 書き出すファイル。すでにあれば置き換える。リンクなら、リンクを残して、リンクの先に書き出す
 * @param {*} value - JSON にできる値
 * @throws {Error} フォルダを作れないとき、書き込めないとき。Node.js のファイル操作の例外をそのまま投げる
 */
function writeJsonFile(filePath, value) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const targetPath = resolveLinkTarget(filePath);
    const temporaryPath = `${targetPath}.${process.pid}.tmp`;
    fs.writeFileSync(temporaryPath, JSON.stringify(value));
    try {
        fs.renameSync(temporaryPath, targetPath);
    } catch (error) {
        // 置き換えられなかったときに、書きかけのファイルを残さない
        fs.rmSync(temporaryPath, { force: true });
        throw error;
    }
}

/**
 * 別の名前のファイルに用意した中身を、まだないファイルとして置く。同じ名前のファイルがもうあれば、置かない。
 * @param {string} filePath - 置くファイル
 * @param {function(string): void} writeTemporaryFile - 渡された別名のファイルに、中身を書く関数
 * @throws {ReadingLogFileExistsError} 同じ名前のファイルが、もうあるとき
 * @throws {Error} 書き込めないとき。Node.js のファイル操作の例外をそのまま投げる
 */
function placeNewFile(filePath, writeTemporaryFile) {
    if (fs.existsSync(filePath)) {
        throw new ReadingLogFileExistsError(`同じ名前のファイルが、もうあります: ${filePath}`);
    }
    // 別名は `.` で始める。途中で止まって残っても、控えの名前の形に合わず、控えとして読まれない
    const temporaryPath = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${process.pid}.tmp`);
    try {
        writeTemporaryFile(temporaryPath);
        fs.renameSync(temporaryPath, filePath);
    } catch (error) {
        fs.rmSync(temporaryPath, { force: true });
        throw error;
    }
}

/**
 * 値を JSON にして、まだないファイルとして書き出す。フォルダがなければ作る。
 *
 * 書いた後は書き換えないファイル（読んだ位置の控え）に使う。別の名前のファイルに書き終えてから、名前を付け替える。
 * 取得は同時に 1 つしか動かないので、あるかどうかを確かめてから付け替えるまでの間に、同じ名前のファイルができることはない。
 *
 * @param {string} filePath - 書き出すファイル
 * @param {*} value - JSON にできる値
 * @throws {ReadingLogFileExistsError} 同じ名前のファイルが、もうあるとき。そのファイルは書き換えない
 * @throws {Error} フォルダを作れないとき、書き込めないとき。Node.js のファイル操作の例外をそのまま投げる
 */
function writeNewJsonFile(filePath, value) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    placeNewFile(filePath, temporaryPath => fs.writeFileSync(temporaryPath, JSON.stringify(value)));
}

/**
 * ファイルを、まだないファイルとして写す。写す先のフォルダは、あること。
 * @param {string} sourcePath - 写す元
 * @param {string} destinationPath - 写す先
 * @throws {ReadingLogFileExistsError} 写す先に、同じ名前のファイルが、もうあるとき
 * @throws {Error} 読めないとき、書き込めないとき。Node.js のファイル操作の例外をそのまま投げる
 */
function copyAsNewFile(sourcePath, destinationPath) {
    placeNewFile(destinationPath, temporaryPath => fs.copyFileSync(sourcePath, temporaryPath));
}

export { writeJsonFile, writeNewJsonFile, copyAsNewFile };
