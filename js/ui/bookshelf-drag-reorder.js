/**
 * 本棚の管理画面の、ドラッグでの本棚の並べ替え。
 */

const DROP_TARGET_BORDER = '2px solid #3498db';

/**
 * 本棚の並びに、ドラッグで並べ替える処理を登録する。
 *
 * 並びの中の本棚（class="bookshelf-item" と data-id を持つ要素）が描き直されても働くように、並びの入れ物に登録する。
 *
 * @param {HTMLElement} container - 本棚を並べている入れ物
 * @param {function(string, string): void} onMove - 本棚を別の本棚の上に落としたときに、
 *     動かした本棚の ID と、落とした先の本棚の ID を渡して呼ぶ処理
 */
function bindBookshelfDragReorder(container, onMove) {
    let draggedItem = null;
    const clearDropMarks = () => {
        container.querySelectorAll('.bookshelf-item').forEach(item => {
            item.style.borderTop = '';
        });
    };

    container.addEventListener('dragstart', event => {
        if (event.target.classList.contains('bookshelf-item')) {
            draggedItem = event.target;
            draggedItem.classList.add('dragging');
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', draggedItem.dataset.id);
        }
    });
    container.addEventListener('dragover', event => {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        const target = event.target.closest('.bookshelf-item');
        if (target !== null && target !== draggedItem) {
            target.style.borderTop = DROP_TARGET_BORDER;
        }
    });
    container.addEventListener('dragleave', event => {
        const target = event.target.closest('.bookshelf-item');
        if (target !== null) {
            target.style.borderTop = '';
        }
    });
    container.addEventListener('drop', event => {
        event.preventDefault();
        const target = event.target.closest('.bookshelf-item');
        // ほかの場所からドラッグしてきたもの（ファイルなど）を落とされたときは、動かす本棚がない
        if (draggedItem !== null && target !== null && target !== draggedItem) {
            onMove(draggedItem.dataset.id, target.dataset.id);
        }
        // 並びが描き直されると、動かしていた要素は文書から外れて dragend が入れ物まで届かないので、ここでも忘れる
        draggedItem = null;
        clearDropMarks();
    });
    container.addEventListener('dragend', event => {
        if (event.target.classList.contains('bookshelf-item')) {
            event.target.classList.remove('dragging');
            draggedItem = null;
        }
        clearDropMarks();
    });
}

export { bindBookshelfDragReorder };
