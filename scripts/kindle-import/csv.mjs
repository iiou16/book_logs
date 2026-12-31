// CSV（RFC 4180）の文字列を、行と欄に分ける
import { KindleExportFormatError } from './errors.mjs';

const QUOTE = '"';
const BYTE_ORDER_MARK = '\uFEFF';

/**
 * CSV の文字列を、行ごとの、欄の並びにする。
 *
 * 引用符で囲んだ欄の中の、区切り・改行・重ねた引用符（`""`）を読める。先頭のバイト順マークと、空の行は捨てる。
 *
 * @param {string} text - CSV の全体
 * @param {string} fileLabel - 例外の文に出す、ファイルの名前
 * @returns {string[][]} 行ごとの欄。見出しの行も入る
 * @throws {KindleExportFormatError} 引用符が閉じていないとき
 */
function parseCsv(text, fileLabel) {
    const rows = [];
    let row = [];
    let field = '';
    let isQuoted = false;
    const endField = () => {
        row.push(field);
        field = '';
    };
    const endRow = () => {
        endField();
        if (row.length > 1 || row[0] !== '') {
            rows.push(row);
        }
        row = [];
    };
    const source = text.startsWith(BYTE_ORDER_MARK) ? text.slice(BYTE_ORDER_MARK.length) : text;
    for (let index = 0; index < source.length; index += 1) {
        const character = source[index];
        if (isQuoted) {
            if (character !== QUOTE) {
                field += character;
            } else if (source[index + 1] === QUOTE) {
                field += QUOTE;
                index += 1;
            } else {
                isQuoted = false;
            }
        } else if (character === QUOTE) {
            isQuoted = true;
        } else if (character === ',') {
            endField();
        } else if (character === '\n') {
            endRow();
        } else if (character !== '\r') {
            field += character;
        }
    }
    if (isQuoted) {
        throw new KindleExportFormatError(`${fileLabel}: 引用符が閉じていません`);
    }
    endRow();
    return rows;
}

export { parseCsv };
