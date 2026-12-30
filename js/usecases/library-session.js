// 蔵書とユーザーデータを 1 つの状態として持ち、操作を受けて、保存し、購読者に知らせる
import * as autoAssignOperations from '../domain/bookshelf-auto-assign.js';
import { removeBook, updateBook } from '../domain/library.js';
import { normalizeSettings } from '../domain/settings.js';
import { SeriesManager } from '../domain/series.js';
import * as userDataOperations from '../domain/user-data.js';
import { addBooksWithAutoAssign } from './bookshelf-auto-assign.js';
import { importLegacyData } from './legacy-data.js';

/**
 * @typedef {Object} LibrarySnapshot
 * @property {import('../domain/library.js').Library} library - 蔵書
 * @property {import('../domain/user-data.js').UserData} userData - 本棚・メモ・並び順・シリーズ設定・表示の設定
 */

/**
 * @typedef {Object} LibraryRepository
 * @property {() => Promise<{library: import('../domain/library.js').Library, userData: Object}|null>} loadOrNull -
 *     保存済みの蔵書とユーザーデータ。保存先に、まだ何も取り込んでいなければ null。読めなければ例外
 * @property {(snapshot: LibrarySnapshot, previous: LibrarySnapshot) => Promise<void>} save -
 *     snapshot を保存する。previous は直前の状態で、変わった部分だけを書くために使ってよい。
 *     保存できなければ例外を投げる。保存先が断ったときは、保存先は previous の内容のままである
 * @property {(data: import('./legacy-data.js').LegacyData, options: {replaceExisting: boolean}) => Promise<void>} importData -
 *     蔵書・ユーザーデータ・確かめ済みの Kindle の本の ID を、まとめて保存先へ取り込む。
 *     replaceExisting が false なら、取り込み済みのときに例外を投げる。取り込めなければ例外を投げる。
 *     保存先が断ったときは、保存先は変わらない
 */

/**
 * @callback SnapshotListener
 * @param {LibrarySnapshot} snapshot - 新しい状態
 * @param {LibrarySnapshot} previous - 直前の状態
 */

/**
 * オブジェクトと配列を、中身まで書き換えられないようにする。
 * @param {*} value
 * @returns {*} 渡した値そのもの
 */
function deepFreeze(value) {
    // 凍結済みの値は、中身もこの関数で凍結済みである。状態の大半は操作の前後で同じ値を使い回すため、ここで止める
    if (value === null || typeof value !== 'object' || Object.isFrozen(value)) {
        return value;
    }
    Object.values(value).forEach(deepFreeze);
    return Object.freeze(value);
}

/**
 * 変更は保存できたが、それを知らせた購読者が例外を投げたことを表す。
 * 状態は新しい内容に入れ替わっている。
 */
class SnapshotListenerError extends Error {
    /**
     * @param {unknown[]} listenerErrors - 購読者が投げた例外。呼んだ順
     */
    constructor(listenerErrors) {
        const reasons = listenerErrors.map(error => (error instanceof Error ? error.message : String(error))).join(' / ');
        super(`変更は保存しましたが、画面への反映に失敗しました。ページを再読み込みしてください: ${reasons}`, {
            cause: listenerErrors[0]
        });
        this.name = 'SnapshotListenerError';
        this.listenerErrors = listenerErrors;
    }
}

class LibrarySession {
    /**
     * @param {LibraryRepository} repository - 状態の保存先
     * @param {LibrarySnapshot} snapshot - 最初の状態。以後、このオブジェクトは書き換えられなくなる
     */
    constructor(repository, snapshot) {
        this.repository = repository;
        this.snapshot = deepFreeze(snapshot);
        this.listeners = new Set();
        this.lastChange = Promise.resolve();
    }

    /** @returns {import('../domain/library.js').Library} 今の蔵書。書き換えられない */
    get library() {
        return this.snapshot.library;
    }

    /** @returns {import('../domain/book.js').BookRecord[]} 今の蔵書の本。書き換えられない */
    get books() {
        return this.snapshot.library.books;
    }

    /** @returns {import('../domain/user-data.js').UserData} 今のユーザーデータ。書き換えられない */
    get userData() {
        return this.snapshot.userData;
    }

    /**
     * 状態が変わるたびに呼ぶ関数を登録する。
     * @param {SnapshotListener} listener - 保存が済み、状態が入れ替わった後に呼ばれる
     * @returns {() => void} 登録を外す関数
     */
    subscribe(listener) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /**
     * 状態を変える。新しい状態を作り、保存し、保存できたら状態を入れ替えて購読者に知らせる。
     *
     * 前の変更の保存が終わってから始めるので、続けて呼んでも、保存は呼んだ順に 1 つずつ行われる。
     *
     * @param {(snapshot: LibrarySnapshot) => LibrarySnapshot} change - 今の状態から新しい状態を作る関数。
     *     渡された状態を書き換えてはならない
     * @returns {Promise<void>} 保存と通知が済んだら解決する。change か保存が例外を投げたら、状態を変えずにその例外で拒否する。
     *     購読者が例外を投げたら、状態は入れ替えたまま、残りの購読者にも知らせてから SnapshotListenerError で拒否する
     */
    applyChange(change) {
        const applied = this.lastChange.then(async () => {
            const previous = this.snapshot;
            const next = deepFreeze(change(previous));
            await this.repository.save(next, previous);
            this.snapshot = next;
            this.notifyListeners(next, previous);
        });
        // 失敗は applied を受け取った呼び出し元に伝わる。次の変更まで止めないよう、順番待ちの側では失敗を引き継がない
        this.lastChange = applied.catch(() => undefined);
        return applied;
    }

    /**
     * すべての購読者に、状態が変わったことを知らせる。
     * @param {LibrarySnapshot} snapshot
     * @param {LibrarySnapshot} previous
     * @throws {SnapshotListenerError} 購読者が例外を投げたとき。残りの購読者にも知らせてから投げる
     */
    notifyListeners(snapshot, previous) {
        const listenerErrors = [];
        this.listeners.forEach(listener => {
            try {
                listener(snapshot, previous);
            } catch (error) {
                // 1 つの購読者の失敗で、ほかの購読者が古い状態のまま残らないよう、全員に知らせ終えてからまとめて投げる
                listenerErrors.push(error);
            }
        });
        if (listenerErrors.length > 0) {
            throw new SnapshotListenerError(listenerErrors);
        }
    }

    /**
     * ユーザーデータだけを変える。
     * @param {(userData: import('../domain/user-data.js').UserData) => import('../domain/user-data.js').UserData} change
     * @returns {Promise<void>}
     */
    changeUserData(change) {
        return this.applyChange(snapshot => ({ ...snapshot, userData: change(snapshot.userData) }));
    }

    /**
     * 本のメモを書き換える。
     * @param {string} bookId
     * @param {string} memo
     * @returns {Promise<void>}
     */
    setMemo(bookId, memo) {
        return this.changeUserData(userData => userDataOperations.setMemo(userData, bookId, memo));
    }

    /**
     * 読書の履歴 1 件への、手での直しを保存する。
     * @param {string} entryId - 直す履歴の ID
     * @param {import('../domain/reading-corrections.js').ReadingCorrection} correction - reviseReadingCorrection で作った直し
     * @returns {Promise<void>} 直しが決められた形でなければ InvalidReadingCorrectionError で拒否する。そのとき状態は変わらない
     */
    setReadingCorrection(entryId, correction) {
        return this.changeUserData(userData => userDataOperations.setReadingCorrection(userData, entryId, correction));
    }

    /**
     * 読書の履歴 1 件への、手での直しを消す。
     * @param {string} entryId
     * @returns {Promise<void>}
     */
    removeReadingCorrection(entryId) {
        return this.changeUserData(userData => userDataOperations.removeReadingCorrection(userData, entryId));
    }

    /**
     * 本棚を足す。
     * @param {import('../domain/user-data.js').Bookshelf} bookshelf
     * @returns {Promise<void>}
     */
    addBookshelf(bookshelf) {
        return this.changeUserData(userData => userDataOperations.addBookshelf(userData, bookshelf));
    }

    /**
     * 本棚の項目を書き換える。
     * @param {string} bookshelfId
     * @param {Partial<import('../domain/user-data.js').Bookshelf>} changes
     * @returns {Promise<void>} その ID の本棚がなければ BookshelfNotFoundError で拒否する
     */
    updateBookshelf(bookshelfId, changes) {
        return this.changeUserData(userData => userDataOperations.updateBookshelf(userData, bookshelfId, changes));
    }

    /**
     * 本棚を消す。
     * @param {string} bookshelfId
     * @returns {Promise<void>} その ID の本棚がなければ BookshelfNotFoundError で拒否する
     */
    removeBookshelf(bookshelfId) {
        return this.changeUserData(userData => userDataOperations.removeBookshelf(userData, bookshelfId));
    }

    /**
     * 本棚を、別の本棚が今ある位置へ動かす。
     * @param {string} bookshelfId
     * @param {string} targetBookshelfId
     * @returns {Promise<void>} どちらかの本棚がなければ BookshelfNotFoundError で拒否する
     */
    moveBookshelf(bookshelfId, targetBookshelfId) {
        return this.changeUserData(
            userData => userDataOperations.moveBookshelf(userData, bookshelfId, targetBookshelfId)
        );
    }

    /**
     * 利用者の操作で、本棚に本を足す。すでに入っている本は足さない。
     * 足した本は、手で入れた本として扱う。前に、その本棚から手で外した本なら、外した覚えを消し、
     * 自動の振り分けが外さないように、その本棚へ自動で入れた覚えも消す。
     * @param {string} bookshelfId
     * @param {string[]} bookIds
     * @returns {Promise<void>} その ID の本棚がなければ BookshelfNotFoundError で拒否する
     */
    addBooksToBookshelf(bookshelfId, bookIds) {
        return this.changeUserData(userData => {
            // すでに入っている本まで手で入れた本にすると、自動で入った本が、決まりを変えても外れなくなる
            const shelvedBookIds = userDataOperations.getBookshelf(userData, bookshelfId).books;
            const addedBookIds = bookIds.filter(bookId => !shelvedBookIds.includes(bookId));
            return autoAssignOperations.recordManualAddition(
                userDataOperations.addBooksToBookshelf(userData, bookshelfId, bookIds), bookshelfId, addedBookIds
            );
        });
    }

    /**
     * 利用者の操作で、本棚から本を外す。外したことを覚えて、自動の振り分けが、その本棚に戻さないようにする。
     * @param {string} bookshelfId
     * @param {string[]} bookIds - 外す本。その本棚に入っていない本は、外したことにしない
     * @returns {Promise<void>} その ID の本棚がなければ BookshelfNotFoundError で拒否する
     */
    removeBooksFromBookshelf(bookshelfId, bookIds) {
        return this.changeUserData(userData => {
            // 入っていなかった本まで覚えると、一度も外していない本が、その本棚に入らなくなる
            const shelvedBookIds = userDataOperations.getBookshelf(userData, bookshelfId).books;
            const removedBookIds = bookIds.filter(bookId => shelvedBookIds.includes(bookId));
            return autoAssignOperations.recordManualRemoval(
                userDataOperations.removeBooksFromBookshelf(userData, bookshelfId, bookIds), bookshelfId, removedBookIds
            );
        });
    }

    /**
     * 本棚への振り分けの決まりを、並びの最後に足す。本棚の中身は変えない。
     * @param {import('../domain/bookshelf-rules.js').BookshelfRule} rule - createBookshelfRule で作った決まり
     * @returns {Promise<void>} 行き先の本棚がなければ BookshelfNotFoundError、同じ ID の決まりがあれば
     *     DuplicateBookshelfRuleError で拒否する
     */
    addBookshelfRule(rule) {
        return this.changeUserData(userData => autoAssignOperations.addRule(userData, rule));
    }

    /**
     * 同じ ID の決まりを、並びの位置を変えずに入れ替える。本棚の中身は変えない。
     * @param {import('../domain/bookshelf-rules.js').BookshelfRule} rule - createBookshelfRule で作った決まり
     * @returns {Promise<void>} 行き先の本棚がなければ BookshelfNotFoundError、その ID の決まりがなければ
     *     BookshelfRuleNotFoundError で拒否する
     */
    replaceBookshelfRule(rule) {
        return this.changeUserData(userData => autoAssignOperations.replaceRule(userData, rule));
    }

    /**
     * 決まりを消す。その決まりで入れた本は、本棚に残す。
     * @param {string} ruleId
     * @returns {Promise<void>} その ID の決まりがなければ BookshelfRuleNotFoundError で拒否する
     */
    removeBookshelfRule(ruleId) {
        return this.changeUserData(userData => autoAssignOperations.removeRule(userData, ruleId));
    }

    /**
     * 決まりを、試す順の中で動かす。
     * @param {string} ruleId
     * @param {number} offset - -1 なら 1 つ先に試す側へ、1 なら 1 つ後に試す側へ
     * @returns {Promise<void>} その ID の決まりがなければ BookshelfRuleNotFoundError で拒否する
     */
    moveBookshelfRule(ruleId, offset) {
        return this.changeUserData(userData => autoAssignOperations.moveRule(userData, ruleId, offset));
    }

    /**
     * 本棚の、手で並べた順を書き換える。
     * @param {string} bookshelfId - 本棚の ID。全ての本の並び順なら 'all'
     * @param {string[]} order
     * @returns {Promise<void>}
     */
    setBookOrder(bookshelfId, order) {
        return this.changeUserData(userData => userDataOperations.setBookOrder(userData, bookshelfId, order));
    }

    /**
     * 手動のシリーズ設定を、まるごと入れ替える。
     * @param {Object<string, Object>} seriesOverrides - bookId をキーにした手動のシリーズ設定
     * @returns {Promise<void>} 設定が正しい形でなければ InvalidSeriesOverrideError で拒否する
     */
    setSeriesOverrides(seriesOverrides) {
        return this.changeUserData(userData => {
            new SeriesManager().assertValidSeriesOverrides(seriesOverrides);
            return { ...userData, seriesOverrides };
        });
    }

    /**
     * 表示の設定の一部を書き換える。
     * @param {Partial<import('../domain/settings.js').Settings>} changes
     * @returns {Promise<void>} 値が取りうる値でなければ InvalidSettingsError で拒否する
     */
    updateSettings(changes) {
        return this.changeUserData(userData => ({
            ...userData,
            settings: normalizeSettings({ ...userData.settings, ...changes })
        }));
    }

    /**
     * 蔵書に本を足し、足した本を、決まりに従って本棚に入れる。
     * @param {import('../domain/book.js').BookRecord[]} books
     * @param {number|null} importedAt - 取り込みで足すなら、取り込んだ日時（1970 年からのミリ秒）。取り込みでなければ null
     * @returns {Promise<number>} 本棚に入れた冊数。ID が重なる本があれば DuplicateBookError で拒否する
     */
    async addBooks(books, importedAt) {
        let assignedCount;
        await this.applyChange(snapshot => {
            const added = addBooksWithAutoAssign(snapshot, books, importedAt);
            ({ assignedCount } = added);
            return added.snapshot;
        });
        return assignedCount;
    }

    /**
     * 本の項目を書き換える。本の ID を変えたときは、メモ・本棚・並び順・シリーズ設定も新しい ID に付け替える。
     * @param {string} bookId - 書き換える本の、今の ID
     * @param {Object} updates - 書き換える項目と値。値が undefined の項目は本から消す。bookId を入れると本の ID を変える
     * @returns {Promise<void>} 本がなければ BookNotFoundError、変えた後の ID が空でない文字列でなければ InvalidBookRecordError、
     *     ほかの本と重なれば DuplicateBookError で拒否する
     */
    updateBook(bookId, updates) {
        return this.applyChange(snapshot => {
            const library = updateBook(snapshot.library, bookId, updates);
            const newBookId = Object.hasOwn(updates, 'bookId') ? updates.bookId : bookId;
            const userData = newBookId === bookId
                ? snapshot.userData
                : userDataOperations.renameBookReferences(snapshot.userData, bookId, newBookId);
            return { library, userData };
        });
    }

    /**
     * 本を消す。メモ・本棚・並び順・シリーズ設定からも消す。
     * @param {string} bookId
     * @returns {Promise<void>} 本がなければ BookNotFoundError で拒否する
     */
    deleteBook(bookId) {
        return this.applyChange(snapshot => ({
            library: removeBook(snapshot.library, bookId),
            userData: userDataOperations.removeBookReferences(snapshot.userData, bookId)
        }));
    }
}

/**
 * @typedef {Object} LibrarySources
 * @property {LibraryRepository} repository - 保存先
 * @property {import('./legacy-data.js').LegacyStorage} legacyStorage - データをブラウザに保存していたころのデータ
 * @property {(options: {useCache: boolean}) => Promise<import('../domain/library-file.js').ParsedLibraryFile|null>} fetchLibraryFileOrNull -
 *     蔵書ファイルを読む関数。ファイルがなければ null
 * @property {() => Promise<Object>} fetchConfig - 設定ファイルを読む関数
 */

/**
 * 保存先の蔵書とユーザーデータ、設定ファイルから最初の状態を作り、セッションを始める。
 *
 * 保存先に、まだ何も取り込んでいなければ、先に、ブラウザに残っているデータと蔵書ファイルを取り込む。
 * 取り込み済みなら、保存先には何も書かず、ブラウザに残っているデータも蔵書ファイルも読まない。
 * 設定は、既定値、保存済みの設定、設定ファイルの順に重ね、後のものを優先する。
 *
 * @param {LibrarySources} sources
 * @param {Date} openedAt - 新しく作るユーザーデータに書く、作った日時。取り込んだ日時にも使う
 * @returns {Promise<LibrarySession>}
 * @throws 保存先、ブラウザに残っているデータ、蔵書ファイル、設定ファイルが読めないとき、形や値が不正なとき、
 *     取り込めなかったときに、読んだ側・書いた側の例外をそのまま投げる。読めなかったとき、形や値が不正だったとき、
 *     保存先が取り込みを断ったときは、保存先は取り込み前のままである
 */
async function openLibrarySession({ repository, legacyStorage, fetchLibraryFileOrNull, fetchConfig }, openedAt) {
    const legacySources = { repository, legacyStorage, fetchLibraryFileOrNull, fetchConfig };
    const stored = await repository.loadOrNull()
        ?? await importLegacyData(legacySources, openedAt, { replaceExisting: false });
    const config = await fetchConfig();

    const userData = userDataOperations.readStoredUserData(stored.userData);
    const settings = normalizeSettings({ ...userData.settings, ...config });
    return new LibrarySession(repository, { library: stored.library, userData: { ...userData, settings } });
}

export { LibrarySession, SnapshotListenerError, openLibrarySession };
