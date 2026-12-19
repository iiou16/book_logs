// 本のハイライトの読み込み
import { parseHighlights } from '../domain/highlights.js';

/**
 * ハイライトのファイルを読む口。
 * @typedef {Object} HighlightFileSource
 * @property {() => Promise<Object<string, string>|null>} fetchHighlightIndexOrNull - 本の ID から
 *     ハイライトのファイル名を引く一覧表を読む。一覧表が置かれていなければ null
 * @property {(fileName: string) => Promise<string>} fetchHighlightFile - ハイライトのファイルの中身を読む
 */

class HighlightsLoader {
    /**
     * @param {HighlightFileSource} fileSource
     */
    constructor(fileSource) {
        this.fileSource = fileSource;
        /** @type {Map<string, import('../domain/highlights.js').Highlight[]>} 読み込めた本の、本の ID ごとのハイライト */
        this.loadedHighlights = new Map();
    }

    /**
     * 本のハイライトを読み込む。一度読み込めた本は、ファイルを読み直さない。
     * @param {string} bookId
     * @returns {Promise<import('../domain/highlights.js').Highlight[]>} ファイルに書かれた順のハイライト。
     *     一覧表が置かれていないときと、一覧表にその本がないときは空
     * @throws fileSource が投げた例外。ファイルを読めないとき
     */
    async loadHighlights(bookId) {
        if (this.loadedHighlights.has(bookId)) {
            return this.loadedHighlights.get(bookId);
        }
        const highlights = await this.readHighlights(bookId);
        this.loadedHighlights.set(bookId, highlights);
        return highlights;
    }

    async readHighlights(bookId) {
        const index = await this.fileSource.fetchHighlightIndexOrNull();
        if (index === null || !Object.hasOwn(index, bookId)) {
            return [];
        }
        return parseHighlights(await this.fileSource.fetchHighlightFile(index[bookId]));
    }
}

export { HighlightsLoader };
