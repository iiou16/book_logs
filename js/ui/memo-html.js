/**
 * メモの表示。メモには [文字](URL) の形でリンクを書ける。
 */
import { html, safeUrlOrNull } from './html.js';

const MEMO_LINK_PATTERN = /\[([^\]]+)\]\(([^)]+)\)/g;

function renderLines(text) {
    return text.split('\n').map((line, index) => (index === 0 ? html`${line}` : html`<br>${line}`));
}

function renderMemoParts(memo, renderText) {
    const parts = [];
    let textStart = 0;
    for (const match of memo.matchAll(MEMO_LINK_PATTERN)) {
        const [source, label, rawUrl] = match;
        const url = safeUrlOrNull(rawUrl);
        parts.push(renderText(memo.slice(textStart, match.index)));
        parts.push(url === null
            ? renderText(source)
            : html`<a href="${url}" target="_blank" rel="noopener noreferrer">${renderText(label)}</a>`);
        textStart = match.index + source.length;
    }
    parts.push(renderText(memo.slice(textStart)));
    return html`${parts}`;
}

/**
 * メモを、リンクと改行を生かした HTML にする。
 * @param {string} memo - メモの本文
 * @returns {import('./html.js').SafeHtml} [文字](URL) は、URL が https: か http: のときだけリンクにする。
 *     それ以外の URL は、書かれた文字のまま表示する。改行は br 要素にする
 */
function renderMemo(memo) {
    return renderMemoParts(memo, renderLines);
}

/**
 * メモを、リンクを生かした HTML にする。改行はそのまま残す。
 * @param {string} memo - メモの本文
 * @returns {import('./html.js').SafeHtml} リンクにする条件は renderMemo と同じ
 */
function renderMemoWithoutLineBreaks(memo) {
    return renderMemoParts(memo, text => html`${text}`);
}

export { renderMemo, renderMemoWithoutLineBreaks };
