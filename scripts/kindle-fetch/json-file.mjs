// JSON のファイルの書き出しと、書き換えないファイルの書き出し・写し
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

/** もう 1 つの名前を付ける操作（link）を、ファイルシステムが受け付けないときの、失敗の種類 */
const LINK_UNSUPPORTED_ERROR_CODES = Object.freeze(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EMLINK']);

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
        publishWithoutReplacing(temporaryPath, filePath);
    } finally {
        fs.rmSync(temporaryPath, { force: true });
    }
}

/**
 * 書き終えた別名のファイルに、本来の名前を付ける。同じ名前のファイルがもうあれば、置き換えない。
 *
 * 名前の付け替え（rename）は、同じ名前のファイルを黙って置き換える。保存先のフォルダには、ほかの PC や同期の道具も書くので、
 * あるかどうかを確かめた後に、同じ名前のファイルができることがある。そこで、もうあれば失敗する、もう 1 つの名前を付ける操作（link）を使う。
 * この操作を使えないファイルシステムでは、付け替えを使う（あるかどうかは、呼び出し元が先に確かめている）。
 *
 * @param {string} temporaryPath - 書き終えた別名のファイル。この関数は消さない
 * @param {string} filePath - 付ける名前
 * @throws {ReadingLogFileExistsError} 同じ名前のファイルが、もうあるとき
 * @throws {Error} 名前を付けられないとき。Node.js のファイル操作の例外をそのまま投げる
 */
function publishWithoutReplacing(temporaryPath, filePath) {
    try {
        fs.linkSync(temporaryPath, filePath);
    } catch (error) {
        if (error?.code === 'EEXIST') {
            throw new ReadingLogFileExistsError(`同じ名前のファイルが、もうあります: ${filePath}`);
        }
        if (!LINK_UNSUPPORTED_ERROR_CODES.includes(error?.code)) {
            throw error;
        }
        fs.renameSync(temporaryPath, filePath);
    }
}

/**
 * 値を JSON にして、まだないファイルとして書き出す。フォルダがなければ作る。
 *
 * 書いた後は書き換えないファイル（読んだ位置の控え）に使う。別の名前のファイルに書き終えてから、本来の名前を付ける。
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

/**
 * 中身を、まだないファイルとして書き出す。書き出す先のフォルダは、あること。
 * @param {string} filePath - 書き出すファイル
 * @param {Buffer} content - 書き出す中身
 * @throws {ReadingLogFileExistsError} 同じ名前のファイルが、もうあるとき。そのファイルは書き換えない
 * @throws {Error} 書き込めないとき。Node.js のファイル操作の例外をそのまま投げる
 */
function writeAsNewFile(filePath, content) {
    placeNewFile(filePath, temporaryPath => fs.writeFileSync(temporaryPath, content));
}

export { writeJsonFile, writeNewJsonFile, copyAsNewFile, writeAsNewFile };
