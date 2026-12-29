/**
 * 本の詳細画面。本の情報とハイライトを出し、編集モードでは、本の情報・メモの書き換えと、本の削除を受ける。
 */
import { renderBookDetail } from './book-detail-html.js';
import { buildBookUpdates, findBookEditProblemOrNull, readBookEditForm } from './book-edit-form.js';
import { describeAssignmentOrNull } from './bookshelf-rule-text.js';
import { confirmAction, showMessage } from './dialogs.js';
import { showHighlights } from './highlights-view.js';
import { setHtml } from './html.js';
import { renderMemo } from './memo-html.js';

/** メモを付けていない本のメモ */
const EMPTY_NOTE = Object.freeze({ memo: '' });

/**
 * 詳細画面が、ほかの部品から受け取るもの。
 * @typedef {Object} BookDetailViewDependencies
 * @property {import('../usecases/library-session.js').LibrarySession} session - 本、メモ、本棚を読み、書き換える
 * @property {function(Object): {coverImageUrl: string|null, storeLink: {url: string, label: string, icon: string}, readerUrl: string|null}} describeBookLinks -
 *     本の表紙画像と、ストアと Kindle for Web へのリンクを返す
 * @property {function(string): boolean} isValidBookId - 商品コードの形（10 桁の英数字）を確かめる
 * @property {function(string): Promise<import('../domain/highlights.js').Highlight[]>} loadHighlights - 本の ID から、ハイライトを読み込む
 * @property {function(): void} onBookEdited - 本の情報を書き換えた後に呼ぶ処理
 * @property {function(): void} onBookDeleted - 本を消した後に呼ぶ処理
 * @property {function(string): void} onAddToBookshelf - 「本棚に追加」を押したときに、本の ID を渡して呼ぶ処理
 * @property {function(string, string): void} onRemoveFromBookshelf - 本棚から外すボタンを押したときに、
 *     本の ID と本棚の ID を渡して呼ぶ処理
 */

class BookDetailView {
    /**
     * @param {BookDetailViewDependencies} dependencies
     */
    constructor(dependencies) {
        Object.assign(this, dependencies);
        this.modal = document.getElementById('book-modal');
        this.modalBody = document.getElementById('modal-body');
        document.getElementById('modal-close').addEventListener('click', () => this.close());
    }

    /**
     * 本の詳細画面を開く。開いているときは、中身を置き換える。
     * @param {import('../domain/book.js').BookRecord} book
     * @param {boolean} [isEditMode] - 編集モードで開くか。省くと、表示だけのモードで開く
     */
    show(book, isEditMode = false) {
        const { userData } = this.session;
        const note = userData.notes[book.bookId] ?? EMPTY_NOTE;
        setHtml(this.modalBody, renderBookDetail({
            book,
            note,
            isEditMode,
            bookshelves: userData.bookshelves,
            assignmentNote: describeAssignmentOrNull(userData, book.bookId),
            ...this.describeBookLinks(book)
        }));
        this.bindModeButtons(book);
        this.bindEditActions(book);
        this.bindMemo(book, isEditMode);
        // ハイライトは詳細を開いた後で読み込む。読み込みを待たずに、本の情報を先に見せる
        showHighlights(this.modalBody.querySelector('.book-highlights-section'), () => this.loadHighlights(book.bookId));
        this.modal.classList.add('show');
    }

    /** 詳細画面を閉じて、中身を消す。 */
    close() {
        this.modal.classList.remove('show');
        this.modalBody.replaceChildren();
    }

    bindModeButtons(book) {
        this.modalBody.querySelector('.edit-mode-btn').addEventListener('click', () => this.show(book, true));
        this.modalBody.querySelector('.cancel-edit-btn').addEventListener('click', () => this.show(book, false));
    }

    bindEditActions(book) {
        const { bookId } = book;
        this.modalBody.querySelector('.save-book-changes').addEventListener('click', () => this.saveBookChanges(book));
        this.modalBody.querySelector('.delete-btn').addEventListener('click', () => this.deleteBook(book));
        this.modalBody.querySelector('.add-to-bookshelf').addEventListener('click', () => this.onAddToBookshelf(bookId));
        this.modalBody.querySelectorAll('.remove-from-bookshelf').forEach(button => {
            button.addEventListener('click', () => this.onRemoveFromBookshelf(bookId, button.dataset.bookshelfId));
        });
    }

    bindMemo(book, isEditMode) {
        const textarea = this.modalBody.querySelector('.note-textarea');
        textarea.addEventListener('blur', async () => {
            // セッションが返す Promise は、セッションの中で失敗を受けてあるので、捨てると失敗がどこにも届かない。
            // ここで待って、保存の失敗を、受けられなかった失敗を知らせる仕組みに届ける
            await this.session.setMemo(book.bookId, textarea.value);
        });
        if (isEditMode) {
            textarea.addEventListener('input', () => this.updateMemoPreview(textarea.value.trim()));
        }
    }

    updateMemoPreview(memo) {
        const preview = this.modalBody.querySelector('.note-preview');
        if (memo === '') {
            preview.style.display = 'none';
            return;
        }
        setHtml(preview.querySelector('.note-preview-content'), renderMemo(memo));
        preview.style.display = 'block';
    }

    /**
     * 編集欄の値で、本の情報を書き換える。保存できない値のときは、理由を知らせて、編集を続けさせる。
     * @param {import('../domain/book.js').BookRecord} currentBook - 書き換える前の本
     */
    async saveBookChanges(currentBook) {
        const { bookId } = currentBook;
        const values = readBookEditForm(this.modalBody.querySelector('.book-edit-section'));
        const problem = findBookEditProblemOrNull(values, {
            currentBookId: bookId,
            isValidBookId: this.isValidBookId,
            hasBook: candidateId => this.session.books.some(book => book.bookId === candidateId)
        });
        if (problem !== null) {
            showMessage(problem);
            return;
        }

        await this.session.updateBook(bookId, buildBookUpdates(values, currentBook));
        this.onBookEdited();
        showMessage('✅ 本の情報を更新しました');

        // 商品コードを変えた本は、一覧での場所が変わりうるので、詳細を閉じて一覧を見せる
        if (values.bookId !== bookId) {
            this.close();
            return;
        }
        this.show(this.session.books.find(book => book.bookId === bookId), false);
    }

    /**
     * 確認を取ってから、本を蔵書から消す。メモ・本棚・並び順・シリーズ設定からも消える。
     * @param {import('../domain/book.js').BookRecord} book
     */
    async deleteBook(book) {
        const isConfirmed = confirmAction(
            `🗑️ 書籍「${book.title}」を完全削除しますか？\n\n⚠️ この操作は取り消せません。\n📝 お気に入り、メモ、本棚からも削除されます。`
        );
        if (!isConfirmed) {
            return;
        }
        await this.session.deleteBook(book.bookId);
        this.onBookDeleted();
        this.close();
        showMessage(`✅ 「${book.title}」を削除しました`);
    }
}

export { BookDetailView };
