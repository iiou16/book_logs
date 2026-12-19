/**
 * 本の詳細画面の、ハイライトの欄。
 */
import { DataFileReadError } from '../adapters/errors.js';
import { html, setHtml } from './html.js';

/** はじめから見せておくハイライトの数。残りは「全て表示」を押すまで隠す */
const VISIBLE_HIGHLIGHT_COUNT = 3;

function renderHighlightItems(highlights, firstIndex) {
    return highlights.map((highlight, index) => html`
        <div class="highlight-item" data-index="${firstIndex + index}">
            <div class="highlight-text">"${highlight.text}"</div>
            <div class="highlight-location">Kindle の位置: ${highlight.location}</div>
        </div>
    `);
}

/**
 * ハイライトの一覧を描く。はじめの数個だけを見せ、残りはボタンで出し入れする。
 * @param {HTMLElement} container - 一覧を置く要素。中身を置き換える
 * @param {import('../domain/highlights.js').Highlight[]} highlights - 1 つ以上のハイライト
 */
function renderHighlightList(container, highlights) {
    const hiddenHighlights = highlights.slice(VISIBLE_HIGHLIGHT_COUNT);
    setHtml(container, html`
        <div class="highlights-header">
            <span class="highlights-count">${highlights.length}個のハイライト</span>
            <button class="btn btn-small toggle-highlights">全て表示</button>
        </div>
        <div class="highlights-list visible">${renderHighlightItems(highlights.slice(0, VISIBLE_HIGHLIGHT_COUNT), 0)}</div>
        ${hiddenHighlights.length > 0 ? html`
            <div class="highlights-list hidden" style="display: none;">
                ${renderHighlightItems(hiddenHighlights, VISIBLE_HIGHLIGHT_COUNT)}
            </div>
        ` : ''}
    `);

    const toggleButton = container.querySelector('.toggle-highlights');
    if (hiddenHighlights.length === 0) {
        toggleButton.style.display = 'none';
        return;
    }
    toggleButton.addEventListener('click', () => {
        const hiddenList = container.querySelector('.highlights-list.hidden');
        const isShown = hiddenList.style.display !== 'none';
        hiddenList.style.display = isShown ? 'none' : 'block';
        toggleButton.textContent = isShown ? '全て表示' : '一部のみ表示';
    });
}

/**
 * ハイライトの欄に、読み込んだハイライトを出す。
 *
 * ファイルを読めなかったときは、欄にそのことと理由を出す。ハイライトは本の詳細の一部で、
 * 読めなくても、ほかの欄は使えるためである。
 * それ以外の失敗でも、欄を「読み込み中」のまま残さないように、出せなかったことを欄に出してから、例外を伝える。
 *
 * @param {HTMLElement} section - ハイライトの欄。中身を置き換える
 * @param {() => Promise<import('../domain/highlights.js').Highlight[]>} loadHighlights - この本のハイライトを読み込む処理
 * @returns {Promise<void>}
 * @throws loadHighlights が投げた例外のうち、DataFileReadError 以外のもの
 */
async function showHighlights(section, loadHighlights) {
    let highlights;
    try {
        highlights = await loadHighlights();
    } catch (error) {
        const reason = error instanceof DataFileReadError ? `: ${error.message}` : '';
        setHtml(section, html`
            <h3>🎯 ハイライト</h3>
            <p class="highlights-error">ハイライトの読み込みに失敗しました${reason}</p>
        `);
        if (!(error instanceof DataFileReadError)) {
            throw error;
        }
        return;
    }

    if (highlights.length === 0) {
        setHtml(section, html`<h3>🎯 ハイライト</h3><p class="no-highlights">この本のハイライトはありません</p>`);
        return;
    }
    setHtml(section, html`<h3>🎯 ハイライト</h3><div class="highlights-content"></div>`);
    renderHighlightList(section.querySelector('.highlights-content'), highlights);
}

export { showHighlights };
