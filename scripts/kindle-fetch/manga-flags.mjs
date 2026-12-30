// Amazon が漫画としているかの値を、Kindle for Web の本の一覧から集めて、書き出す本に付ける。ブラウザは使わない
import { KindleRequestTimeoutError, KindleResponseFormatError, KindleSignInRequiredError } from './errors.mjs';
import { parseRecencyPage } from './reading-data.mjs';

/** 書き出す本が、Amazon が漫画としているかの値を持つ項目の名前 */
const MANGA_FIELD = 'mangaOrComic';
/** 値を集めている途中の失敗のうち、本の一覧の取得までは失敗にしないもの。理由をメッセージに持つ */
const TOLERATED_ERRORS = [KindleRequestTimeoutError, KindleResponseFormatError, KindleSignInRequiredError];

/**
 * Kindle for Web の本の一覧を読む手だて。
 * @typedef {Object} KindleLibraryReader
 * @property {function(): Promise<void>} openLibrary - 本の一覧の画面を開く。値のない本があるときに、1 度だけ呼ぶ
 * @property {function(string|null): Promise<string>} requestPage - 続きの印（先頭なら null）を渡すと、1 回分の応答の本文を返す
 * @property {function(): Promise<void>} waitBeforeNextPage - 2 回目以降の問い合わせの前に呼ぶ。問い合わせの間隔を空けるために使う
 */

/**
 * 本が、値をもう持っているかを返す。一覧になかったことを表す null も、持っているものとする。
 * @param {Object} entry
 * @returns {boolean} 項目がないときと、項目の値が真偽値でも null でもないときは false
 */
function hasMangaField(entry) {
    return Object.hasOwn(entry, MANGA_FIELD) && (typeof entry[MANGA_FIELD] === 'boolean' || entry[MANGA_FIELD] === null);
}

/**
 * 真偽値でも null でもない値を持つ本から、その項目を取り除く。
 * そのまま書き出すと、アプリが、本の一覧の全体を読めなくなる。取り除けば、値のない本として、探し直せる。
 * @param {import('./ownership-data.mjs').KindleFileEntry} entry
 * @returns {import('./ownership-data.mjs').KindleFileEntry} 取り除くものがなければ、渡された本そのもの
 */
function dropInvalidMangaField(entry) {
    if (!Object.hasOwn(entry, MANGA_FIELD) || hasMangaField(entry)) {
        return entry;
    }
    const { [MANGA_FIELD]: invalidValue, ...rest } = entry;
    return rest;
}

/**
 * 値のない本に、前の一覧の同じ本の値を写す。
 * 購入済みの本のすべてを問い合わせ直したときは、書き出す本が、前の一覧の値を持っていないためである。
 * 真偽値でも null でもない値は、写さず、書き出す本からも取り除く。
 * @param {readonly import('./ownership-data.mjs').KindleFileEntry[]} entries
 * @param {readonly Object[]} previousEntries - 前の一覧の本
 * @returns {import('./ownership-data.mjs').KindleFileEntry[]}
 */
function carryOverMangaFields(entries, previousEntries) {
    const previousValues = new Map(previousEntries.filter(hasMangaField).map(entry => [entry.asin, entry[MANGA_FIELD]]));
    return entries.map(dropInvalidMangaField).map(entry => (
        !hasMangaField(entry) && previousValues.has(entry.asin) ? { ...entry, [MANGA_FIELD]: previousValues.get(entry.asin) } : entry
    ));
}

/**
 * 「最近の順」を先頭からたどって、値のない本の値を集める。
 * @param {ReadonlySet<string>} missingAsins - 値のない本
 * @param {KindleLibraryReader} reader
 * @param {Map<string, boolean>} foundValues - 受け取った値を、ここに足す。途中で失敗しても、それまでの値が残る
 * @returns {Promise<boolean>} 一覧の終わりまでたどったら true。値のない本がすべて見つかって、途中でやめたら false
 * @throws {KindleSignInRequiredError|KindleRequestTimeoutError|KindleResponseFormatError} 画面を開けないとき、応答を読めないとき、
 *     続きの印が前と同じで、たどり終えられないとき、1 冊も受け取らないまま、一覧が終わったとき
 */
async function walkRecencyPages(missingAsins, reader, foundValues) {
    await reader.openLibrary();
    const usedTokens = new Set();
    let paginationToken = null;
    for (;;) {
        const page = parseRecencyPage(await reader.requestPage(paginationToken));
        page.items.forEach(item => foundValues.set(item.asin, item.mangaOrComic));
        if (page.nextPaginationToken === null) {
            // 値のない本があるのに、一覧が空のまま終わるのは、Amazon の側の不調か、作りの変更である。
            // 終わりまでたどったことにすると、値のない本のすべてを、一覧になかった本として、探し終えたことにしてしまう
            if (foundValues.size === 0) {
                throw new KindleResponseFormatError('「最近の順」に、本が 1 冊もありませんでした。Kindle for Web の側の不調か、作りが変わった可能性があります');
            }
            return true;
        }
        if ([...missingAsins].every(asin => foundValues.has(asin))) {
            return false;
        }
        if (usedTokens.has(page.nextPaginationToken)) {
            throw new KindleResponseFormatError('「最近の順」の続きの印が、前と同じでした。Kindle for Web の作りが変わった可能性があります');
        }
        usedTokens.add(page.nextPaginationToken);
        paginationToken = page.nextPaginationToken;
        await reader.waitBeforeNextPage();
    }
}

/**
 * 書き出す本に、Amazon が漫画としているかの値（mangaOrComic）を付ける。
 *
 * 値のない本があるときだけ、Kindle for Web の「最近の順」を先頭からたどり、値のない本がすべて見つかったところでやめる。
 * 新しく買った本は上に来るので、ふだんは 1 回の問い合わせで終わり、値のない本がなければ、問い合わせない。
 * 終わりまでたどっても一覧になかった本には null を付けて、次の取得で探し直さないようにする。
 * たどる途中で受け取った値は、前に null を付けた本にも付ける。
 *
 * サインインが要る、画面を開けない、応答がない、応答を読めない、という失敗では、例外にせず、それまでに受け取った値を付けた本と、知らせを返す。
 * 値は、本を本棚に振り分けるための手がかりで、これを受け取れないことで、本の一覧の取得までを失敗にしないためである。
 * 値のない本は、次の取得で探し直す。
 *
 * @param {readonly import('./ownership-data.mjs').KindleFileEntry[]} entries - 書き出す本
 * @param {readonly Object[]} previousEntries - 前の一覧の本。なければ空の配列
 * @param {KindleLibraryReader} reader
 * @returns {Promise<{entries: import('./ownership-data.mjs').KindleFileEntry[], notices: string[]}>} entries は、
 *     値を付けた本（並びは渡されたまま）。notices は、途中で失敗したときの知らせ。なければ空
 * @throws {Error} 上の 4 つのほかの失敗（一覧をたどる途中で、ブラウザの画面を使えなくなった、など）のとき。reader の例外をそのまま投げる
 */
async function addMangaFields(entries, previousEntries, reader) {
    const carried = carryOverMangaFields(entries, previousEntries);
    const missingAsins = new Set(carried.filter(entry => !hasMangaField(entry)).map(entry => entry.asin));
    if (missingAsins.size === 0) {
        return { entries: carried, notices: [] };
    }
    const foundValues = new Map();
    let reachedEnd = false;
    const notices = [];
    try {
        reachedEnd = await walkRecencyPages(missingAsins, reader, foundValues);
    } catch (error) {
        if (!TOLERATED_ERRORS.some(errorClass => error instanceof errorClass)) {
            throw error;
        }
        // 握りつぶさずに、取得の記録の知らせとして画面に届ける
        const unresolvedCount = [...missingAsins].filter(asin => !foundValues.has(asin)).length;
        notices.push(
            `Amazon が漫画としているかの値を、${unresolvedCount} 冊について受け取れませんでした（${error.message}）。`
            + '本の一覧は取得できています。値は、次の取得で受け取り直します'
        );
    }
    const withValues = carried.map(entry => {
        if (foundValues.has(entry.asin)) {
            return { ...entry, [MANGA_FIELD]: foundValues.get(entry.asin) };
        }
        return reachedEnd && !hasMangaField(entry) ? { ...entry, [MANGA_FIELD]: null } : entry;
    });
    return { entries: withValues, notices };
}

export { addMangaFields };
