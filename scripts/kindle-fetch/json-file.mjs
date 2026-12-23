// JSON のファイルの書き出し
import fs from 'node:fs';
import path from 'node:path';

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
 * 値を JSON にして、ファイルに書き出す。置き場所のフォルダがなければ作る。
 *
 * 別の名前のファイルに書き終えてから、名前を付け替えて置き換える。
 * 書いている途中でアプリや同期ソフトが読んでも、途中までの中身が見えないようにするためである。
 *
 * @param {string} filePath - 書き出すファイル。すでにあれば置き換える。リンクなら、リンクを残して、リンクの先に書き出す
 * @param {*} value - JSON にできる値
 * @throws {Error} フォルダを作れないとき、書き込めないとき。Node.js のファイル操作の例外をそのまま投げる
 */
function writeJsonFile(filePath, value) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const targetPath = resolveLinkTarget(filePath);
    const temporaryPath = `${targetPath}.tmp`;
    fs.writeFileSync(temporaryPath, JSON.stringify(value));
    fs.renameSync(temporaryPath, targetPath);
}

export { writeJsonFile };
