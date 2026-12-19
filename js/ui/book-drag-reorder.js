/**
 * 一覧の本のカードを、ドラッグで並べ替えられるようにする。
 */

const DROP_TARGET_BORDER = '3px solid #3498db';

function clearDropTargetMarks() {
    document.querySelectorAll('.book-item').forEach(item => {
        item.style.borderLeft = '';
    });
}

class BookDragReorder {
    /**
     * @param {function(string, string): void} onReorder - 本を別の本の上に落としたときに、
     *     動かした本の ID と、落とした先の本の ID を渡して呼ぶ処理
     */
    constructor(onReorder) {
        this.onReorder = onReorder;
        this.draggedElement = null;
    }

    /**
     * 本のカードに、ドラッグのつまみと、ドラッグの処理を付ける。
     * @param {HTMLElement} bookElement - createBookCardElement が作ったカード。data-book-id に本の ID を持つ
     */
    attach(bookElement) {
        bookElement.draggable = true;
        const dragHandle = document.createElement('div');
        dragHandle.className = 'drag-handle';
        dragHandle.textContent = '⋮⋮';
        bookElement.querySelector('.book-cover-container').prepend(dragHandle);

        bookElement.addEventListener('dragstart', event => this.handleDragStart(event, bookElement));
        bookElement.addEventListener('dragover', event => this.handleDragOver(event, bookElement));
        bookElement.addEventListener('drop', event => this.handleDrop(event, bookElement));
        bookElement.addEventListener('dragend', () => this.handleDragEnd(bookElement));

        // ドラッグ中やつまみを押したときは、表紙のリンクや「詳細」まで届かせない。
        // リンク自身のハンドラより先に止めるため、キャプチャ段階で受ける。
        bookElement.addEventListener('click', event => {
            if (event.target.closest('.drag-handle') || bookElement.classList.contains('dragging')) {
                event.preventDefault();
                event.stopPropagation();
            }
        }, true);
    }

    handleDragStart(event, bookElement) {
        this.draggedElement = bookElement;
        bookElement.classList.add('dragging');
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', bookElement.dataset.bookId);
    }

    handleDragOver(event, bookElement) {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        if (bookElement !== this.draggedElement) {
            bookElement.style.borderLeft = DROP_TARGET_BORDER;
        }
    }

    handleDrop(event, bookElement) {
        event.stopPropagation();
        // ファイルや、ほかの場所の文字を引いてきたときは、動かす本がないので並べ替えない
        if (this.draggedElement !== null && bookElement !== this.draggedElement) {
            this.onReorder(this.draggedElement.dataset.bookId, bookElement.dataset.bookId);
        }
        clearDropTargetMarks();
    }

    handleDragEnd(bookElement) {
        bookElement.classList.remove('dragging');
        this.draggedElement = null;
        clearDropTargetMarks();
    }
}

export { BookDragReorder };
