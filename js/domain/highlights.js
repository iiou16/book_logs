/**
 * Kindle のハイライトを書き出した Markdown ファイルの読み取り。
 */

/** ハイライトの一覧が始まる見出し。ここより後ろを、ハイライトとして読む */
const HIGHLIGHTS_SECTION_PATTERN = /## Highlights\s*\n([\s\S]*)/;
/** ハイライトどうしの区切り */
const HIGHLIGHT_SEPARATOR_PATTERN = /\n---\n/;
/** 1 つのハイライト。本文の後ろに「— location: [位置]」が付く */
const HIGHLIGHT_PATTERN = /(.+?)\s*—\s*location:\s*\[(\d+)\]/s;
/** 本文がこの文字数以下のものは、単語を引いただけの印として、ハイライトに数えない */
const MAX_IGNORED_TEXT_LENGTH = 10;

/**
 * 本のハイライト。
 * @typedef {Object} Highlight
 * @property {string} text - ハイライトした本文
 * @property {string} location - Kindle の位置を表す数字
 */

/**
 * ハイライトのファイルの中身から、ハイライトを取り出す。
 * @param {string} markdownText - ハイライトのファイルの中身。「## Highlights」の見出しの後ろに、
 *     「本文 — location: [位置]」を「---」の行で区切って並べたもの
 * @returns {Highlight[]} ファイルに書かれた順のハイライト。見出しがないときや、形に合うものがないときは空
 * @example
 * parseHighlights('## Highlights\n長めの本文をここに書きます — location: [120]\n')
 * // => [{ text: '長めの本文をここに書きます', location: '120' }]
 */
function parseHighlights(markdownText) {
    const sectionMatch = markdownText.match(HIGHLIGHTS_SECTION_PATTERN);
    if (sectionMatch === null) {
        return [];
    }
    return sectionMatch[1].split(HIGHLIGHT_SEPARATOR_PATTERN)
        .map(section => section.trim().match(HIGHLIGHT_PATTERN))
        .filter(match => match !== null)
        .map(match => ({ text: match[1].trim(), location: match[2] }))
        .filter(highlight => highlight.text.length > MAX_IGNORED_TEXT_LENGTH);
}

export { parseHighlights };
