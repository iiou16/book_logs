/**
 * Kindle のファイルから読んだ本の、蔵書への取り込み。
 */
import { createKindleImportRecord } from '../domain/book.js';
import { planKindleAutoImport } from '../domain/kindle-auto-import.js';
import { updateBook } from '../domain/library.js';
import { addBooksWithAutoAssign } from './bookshelf-auto-assign.js';

/**
 * 取り込みの結果。
 * @typedef {Object} ImportResult
 * @property {number} total - 取り込もうとした本の数
 * @property {number} added - 蔵書に足した本の数
 * @property {number} skipped - 足さなかった本の数。蔵書にすでにある本と、取り込もうとした中で ID が重なった 2 冊目以降
 * @property {number} assigned - 足した本のうち、決まりに従って本棚に入れた本の数
 */

/**
 * 本が蔵書にすでにあるかを調べる関数を作る。
 * @param {readonly import('../domain/book.js').BookRecord[]} libraryBooks - 蔵書の本
 * @returns {function(import('../domain/book.js').BookRecord): boolean} 同じ ID の本が蔵書にあれば true を返す関数
 */
function createExistingBookChecker(libraryBooks) {
    const existingBookIds = new Set(libraryBooks.map(book => book.bookId));
    return book => existingBookIds.has(book.bookId);
}

/**
 * 選んだ本を、Kindle から取り込んだ本として蔵書に足し、決まりに従って本棚に入れる。蔵書にすでにある本は足さない。
 * @param {import('./library-session.js').LibrarySession} session
 * @param {readonly import('../domain/book.js').BookRecord[]} selectedBooks - 取り込む本
 * @param {number} importedAt - 取り込んだ日時（1970 年からのミリ秒）
 * @returns {Promise<ImportResult>}
 */
async function importKindleBooks(session, selectedBooks, importedAt) {
    const knownBookIds = new Set(session.books.map(book => book.bookId));
    const newBooks = [];
    selectedBooks.forEach(book => {
        if (!knownBookIds.has(book.bookId)) {
            knownBookIds.add(book.bookId);
            newBooks.push(createKindleImportRecord(book, importedAt));
        }
    });

    const assigned = await session.addBooks(newBooks, importedAt);
    return {
        total: selectedBooks.length, added: newBooks.length, skipped: selectedBooks.length - newBooks.length, assigned
    };
}

/**
 * 確かめ済みの Kindle の本の ID の保存先。
 * @typedef {Object} KnownKindleBooksStore
 * @property {function(): Promise<string[]|null>} loadOrNull - 確かめ済みの本の ID を読む。まだ保存していなければ null
 * @property {function(readonly string[]): Promise<void>} save - 確かめ済みの本の ID を保存する
 */

/**
 * Amazon から取得した Kindle の本の一覧から、まだ確かめていない新しい本を蔵書に足し、一覧の本を確かめ済みとして覚える。
 * 足した本は、決まりに従って本棚に入れる。
 * 蔵書にもうある本には、Amazon が漫画としているかの値を、一覧から写す。写しただけでは、本棚の中身は変えない
 * （いまある本の振り分けは、利用者が確かめてから実行する、まとめての振り分けが受け持つ）。
 *
 * 足す本も、値を写す本もなければ、蔵書もユーザーデータも保存しない。新しく覚える本がなければ、確かめ済みの ID も保存しない。
 * 蔵書を保存できなかったときは、確かめ済みの ID を保存しない。足せなかった本を、次の起動でもう一度足すためである。
 *
 * @param {{session: import('./library-session.js').LibrarySession, knownBooksStore: KnownKindleBooksStore}} stores -
 *     本を足す蔵書と、確かめ済みの ID の保存先
 * @param {readonly import('../domain/book.js').BookRecord[]} kindleBooks - 取得した一覧の本
 * @param {number} importedAt - 取り込んだ日時（1970 年からのミリ秒）
 * @returns {Promise<{addedBooks: import('../domain/book.js').BookRecord[], assignedCount: number, mangaOrComicUpdatedCount: number}>}
 *     蔵書に足した本（足した本がなければ空）と、そのうち本棚に入れた冊数と、蔵書にもうあった本のうち、
 *     Amazon が漫画としているかの値を写した冊数
 * @throws {Error} 確かめ済みの ID を読めなかったとき、蔵書か、確かめ済みの ID を、保存できなかったとき。保存先の例外をそのまま投げる
 */
async function autoImportKindleBooks({ session, knownBooksStore }, kindleBooks, importedAt) {
    const knownBookIdsOrNull = await knownBooksStore.loadOrNull();
    let plan;
    let addedBooks = [];
    let assignedCount = 0;
    // 順番を待っている変更が先に蔵書を変えることがあるので、足す本は、変更を適用する時点の蔵書から決める
    await session.applyChange(snapshot => {
        plan = planKindleAutoImport(kindleBooks, snapshot.library.books, knownBookIdsOrNull);
        addedBooks = plan.booksToAdd.map(book => createKindleImportRecord(book, importedAt));
        const library = plan.mangaOrComicUpdates.reduce(
            (updated, { bookId, mangaOrComic }) => updateBook(updated, bookId, { mangaOrComic }), snapshot.library
        );
        const added = addBooksWithAutoAssign({ ...snapshot, library }, addedBooks, importedAt);
        ({ assignedCount } = added);
        // 変えるものがなければ、渡された状態そのものを返して、保存を省かせる
        return addedBooks.length === 0 && plan.mangaOrComicUpdates.length === 0 ? snapshot : added.snapshot;
    });
    if (plan.knownBookIds !== knownBookIdsOrNull) {
        await knownBooksStore.save(plan.knownBookIds);
    }
    return { addedBooks, assignedCount, mangaOrComicUpdatedCount: plan.mangaOrComicUpdates.length };
}

export { createExistingBookChecker, importKindleBooks, autoImportKindleBooks };
