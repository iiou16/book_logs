// 表紙画像の遅延読み込み
/** 画面に入るどれだけ手前から画像を読み込み始めるか */
const PRELOAD_MARGIN = '50px';

/**
 * class="lazy" の画像を、画面に近づいてから読み込む。読み込み先は、画像の data-src に入れておく。
 */
class LazyImageLoader {
    constructor() {
        this.intersectionObserver = new IntersectionObserver(entries => {
            entries.filter(entry => entry.isIntersecting).forEach(entry => {
                const image = entry.target;
                image.src = image.dataset.src;
                image.classList.remove('lazy');
                this.intersectionObserver.unobserve(image);
            });
        }, { rootMargin: PRELOAD_MARGIN });
    }

    /** ページにある、まだ読み込んでいない画像を、遅延読み込みの対象に加える。 */
    observeImages() {
        document.querySelectorAll('.lazy').forEach(image => this.intersectionObserver.observe(image));
    }

    /**
     * 指定した要素の中に要素が足されるたびに、その中の画像を遅延読み込みの対象に加えるようにする。
     * 本のカードのように、後から足される画像のために使う。
     * @param {HTMLElement} container
     */
    watch(container) {
        new MutationObserver(() => this.observeImages()).observe(container, { childList: true, subtree: true });
    }
}

export { LazyImageLoader };
