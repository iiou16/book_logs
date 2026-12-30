// Amazon から取得した Kindle の本の一覧から、蔵書に自動で足す本と、蔵書の本に写す値を選ぶ

/** Kindle から取り込んだ本の、取り込み元の値 */
const KINDLE_IMPORT_SOURCE = 'kindle_import';

/**
 * @typedef {Object} KindleAutoImportPlan
 * @property {import('./book.js').BookRecord[]} booksToAdd - 蔵書に足す本。一覧にある順で、同じ ID の本は 1 冊だけ
 * @property {readonly string[]|null} knownBookIds - この一覧を確かめ終えた後の、確かめ済みの本の ID。
 *     まだ 1 冊も確かめていなければ null
 * @property {{bookId: string, mangaOrComic: boolean}[]} mangaOrComicUpdates - 蔵書にもうある本のうち、
 *     Amazon が漫画としているかの値が、一覧の値と違う本と、一覧の値。蔵書の順
 */

/**
 * 蔵書にもうある本のうち、Amazon が漫画としているかの値を、一覧の値に書き換える本を選ぶ。
 *
 * 蔵書の本は、足した後は一覧から書き換えないので、足した後に一覧に入った値は、ここで選ばないと届かない。
 * 一覧に値のない本（Amazon から値を受け取れていない本）は、蔵書の値を残す。
 *
 * @param {readonly import('./book.js').BookRecord[]} kindleBooks - 取得した一覧の本。同じ ID の本が重なっていれば、値を持つもののうち、先のものを使う
 * @param {readonly import('./book.js').BookRecord[]} libraryBooks
 * @returns {{bookId: string, mangaOrComic: boolean}[]}
 */
function findMangaOrComicUpdates(kindleBooks, libraryBooks) {
    const listedValues = new Map();
    kindleBooks.forEach(book => {
        if (book.mangaOrComic !== undefined && !listedValues.has(book.bookId)) {
            listedValues.set(book.bookId, book.mangaOrComic);
        }
    });
    return libraryBooks
        .filter(book => listedValues.has(book.bookId) && listedValues.get(book.bookId) !== book.mangaOrComic)
        .map(book => ({ bookId: book.bookId, mangaOrComic: listedValues.get(book.bookId) }));
}

/**
 * 一覧の本が、まだ確かめていない新しい本かを返す関数を作る。
 *
 * 確かめ済みの ID を持っていれば、そこにない本を新しい本とする。
 * まだ持っていないときは、蔵書にある、Kindle から取り込んだ本のどれよりも後に買った本だけを新しい本とする。
 * それより前に買った本で蔵書にないものは、利用者が取り込まなかったか消した本なので、足さない。
 * Kindle から取り込んだ本が蔵書に 1 冊もなければ、比べる相手がないので、一覧の本をすべて新しい本とする。
 * Kindle から取り込んだ本はあるのに、どれも購入日を持たないときは、比べられないので、どの本も新しい本としない。
 *
 * @param {readonly import('./book.js').BookRecord[]} libraryBooks
 * @param {readonly string[]|null} knownBookIdsOrNull
 * @returns {function(import('./book.js').BookRecord): boolean}
 */
function createNewBookChecker(libraryBooks, knownBookIdsOrNull) {
    if (knownBookIdsOrNull !== null) {
        const knownBookIds = new Set(knownBookIdsOrNull);
        return book => !knownBookIds.has(book.bookId);
    }
    const kindleBooks = libraryBooks.filter(book => book.source === KINDLE_IMPORT_SOURCE);
    if (kindleBooks.length === 0) {
        return () => true;
    }
    const acquiredTimes = kindleBooks.map(book => book.acquiredTime).filter(time => typeof time === 'number');
    if (acquiredTimes.length === 0) {
        return () => false;
    }
    const newestAcquiredTime = Math.max(...acquiredTimes);
    return book => typeof book.acquiredTime === 'number' && book.acquiredTime > newestAcquiredTime;
}

/**
 * Kindle の本の一覧から、蔵書に足す本と、確かめ済みとして覚える本の ID と、蔵書の本に写す値を決める。
 *
 * 一度確かめた本は、蔵書になくても二度と足さない。利用者が消した本や、ID を変えた本が、次の起動で戻らないようにするためである。
 *
 * @param {readonly import('./book.js').BookRecord[]} kindleBooks - 取得した一覧の本。同じ ID の本が重なっていてもよい
 * @param {readonly import('./book.js').BookRecord[]} libraryBooks - 今の蔵書の本
 * @param {readonly string[]|null} knownBookIdsOrNull - 確かめ済みの本の ID。まだ持っていなければ null
 * @returns {KindleAutoImportPlan} knownBookIds は、渡した ID に一覧の本の ID を足したもの。
 *     新しく覚える ID がなければ、渡した値（配列か null）をそのまま返す。
 *     空の一覧では何も確かめていないので、null を渡して一覧が空なら、null のままである
 */
function planKindleAutoImport(kindleBooks, libraryBooks, knownBookIdsOrNull) {
    const isNewBook = createNewBookChecker(libraryBooks, knownBookIdsOrNull);
    const libraryBookIds = new Set(libraryBooks.map(book => book.bookId));
    const knownBookIds = new Set(knownBookIdsOrNull ?? []);
    const listedBookIds = new Set();
    const booksToAdd = [];

    kindleBooks.forEach(book => {
        if (listedBookIds.has(book.bookId)) {
            return;
        }
        listedBookIds.add(book.bookId);
        if (!libraryBookIds.has(book.bookId) && isNewBook(book)) {
            booksToAdd.push(book);
        }
    });

    const newlyKnownBookIds = [...listedBookIds].filter(bookId => !knownBookIds.has(bookId));
    return {
        booksToAdd,
        knownBookIds: newlyKnownBookIds.length === 0 ? knownBookIdsOrNull : [...knownBookIds, ...newlyKnownBookIds],
        mangaOrComicUpdates: findMangaOrComicUpdates(kindleBooks, libraryBooks)
    };
}

export { planKindleAutoImport };
