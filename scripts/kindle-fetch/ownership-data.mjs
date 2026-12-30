// Amazon の「コンテンツと端末の管理」が返す、購入済みの本の一覧の問い合わせと読み取り
import { KindleResponseFormatError } from './errors.mjs';

/** 1 回の問い合わせで受け取る冊数 */
const BATCH_SIZE = 100;

/**
 * 書き出すファイル（kindle.json）の本 1 冊。Kindle Bookshelf Exporter が書き出す JSON の項目に、mangaOrComic を足した形にして、
 * アプリの「Kindleインポート」でも読めるようにする。
 * @typedef {Object} KindleFileEntry
 * @property {string} title
 * @property {string} authors
 * @property {number} acquiredTime - 購入日（1970 年からのミリ秒）
 * @property {*} readStatus - Amazon が返した読書の状態。そのまま写す
 * @property {string} asin
 * @property {*} productImage - Amazon が返した表紙画像の URL。そのまま写す
 * @property {boolean|null} [mangaOrComic] - Amazon が、漫画としている本か。Kindle for Web の本の一覧から受け取って、後から付ける
 *     （manga-flags.mjs）。その一覧になかった本は null。まだ探していない本と、途中で失敗して探し終えられなかった本は、項目を持たない
 */

/**
 * 購入済みの本の一覧を、指定した位置から 1 回分だけ問い合わせる内容を作る。
 * @param {number} startIndex - 何冊目から受け取るか。0 が、いちばん新しく買った本
 * @returns {Object} 問い合わせの activityInput に、JSON にして渡すオブジェクト
 */
function buildOwnershipRequest(startIndex) {
    return {
        contentType: 'Ebook',
        contentCategoryReference: 'booksAll',
        itemStatusList: ['Active'],
        originTypes: ['Purchase', 'Pottermore'],
        showSharedContent: true,
        fetchCriteria: {
            sortOrder: 'DESCENDING',
            sortIndex: 'DATE',
            startIndex,
            batchSize: BATCH_SIZE,
            totalContentCount: -1
        },
        surfaceType: 'Desktop'
    };
}

/**
 * Amazon が返した本 1 冊を、書き出すファイルの本に変える。
 * @param {*} item - 応答の items の要素
 * @returns {KindleFileEntry}
 * @throws {KindleResponseFormatError} オブジェクトでないとき、asin・title・authors が文字列でないとき、acquiredTime が数でないとき
 */
function toKindleFileEntry(item) {
    if (item === null || typeof item !== 'object') {
        throw new KindleResponseFormatError('本のデータがオブジェクトではありません');
    }
    const { title, authors, acquiredTime, readStatus, asin, productImage } = item;
    if (typeof asin !== 'string' || asin === '') {
        throw new KindleResponseFormatError('本のデータに asin がありません');
    }
    const hasExpectedTypes = typeof title === 'string' && typeof authors === 'string' && typeof acquiredTime === 'number';
    if (!hasExpectedTypes) {
        throw new KindleResponseFormatError(`本のデータの title・authors・acquiredTime のどれかが、決まった型ではありません: asin=${asin}`);
    }
    return { title, authors, acquiredTime, readStatus, asin, productImage };
}

/**
 * 1 回分の問い合わせの応答を読む。
 * @param {string} responseText - 応答の本文
 * @returns {{numberOfItems: number, entries: KindleFileEntry[]}} numberOfItems は購入済みの本の総数（0 以上）、entries はこの応答に入っていた本
 * @throws {KindleResponseFormatError} JSON として読めないとき、Amazon が失敗を返したとき、一覧の形でないとき
 */
function parseOwnershipBatch(responseText) {
    let response;
    try {
        response = JSON.parse(responseText);
    } catch (error) {
        if (!(error instanceof SyntaxError)) {
            throw error;
        }
        throw new KindleResponseFormatError(
            '一覧の応答を JSON として読めません。サインインの期限が切れた可能性があります', { cause: error }
        );
    }
    if (response === null || typeof response !== 'object') {
        throw new KindleResponseFormatError('一覧の応答がオブジェクトではありません');
    }
    if (response.success === false) {
        // Amazon が返した理由は、形を確かめられない応答の中身なので、記録や画面に届くメッセージには入れない
        throw new KindleResponseFormatError('Amazon が、一覧の取得に失敗したと返しました。サインインし直すと直ることがあります');
    }
    const data = response.GetContentOwnershipData;
    const hasList = data !== null && typeof data === 'object' && Array.isArray(data.items)
        && Number.isInteger(data.numberOfItems) && data.numberOfItems >= 0;
    if (!hasList) {
        throw new KindleResponseFormatError('一覧の応答に、本の総数（0 以上の numberOfItems）と本の配列（items）がありません');
    }
    return { numberOfItems: data.numberOfItems, entries: data.items.map(toKindleFileEntry) };
}

/**
 * 購入済みの本の、すべての一覧を作る。
 *
 * 前に取得した一覧を渡すと、そこにない本だけを新しい順に集め、前の一覧と合わせて総数に届いたところで問い合わせをやめる。
 * Amazon への問い合わせを減らすためである。ふだんは 1 回の問い合わせで終わる。
 * 前の一覧にない本が、前の一覧の本より後ろに出てきたとき（前の一覧の途中が欠けている）と、
 * 最後まで総数が合わないとき（Amazon の側で本が消えた、など）は、前の一覧を使わずに、すべてを問い合わせた結果を返す。
 *
 * @param {function(number): Promise<string>} requestBatch - 何冊目から受け取るかを渡すと、1 回分の応答の本文を返す関数
 * @param {function(): Promise<void>} waitBeforeNextBatch - 2 回目以降の問い合わせの前に呼ぶ。問い合わせの間隔を空けるために使う
 * @param {readonly KindleFileEntry[]} previousEntries - 前に取得した一覧。新しく買った順。なければ空の配列
 * @returns {Promise<KindleFileEntry[]>} 新しく買った順の本。前の一覧を使ったときは、前の一覧の本の項目（読書の状態など）は前のまま
 * @throws {KindleResponseFormatError} 応答を読めないとき、総数に届く前に本が返らなくなったとき
 */
async function collectOwnedBooks(requestBatch, waitBeforeNextBatch, previousEntries) {
    const previousAsins = new Set(previousEntries.map(entry => entry.asin));
    const entries = [];
    const newEntries = [];
    // 前の一覧と合わせてよいのは、前の一覧にない本が、新しい側にだけ並んでいる間である
    let newEntriesAreNewest = true;
    let startIndex = 0;
    let numberOfItems;
    do {
        if (startIndex > 0) {
            await waitBeforeNextBatch();
        }
        const batch = parseOwnershipBatch(await requestBatch(startIndex));
        // 途中までの一覧を書き出すと、足りない本に気づけないので、総数に届かないまま終わらせない
        if (batch.entries.length === 0 && entries.length < batch.numberOfItems) {
            throw new KindleResponseFormatError(
                `一覧が途中で途切れました（${batch.numberOfItems} 冊のうち ${entries.length} 冊まで）`
            );
        }
        batch.entries.forEach(entry => {
            entries.push(entry);
            if (!previousAsins.has(entry.asin)) {
                newEntriesAreNewest &&= entries.length === newEntries.length + 1;
                newEntries.push(entry);
            }
        });
        numberOfItems = batch.numberOfItems;
        if (newEntriesAreNewest && newEntries.length + previousEntries.length === numberOfItems) {
            return [...newEntries, ...previousEntries];
        }
        startIndex += BATCH_SIZE;
    } while (entries.length < numberOfItems);
    return entries;
}

export { BATCH_SIZE, buildOwnershipRequest, parseOwnershipBatch, collectOwnedBooks };
