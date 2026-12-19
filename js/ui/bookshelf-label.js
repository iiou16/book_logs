/**
 * 本棚の名前の出し方。選択欄、管理画面、本棚の一覧、本の詳細で、同じ出し方にそろえる。
 */

/** 絵文字を決めていない本棚に付ける絵文字 */
const DEFAULT_BOOKSHELF_EMOJI = '📚';

/**
 * 本棚の、絵文字つきの名前を返す。
 * @param {{name: string, emoji?: string}} bookshelf - emoji がないか空なら、既定の絵文字を付ける
 * @returns {string} 「絵文字 名前」の形の文字列。HTML に入れるときは、呼び出し側でエスケープすること
 */
function formatBookshelfLabel(bookshelf) {
    return `${bookshelf.emoji || DEFAULT_BOOKSHELF_EMOJI} ${bookshelf.name}`;
}

export { DEFAULT_BOOKSHELF_EMOJI, formatBookshelfLabel };
