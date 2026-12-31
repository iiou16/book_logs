// @ts-check
// 読書のカレンダーとサマリーの E2E テストが使う、読んだ位置の控えの準備。
// 控えは、テストが、サーバーの読むフォルダ（テストごとの一時フォルダ）に書く。「今日」は、2026-12-31（日本時間）に固定して使う
const fs = require('node:fs');
const path = require('node:path');

const NOW = new Date('2026-12-31T03:00:00.000Z');
/** 同じシリーズ（冒険譚）の 1 巻と 2 巻。テスト用の本棚「漫画」に入れる */
const VOLUME_1 = 'B000000001';
const VOLUME_2 = 'B000000002';
const SINGLE = 'B000000006';
/** 日付が決まらない履歴になる本（星の物語） */
const UNDECIDED = 'B000000007';
/** 開いただけの履歴になる本（月の物語） */
const OPENED = 'B000000008';
/** 終わりの位置がある本（星座の本 1） */
const NOVEL = 'B000000011';
const MANGA_BOOKSHELF = {
    id: 'bookshelf_1', name: '漫画', emoji: '📚', description: '', isPublic: false, books: [VOLUME_1, VOLUME_2],
    createdAt: '2026-12-01T00:00:00.000Z'
};

/**
 * 控えを、サーバーの読むフォルダに書く。
 * @param {string} directory
 * @param {{captureId: string, fetchedAt: string, books: Object<string, number|{position: number, endPosition: number}>}} capture -
 *     books は、「最近の順」に並べた、asin から位置。終わりの位置を持つ本（漫画でない本）は、位置と終わりの位置を渡す
 */
function writeSnapshot(directory, { captureId, fetchedAt, books }) {
    fs.mkdirSync(directory, { recursive: true });
    const stamp = fetchedAt.replace(/[-:]|\.\d+/g, '');
    fs.writeFileSync(path.join(directory, `${stamp}-${captureId}.snapshot.json`), JSON.stringify({
        formatVersion: 1, captureId, fetchedAt, positionsReadAt: fetchedAt, listOrder: Object.keys(books),
        books: Object.entries(books).map(([asin, value]) => (typeof value === 'number'
            ? { asin, isManga: true, position: value, endPosition: null }
            : { asin, isManga: false, ...value }))
    }));
}

/**
 * 取得の後の記録（読書インサイトの読んだ日）を、サーバーの読むフォルダに書く。
 * @param {string} directory
 * @param {{captureId: string, fetchedAt: string, days: string[]}} followup
 */
function writeFollowup(directory, { captureId, fetchedAt, days }) {
    const stamp = fetchedAt.replace(/[-:]|\.\d+/g, '');
    fs.writeFileSync(path.join(directory, `${stamp}-${captureId}.followup.json`), JSON.stringify({
        formatVersion: 1, captureId, fetchedAt, orderAfterFetch: null, daysRead: { fetchedAt, since: null, days }
    }));
}

/**
 * 5 回分の控えを書く。どれも、日本時間の 0 時 30 分に取得したもので、前の日の分として数えられる。
 *
 * | 日付 | 履歴 |
 * | --- | --- |
 * | 12/20 | 読んだ日（どの本かは分からない） |
 * | 12/26（土） | 冒険譚 1 を読んだ |
 * | 12/27（日） | 冒険譚 1（先の巻へ進んだので、読了の推定）、冒険譚 2、単発の本を読んだ |
 * | 12/28〜12/29 | 星の物語を読んだ（取得が 1 回抜けたので、日付が決まらない） |
 * | 12/30 | 冒険譚 2、星座の本 1（終わりに達した）を読んだ。月の物語を開いた |
 * @param {string} directory
 */
function writeReadingLog(directory) {
    const novel = position => ({ position, endPosition: 1000 });
    writeSnapshot(directory, { captureId: '11111111', fetchedAt: '2026-12-25T15:30:00.000Z',
        books: { [VOLUME_1]: 10, [VOLUME_2]: 10, [SINGLE]: 10, [UNDECIDED]: 10, [NOVEL]: novel(100) } });
    writeSnapshot(directory, { captureId: '22222222', fetchedAt: '2026-12-26T15:30:00.000Z',
        books: { [VOLUME_1]: 50, [VOLUME_2]: 10, [SINGLE]: 10, [UNDECIDED]: 10, [NOVEL]: novel(100) } });
    writeSnapshot(directory, { captureId: '33333333', fetchedAt: '2026-12-27T15:30:00.000Z',
        books: { [VOLUME_1]: 90, [VOLUME_2]: 40, [SINGLE]: 30, [UNDECIDED]: 10, [NOVEL]: novel(100) } });
    writeSnapshot(directory, { captureId: '44444444', fetchedAt: '2026-12-29T15:30:00.000Z',
        books: { [UNDECIDED]: 60, [VOLUME_1]: 90, [VOLUME_2]: 40, [SINGLE]: 30, [NOVEL]: novel(100) } });
    writeSnapshot(directory, { captureId: '55555555', fetchedAt: '2026-12-30T15:30:00.000Z',
        books: { [OPENED]: 30, [VOLUME_2]: 80, [NOVEL]: novel(990), [UNDECIDED]: 60, [VOLUME_1]: 90, [SINGLE]: 30 } });
    writeFollowup(directory, { captureId: '55555555', fetchedAt: '2026-12-30T15:30:00.000Z',
        days: ['2026-12-20', '2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30'] });
}

/**
 * 読書のセッションの記録（Amazon のエクスポートから取り込んだもの）を、サーバーの読むフォルダに書く。
 * @param {string} directory
 * @param {{captureId: string, fetchedAt: string, titles?: Object<string, string>,
 *     sessions: {asin: string, day: string, minutes: number|null, deviceId: string}[]}} sessionImport -
 *     sessions の day は、日本時間の日付。21 時 30 分に終わるセッションにする。minutes が null なら、読んだ時間と、始まりの日時の記録がない
 */
function writeSessionImport(directory, { captureId, fetchedAt, titles = {}, sessions }) {
    fs.mkdirSync(directory, { recursive: true });
    const stamp = fetchedAt.replace(/[-:]|\.\d+/g, '');
    fs.writeFileSync(path.join(directory, `${stamp}-${captureId}.sessions.json`), JSON.stringify({
        formatVersion: 1, captureId, fetchedAt, titles,
        sessions: sessions.map(({ asin, day, minutes, deviceId }) => ({
            asin, deviceId, deviceFamily: 'Kindle for PC',
            startedAt: minutes === null ? null : new Date(`${day}T21:00:00+09:00`).toISOString(),
            endedAt: new Date(`${day}T21:30:00+09:00`).toISOString(),
            readingMillis: minutes === null ? null : minutes * 60 * 1000
        }))
    }));
}

module.exports = {
    MANGA_BOOKSHELF, NOVEL, NOW, OPENED, SINGLE, UNDECIDED, VOLUME_1, VOLUME_2, writeFollowup, writeReadingLog, writeSessionImport,
    writeSnapshot
};
