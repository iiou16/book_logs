/**
 * 本やシリーズを、本棚に足す・本棚から外す操作。本の詳細とシリーズ詳細の、本棚の選択欄とボタンから呼ばれる。
 */
import { BookNotFoundError, SeriesNotFoundError } from '../domain/errors.js';
import { getBookshelf } from '../domain/user-data.js';
import { confirmAction, showMessage } from './dialogs.js';

const SELECT_BOOKSHELF_MESSAGE = '📚 本棚を選択してください';

/**
 * 本棚への追加と削除が、ほかの部品から受け取るもの。
 * @typedef {Object} BookshelfMembershipDependencies
 * @property {import('../usecases/library-session.js').LibrarySession} session - 本棚と蔵書を読み、本棚の本を変える
 * @property {function(string): Object|null} findSeriesOrNull - シリーズの ID からシリーズを引く。なければ null
 * @property {function(string): void} onBooksRemoved - 本棚から本を外した後に、その本棚の ID を渡して呼ぶ処理
 * @property {function(): void} closeBookDetail - 本の詳細を閉じる処理
 */

class BookshelfMembership {
    /**
     * @param {BookshelfMembershipDependencies} dependencies
     */
    constructor(dependencies) {
        Object.assign(this, dependencies);
    }

    /**
     * 選択欄で選ばれている本棚を返す。
     * @param {HTMLSelectElement} bookshelfSelect
     * @returns {Object|null} 選ばれている本棚。選ばれていなければ null
     */
    findSelectedBookshelfOrNull(bookshelfSelect) {
        return bookshelfSelect.value === '' ? null : getBookshelf(this.session.userData, bookshelfSelect.value);
    }

    /**
     * @throws {SeriesNotFoundError} その ID のシリーズがないとき
     */
    getSeries(seriesId) {
        const series = this.findSeriesOrNull(seriesId);
        if (series === null) {
            throw new SeriesNotFoundError(`シリーズが見つかりません: ${seriesId}`);
        }
        return series;
    }

    /**
     * 本の詳細の選択欄で選ばれている本棚に、本を足す。本棚が選ばれていないときと、すでに入っているときは、知らせて何もしない。
     * @param {string} bookId - 足す本。詳細を開いている本
     */
    async addBookToSelectedBookshelf(bookId) {
        const bookshelfSelect = document.getElementById(`bookshelf-select-${bookId}`);
        const bookshelf = this.findSelectedBookshelfOrNull(bookshelfSelect);
        if (bookshelf === null) {
            showMessage(SELECT_BOOKSHELF_MESSAGE);
            return;
        }
        if (bookshelf.books.includes(bookId)) {
            showMessage(`📚 この本は既に「${bookshelf.name}」に追加済みです`);
            return;
        }

        await this.session.addBooksToBookshelf(bookshelf.id, [bookId]);
        showMessage(`✅ 「${bookshelf.name}」に追加しました！`);
        bookshelfSelect.value = '';
    }

    /**
     * 確認を取ってから、本を本棚から外して、本の詳細を閉じる。その本棚に入っていないときは、知らせて何もしない。
     * @param {string} bookId - 外す本
     * @param {string} bookshelfId
     * @throws {import('../domain/errors.js').BookshelfNotFoundError} その ID の本棚がないとき
     * @throws {BookNotFoundError} 外す本が蔵書にないとき
     */
    async removeBookFromBookshelf(bookId, bookshelfId) {
        const bookshelf = getBookshelf(this.session.userData, bookshelfId);
        if (!bookshelf.books.includes(bookId)) {
            showMessage(`📚 この本は「${bookshelf.name}」にありません`);
            return;
        }
        const book = this.session.books.find(candidate => candidate.bookId === bookId);
        if (book === undefined) {
            throw new BookNotFoundError(`本が見つかりません: ${bookId}`);
        }
        const { title } = book;
        if (!confirmAction(`📚 「${title}」を「${bookshelf.name}」から除外しますか？\n\n⚠️ 本自体は削除されず、この本棚からのみ削除されます。`)) {
            return;
        }

        await this.session.removeBooksFromBookshelf(bookshelfId, [bookId]);
        this.onBooksRemoved(bookshelfId);
        showMessage(`✅ 「${title}」を「${bookshelf.name}」から除外しました`);
        this.closeBookDetail();
    }

    /**
     * シリーズ詳細の選択欄で選ばれている本棚に、シリーズの全巻を足す。すでに入っている巻は、そのままにする。
     * @param {string} seriesId
     */
    async addSeriesToSelectedBookshelf(seriesId) {
        const bookshelfSelect = document.getElementById('series-bookshelf-select');
        const bookshelf = this.findSelectedBookshelfOrNull(bookshelfSelect);
        if (bookshelf === null) {
            showMessage(SELECT_BOOKSHELF_MESSAGE);
            return;
        }
        const seriesBookIds = this.getSeries(seriesId).volumes.map(({ book }) => book.bookId);
        const addedCount = seriesBookIds.filter(bookId => !bookshelf.books.includes(bookId)).length;
        const skippedCount = seriesBookIds.length - addedCount;

        await this.session.addBooksToBookshelf(bookshelf.id, seriesBookIds);
        if (addedCount === 0) {
            showMessage(`📚 全${seriesBookIds.length}巻は既に「${bookshelf.name}」に追加済みです`);
        } else {
            const skippedNote = skippedCount > 0 ? `\n（${skippedCount}巻は既に追加済み）` : '';
            showMessage(`✅ 「${bookshelf.name}」に${addedCount}巻を追加しました！${skippedNote}`);
        }
        bookshelfSelect.value = '';
    }

    /**
     * 確認を取ってから、シリーズ詳細の選択欄で選ばれている本棚から、シリーズの全巻を外す。
     * @param {string} seriesId
     */
    async removeSeriesFromSelectedBookshelf(seriesId) {
        const bookshelfSelect = document.getElementById('series-bookshelf-select');
        const bookshelf = this.findSelectedBookshelfOrNull(bookshelfSelect);
        if (bookshelf === null) {
            showMessage(SELECT_BOOKSHELF_MESSAGE);
            return;
        }
        if (bookshelf.books.length === 0) {
            showMessage(`📚 「${bookshelf.name}」には本がありません`);
            return;
        }
        const series = this.getSeries(seriesId);
        if (!confirmAction(`「${bookshelf.name}」から「${series.seriesName}」の全巻を削除しますか？`)) {
            return;
        }

        const seriesBookIds = series.volumes.map(({ book }) => book.bookId);
        const removedCount = seriesBookIds.filter(bookId => bookshelf.books.includes(bookId)).length;
        await this.session.removeBooksFromBookshelf(bookshelf.id, seriesBookIds);
        this.onBooksRemoved(bookshelf.id);
        showMessage(removedCount > 0
            ? `✅ 「${bookshelf.name}」から${removedCount}巻を削除しました`
            : `📚 「${bookshelf.name}」にこのシリーズの本はありませんでした`);
        bookshelfSelect.value = '';
    }
}

export { BookshelfMembership };
