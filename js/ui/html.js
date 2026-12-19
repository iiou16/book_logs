/**
 * 埋め込む値を必ずエスケープする、HTML の組み立て。
 * 値のエスケープを書き忘れてもスクリプトが動かないよう、HTML を文字列のまま要素へ入れる口を置かない。
 */

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** リンクや画像の読み込み先として使ってよい URL の種類 */
const SAFE_URL_PROTOCOLS = ['https:', 'http:'];

// 中身をクラスの外に置くことで、html を通さずに作った SafeHtml が HTML として扱われないようにする
const safeHtmlTexts = new WeakMap();

/**
 * HTML として扱えない値を、html に埋め込もうとした、または setHtml に渡したことを表す。
 * 描画の途中で投げられるので、最外層がこの型を見分けて、画面を表示できなかったことを利用者に知らせる。
 */
class InvalidHtmlValueError extends TypeError {
    constructor(message) {
        super(message);
        this.name = 'InvalidHtmlValueError';
    }
}

/**
 * html が組み立てた、エスケープ済みの HTML。
 * 文字列に変換すると HTML を返す。HTML のファイルを書き出すときに使う。
 * html を通さずに new で作ったものは、HTML として扱われない（html と setHtml が InvalidHtmlValueError を投げる）。
 */
class SafeHtml {
    toString() {
        return safeHtmlTexts.get(this);
    }
}

function createSafeHtml(text) {
    const safeHtml = Object.freeze(new SafeHtml());
    safeHtmlTexts.set(safeHtml, text);
    return safeHtml;
}

function escapeHtml(text) {
    return text.replace(/[&<>"']/g, character => HTML_ESCAPES[character]);
}

function renderValue(value) {
    if (safeHtmlTexts.has(value)) {
        return safeHtmlTexts.get(value);
    }
    if (Array.isArray(value)) {
        return value.map(renderValue).join('');
    }
    if (typeof value === 'string') {
        return escapeHtml(value);
    }
    if (typeof value === 'number') {
        return String(value);
    }
    if (value === null || value === undefined) {
        return '';
    }
    throw new InvalidHtmlValueError(`HTML に埋め込めない値です（${typeof value}）: ${String(value)}`);
}

/**
 * 値をエスケープして埋め込んだ HTML を組み立てる、タグ付きテンプレート。
 *
 * 値を置けるのは、要素の内容と、引用符で囲んだ属性値だけ。
 * script 要素の中、style 要素の中、on で始まる属性に値を置くと、エスケープしてもスクリプトとして動く。
 * URL を href や src に置くときは、先に safeUrlOrNull を通すこと。
 *
 * @param {TemplateStringsArray} strings - テンプレートの地の文。HTML としてそのまま使う
 * @param {...(string|number|SafeHtml|Array|null|undefined)} values - 埋め込む値。
 *     文字列はエスケープし、数値は文字にする。html の結果はそのまま入れ、配列は要素を順につなげる。
 *     null と undefined は、値のない任意の項目として何も出さない
 * @returns {SafeHtml}
 * @throws {InvalidHtmlValueError} 上のどれでもない値（真偽値、オブジェクトなど）を埋め込もうとしたとき
 * @example
 * html`<ul>${books.map(book => html`<li title="${book.authors}">${book.title}</li>`)}</ul>`
 */
function html(strings, ...values) {
    const text = strings.reduce(
        (result, string, index) => result + renderValue(values[index - 1]) + string
    );
    return createSafeHtml(text);
}

/**
 * 要素の中身を、html で組み立てた HTML に置き換える。
 * @param {Element} element - 中身を置き換える要素
 * @param {SafeHtml} safeHtml - html の結果
 * @throws {InvalidHtmlValueError} safeHtml が html の結果でないとき
 */
function setHtml(element, safeHtml) {
    if (!safeHtmlTexts.has(safeHtml)) {
        throw new InvalidHtmlValueError('setHtml には、html で組み立てた HTML を渡してください');
    }
    element.innerHTML = safeHtmlTexts.get(safeHtml);
}

/**
 * データに入っていた URL が、リンクや画像の読み込み先に使えるものかを確かめる。
 * エスケープだけでは javascript: で始まる URL が動くのを防げないため、URL の種類で通すものを決める。
 * @param {unknown} value - データに入っていた URL
 * @returns {string|null} https: か http: の絶対 URL なら、解釈した結果の URL。
 *     文字列でない、URL として解釈できない、ほかの種類（javascript: data: など）なら null
 */
function safeUrlOrNull(value) {
    if (typeof value !== 'string' || !URL.canParse(value)) {
        return null;
    }
    const url = new URL(value);
    return SAFE_URL_PROTOCOLS.includes(url.protocol) ? url.href : null;
}

export { InvalidHtmlValueError, SafeHtml, html, safeUrlOrNull, setHtml };
