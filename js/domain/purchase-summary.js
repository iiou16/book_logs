// 購入の記録から、本のアプリに固有の数を出すための部品。著者名を 1 人ずつに分け、積読を数える
import { UNSET_AUTHORS } from './book.js';
import { yearOfPurchase } from './purchase-history.js';
import { isReadEntry } from './reading-calendar.js';

/** 著者名の並びの区切り。Kindle の一覧は、共著を「著者A, 著者B」の形で持つ */
const AUTHOR_SEPARATOR = /[,、]/;
/** Kindle が、読み終えた本に付ける読書の状態 */
const READ_STATUS_FINISHED = 'READ';

/**
 * 買った年ごとの、読んだ本の数。
 * @typedef {Object} BacklogYear
 * @property {number} year - 買った年
 * @property {number} boughtCount - その年に買った冊数。1 以上
 * @property {number} readCount - そのうち、読んだ本の冊数
 */

/**
 * 積読（買ったまま読んでいない本）の数。
 * @typedef {Object} Backlog
 * @property {number} boughtCount - 期間の中に買った冊数
 * @property {number} unreadCount - そのうち、読んでいない本の冊数
 * @property {BacklogYear[]} years - 買った年ごとの数。古い順。買っていない年は、入らない
 */

/**
 * 著者名の並びを、1 人ずつに分ける。
 * @param {string|null|undefined} authors - 本の著者名。共著は、読点（, か 、）で並べた 1 本の文字列
 * @returns {string[]} 前後の空白を除いた著者名。重なりは除く。著者名がない本と、著者を決めていない本は、空
 */
function splitAuthors(authors) {
    if (typeof authors !== 'string') {
        return [];
    }
    const names = authors.split(AUTHOR_SEPARATOR).map(name => name.trim()).filter(name => name !== '' && name !== UNSET_AUTHORS);
    return [...new Set(names)];
}

/**
 * 読んだことが分かっている本の ID を集める。
 * @param {readonly import('./reading-history.js').ReadingEntry[]} entries - 直しを重ねた、取り消していない履歴
 * @returns {Set<string>} 「読んだ」履歴のある本の ID。「開いた」だけの履歴しかない本は、入らない
 */
function listReadBookIds(entries) {
    return new Set(entries.filter(isReadEntry).map(entry => entry.asin));
}

/**
 * 積読の数を数える。読んだ本は、「読んだ」履歴があるか、Kindle の読書の状態が読了の本とする。
 * @param {readonly import('./purchase-history.js').Purchase[]} purchases - 期間の中の、購入の記録
 * @param {ReadonlySet<string>} readBookIds - 「読んだ」履歴のある本の ID（listReadBookIds の結果）
 * @returns {Backlog}
 */
function countBacklog(purchases, readBookIds) {
    const years = new Map();
    for (const purchase of purchases) {
        const year = yearOfPurchase(purchase);
        const counted = years.get(year) ?? { year, boughtCount: 0, readCount: 0 };
        const isRead = readBookIds.has(purchase.book.bookId) || purchase.book.readStatus === READ_STATUS_FINISHED;
        years.set(year, { year, boughtCount: counted.boughtCount + 1, readCount: counted.readCount + (isRead ? 1 : 0) });
    }
    const sorted = [...years.values()].sort((left, right) => left.year - right.year);
    return {
        boughtCount: purchases.length,
        unreadCount: sorted.reduce((sum, { boughtCount, readCount }) => sum + boughtCount - readCount, 0),
        years: sorted
    };
}

export { splitAuthors, listReadBookIds, countBacklog };
