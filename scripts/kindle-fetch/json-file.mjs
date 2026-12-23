// JSON のファイルの書き出し
import fs from 'node:fs';
import path from 'node:path';

/**
 * 値を JSON にして、ファイルに書き出す。置き場所のフォルダがなければ作る。
 *
 * 別の名前のファイルに書き終えてから、名前を付け替えて置き換える。
 * 書いている途中でアプリや同期ソフトが読んでも、途中までの中身が見えないようにするためである。
 *
 * @param {string} filePath - 書き出すファイル。すでにあれば置き換える
 * @param {*} value - JSON にできる値
 * @throws {Error} フォルダを作れないとき、書き込めないとき。Node.js のファイル操作の例外をそのまま投げる
 */
function writeJsonFile(filePath, value) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const temporaryPath = `${filePath}.tmp`;
    fs.writeFileSync(temporaryPath, JSON.stringify(value));
    fs.renameSync(temporaryPath, filePath);
}

export { writeJsonFile };
