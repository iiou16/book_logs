/**
 * ブラウザのダウンロードとしての、ファイルの書き出し。
 */

/**
 * ダウンロードが始まるのを待ってから、ファイルの中身への参照を捨てるまでの時間（ミリ秒）。
 * すぐに捨てると、ブラウザによっては、ダウンロードが始まる前に中身を読めなくなる
 */
const OBJECT_URL_LIFETIME_MS = 5000;

/**
 * 文字列を、ファイルとしてダウンロードさせる。
 * @param {{filename: string, content: string, mimeType: string}} file - filename は、保存するときの既定の名前。
 *     mimeType は、'application/json' のような、中身の種類
 */
function downloadTextFile({ filename, content, mimeType }) {
    const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), OBJECT_URL_LIFETIME_MS);
}

export { downloadTextFile };
