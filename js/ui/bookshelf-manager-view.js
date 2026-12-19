/**
 * 本棚の管理画面。本棚の作成、編集、削除、並べ替えと、共有ページを作る画面への入口を置く。
 */
import { getBookshelf } from '../domain/user-data.js';
import { bindBookshelfDragReorder } from './bookshelf-drag-reorder.js';
import { DEFAULT_BOOKSHELF_EMOJI, formatBookshelfLabel } from './bookshelf-label.js';
import { confirmAction, showMessage } from './dialogs.js';
import { html, setHtml } from './html.js';

const FORM_TITLES = { create: '📚 新しい本棚', edit: '📚 本棚を編集' };

/**
 * 本棚の管理画面が、ほかの部品から受け取るもの。
 * @typedef {Object} BookshelfManagerViewDependencies
 * @property {import('../usecases/library-session.js').LibrarySession} session - 本棚を読み、変える。
 *     本棚が変わるたびに、管理画面の本棚の並びを描き直す
 * @property {function(): Date} getNow - 今の時刻を返す。新しい本棚の ID と、作成・更新の日時に使う
 * @property {function(string): void} onShareBookshelf - 共有ページを作るボタンを押したときに、本棚の ID を渡して呼ぶ処理
 */

class BookshelfManagerView {
    /**
     * @param {BookshelfManagerViewDependencies} dependencies
     */
    constructor(dependencies) {
        Object.assign(this, dependencies);
        this.modal = document.getElementById('bookshelf-modal');
        this.list = document.getElementById('bookshelves-list');
        this.formModal = document.getElementById('bookshelf-form-modal');
        this.nameInput = document.getElementById('bookshelf-name');
        this.emojiInput = document.getElementById('bookshelf-emoji');
        this.descriptionInput = document.getElementById('bookshelf-description');
        this.isPublicInput = document.getElementById('bookshelf-is-public');
        /** @type {string|null} フォームで編集している本棚の ID。新しい本棚を作っているときと、フォームを閉じている間は null */
        this.editingBookshelfId = null;
        this.session.subscribe((snapshot, previous) => {
            if (snapshot.userData.bookshelves !== previous.userData.bookshelves) {
                this.renderList();
            }
        });
    }

    /** 管理画面とフォームの、ボタン・キー・ドラッグの処理を登録する。起動時に 1 度だけ呼ぶ。 */
    bindControls() {
        document.getElementById('manage-bookshelves').addEventListener('click', () => this.open());
        document.getElementById('bookshelf-modal-close').addEventListener('click', () => this.close());
        document.getElementById('add-bookshelf').addEventListener('click', () => this.showForm(null));
        document.getElementById('bookshelf-form-modal-close').addEventListener('click', () => this.closeForm());
        document.getElementById('cancel-bookshelf-form').addEventListener('click', () => this.closeForm());
        document.getElementById('save-bookshelf-form').addEventListener('click', () => this.saveForm());
        this.nameInput.addEventListener('keypress', event => {
            if (event.key === 'Enter') {
                this.saveForm();
            }
        });

        this.list.addEventListener('click', event => {
            const { classList, dataset } = event.target;
            if (classList.contains('edit-bookshelf')) {
                this.showForm(dataset.id);
            } else if (classList.contains('delete-bookshelf')) {
                this.deleteBookshelf(dataset.id);
            } else if (classList.contains('share-bookshelf')) {
                this.onShareBookshelf(dataset.id);
            }
        });
        bindBookshelfDragReorder(this.list, (draggedId, targetId) => this.session.moveBookshelf(draggedId, targetId));
    }

    open() {
        this.renderList();
        this.modal.classList.add('show');
    }

    close() {
        this.modal.classList.remove('show');
    }

    renderList() {
        setHtml(this.list, html`${this.session.userData.bookshelves.map(bookshelf => html`
            <div class="bookshelf-item" data-id="${bookshelf.id}" draggable="true">
                <div class="bookshelf-drag-handle">⋮⋮</div>
                <div class="bookshelf-info">
                    <h4>${formatBookshelfLabel(bookshelf)} ${
                        bookshelf.isPublic ? html`<span class="public-badge">📤 公開中</span>` : ''}</h4>
                    <p>${bookshelf.description || ''}</p>
                    <span class="book-count">${bookshelf.books.length}冊</span>
                </div>
                <div class="bookshelf-actions">
                    <button class="btn btn-secondary edit-bookshelf" data-id="${bookshelf.id}">編集</button>
                    ${bookshelf.isPublic
                        ? html`<button class="btn btn-primary share-bookshelf" data-id="${bookshelf.id}">📄 静的ページ生成</button>`
                        : ''}
                    <button class="btn btn-danger delete-bookshelf" data-id="${bookshelf.id}">削除</button>
                </div>
            </div>
        `)}`);
    }

    /**
     * 本棚のフォームを開く。
     * @param {string|null} bookshelfId - 編集する本棚の ID。null なら、新しい本棚を作るフォームとして開く
     * @throws {import('../domain/errors.js').BookshelfNotFoundError} その ID の本棚がないとき
     */
    showForm(bookshelfId) {
        const bookshelf = bookshelfId === null ? null : getBookshelf(this.session.userData, bookshelfId);
        document.getElementById('bookshelf-form-title').textContent =
            bookshelf === null ? FORM_TITLES.create : FORM_TITLES.edit;
        this.nameInput.value = bookshelf?.name ?? '';
        this.emojiInput.value = bookshelf?.emoji || DEFAULT_BOOKSHELF_EMOJI;
        this.descriptionInput.value = bookshelf?.description ?? '';
        this.isPublicInput.checked = bookshelf?.isPublic ?? false;
        this.editingBookshelfId = bookshelfId;

        this.formModal.classList.add('show');
        this.nameInput.focus();
    }

    closeForm() {
        this.formModal.classList.remove('show');
        this.editingBookshelfId = null;
    }

    /** フォームの内容で、本棚を作るか、編集中の本棚を書き換えて、フォームを閉じる。名前が空なら、知らせて何もしない。 */
    async saveForm() {
        const name = this.nameInput.value.trim();
        if (name === '') {
            showMessage('本棚の名前を入力してください');
            this.nameInput.focus();
            return;
        }

        const details = {
            name,
            emoji: this.emojiInput.value.trim() || DEFAULT_BOOKSHELF_EMOJI,
            description: this.descriptionInput.value.trim(),
            isPublic: this.isPublicInput.checked
        };
        const now = this.getNow();
        if (this.editingBookshelfId === null) {
            await this.session.addBookshelf({
                id: `bookshelf_${now.getTime()}`, ...details, books: [], createdAt: now.toISOString()
            });
        } else {
            await this.session.updateBookshelf(this.editingBookshelfId, { ...details, lastUpdated: now.toISOString() });
        }
        this.closeForm();
    }

    /**
     * 確認を取ってから、本棚を消す。
     * @param {string} bookshelfId
     * @throws {import('../domain/errors.js').BookshelfNotFoundError} その ID の本棚がないとき
     */
    async deleteBookshelf(bookshelfId) {
        const bookshelf = getBookshelf(this.session.userData, bookshelfId);
        if (confirmAction(`📚 本棚「${bookshelf.name}」を削除しますか？\n\n⚠️ この操作は取り消せません。`)) {
            await this.session.removeBookshelf(bookshelfId);
        }
    }
}

export { BookshelfManagerView };
