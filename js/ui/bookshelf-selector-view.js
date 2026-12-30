// 一覧に出す本棚を選ぶ欄
import { selectUnshelvedBooks } from '../domain/book-list.js';
import { ALL_BOOKS_BOOKSHELF_ID, UNSHELVED_BOOKS_BOOKSHELF_ID, isSpecialListId } from './book-list-view.js';
import { formatBookshelfLabel } from './bookshelf-label.js';

/**
 * @typedef {Object} BookshelfSelectorViewDependencies
 * @property {import('../usecases/library-session.js').LibrarySession} session - 蔵書とユーザーデータの状態を持つセッション
 * @property {function(): string} getCurrentBookshelfId - 一覧が今出している本棚の ID を返す。全ての本なら ALL_BOOKS_BOOKSHELF_ID、
 *     どの本棚にも入っていない本なら UNSHELVED_BOOKS_BOOKSHELF_ID
 * @property {function(string): void} onSwitchBookshelf - 一覧に出す本棚を、指定した ID の本棚に切り替える
 * @property {function(string): void} onBookshelfKept - 選択欄を作り直しても同じ本棚を出し続けるときに、その本棚の ID で呼ぶ
 */

/**
 * 一覧に出す本棚を選ぶ欄。
 */
class BookshelfSelectorView {
    /** @param {BookshelfSelectorViewDependencies} dependencies */
    constructor({ session, getCurrentBookshelfId, onSwitchBookshelf, onBookshelfKept }) {
        this.session = session;
        this.getCurrentBookshelfId = getCurrentBookshelfId;
        this.onSwitchBookshelf = onSwitchBookshelf;
        this.onBookshelfKept = onBookshelfKept;
        this.selector = document.getElementById('bookshelf-selector');
    }

    /** 選択欄で本棚を選んだら、一覧をその本棚に切り替えるようにする。起動時に 1 回だけ呼ぶ。 */
    bindControls() {
        this.selector.addEventListener('change', () => this.onSwitchBookshelf(this.selector.value));
    }

    /**
     * 選択欄を、今の本棚と蔵書で作り直す。選んでいる本棚はそのままにし、その本棚がなくなっていたら、全ての本の一覧に切り替える。
     * どの本棚にも入っていない本の項目には、その冊数を出す。
     */
    render() {
        const { bookshelves } = this.session.userData;
        const unshelvedBookCount = selectUnshelvedBooks(this.session.books, bookshelves).length;
        this.selector.replaceChildren(
            new Option('📚 全ての本', ALL_BOOKS_BOOKSHELF_ID),
            new Option(`📭 どの本棚にも入っていない本（${unshelvedBookCount}冊）`, UNSHELVED_BOOKS_BOOKSHELF_ID),
            ...bookshelves.map(bookshelf => new Option(formatBookshelfLabel(bookshelf), bookshelf.id))
        );

        const currentBookshelfId = this.getCurrentBookshelfId();
        const isCurrentBookshelfLeft = isSpecialListId(currentBookshelfId)
            || bookshelves.some(bookshelf => bookshelf.id === currentBookshelfId);
        if (isCurrentBookshelfLeft) {
            this.selector.value = currentBookshelfId;
            this.onBookshelfKept(currentBookshelfId);
        } else {
            this.select(ALL_BOOKS_BOOKSHELF_ID);
        }
    }

    /**
     * 選択欄を指定した本棚に合わせて、一覧をその本棚に切り替える。
     * @param {string} bookshelfId - 選択欄にある値。本棚の ID か、ALL_BOOKS_BOOKSHELF_ID か、UNSHELVED_BOOKS_BOOKSHELF_ID
     */
    select(bookshelfId) {
        this.selector.value = bookshelfId;
        this.onSwitchBookshelf(bookshelfId);
    }
}

export { BookshelfSelectorView };
