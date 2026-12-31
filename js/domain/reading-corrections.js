// 読書の履歴の、手での直し（日付を決める、読了を付ける・外す、履歴を取り消す）の形と、履歴への重ね方。
// 直しは、控えのファイルを書き換えずに、ユーザーデータに持ち、組み立てた履歴の後から重ねる
import { InvalidReadingCorrectionError, ReadingDayOutOfPeriodError } from './errors.js';
import { isPlainObject } from './plain-object.js';
import { listCorrectableDays } from './reading-history.js';
import { SESSION_ENTRY_MARK } from './session-history.js';

/** 履歴の ID の形。控えからの履歴（取得の ID が 2 つ）か、セッションからの履歴（印と日付）*/
const ENTRY_ID_PATTERN = new RegExp(`^[^:]+:(?:[0-9a-f]{8}:[0-9a-f]{8}|${SESSION_ENTRY_MARK}:\\d{4}-\\d{2}-\\d{2})$`);
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 履歴 1 件への直し。
 * @typedef {Object} ReadingCorrection
 * @property {string|null} day - 手で決めた日付（YYYY-MM-DD）。決めていなければ null
 * @property {boolean|null} finished - 読了を、手で付けた（true）、手で外した（false）。触っていなければ null
 * @property {boolean} dismissed - 履歴を取り消したか
 * @property {string} updatedAt - 最後に直した日時（ISO 8601）
 */

/**
 * 直しを重ねた結果。
 * @typedef {Object} CorrectedReadingHistory
 * @property {import('./reading-history.js').ReadingEntry[]} entries - 直しを重ねた履歴。取り消した履歴は入らない
 * @property {import('./reading-history.js').ReadingEntry[]} dismissedEntries - 取り消した履歴（取り消しを戻せるように返す）
 * @property {{entryId: string, correction: ReadingCorrection}[]} unmatchedCorrections - 当てはまらなくなった直し
 *     （指す履歴がない。決めた日付が、その履歴の日付として選べる日付でない）。entryId の順
 */

/**
 * 保存されていた直しを、形を確かめて読む。
 * @param {*} stored - 履歴の ID をキーにした、直しのオブジェクト
 * @returns {Object<string, ReadingCorrection>}
 * @throws {InvalidReadingCorrectionError} 形が違うとき
 */
function readStoredReadingCorrections(stored) {
    if (!isPlainObject(stored)) {
        throw new InvalidReadingCorrectionError('読書の履歴の直し（readingCorrections）が、履歴の ID をキーにしたオブジェクトではありません');
    }
    Object.entries(stored).forEach(([entryId, correction]) => assertValidReadingCorrection(entryId, correction));
    return stored;
}

/**
 * 直しが、決められた形かを確かめる。
 * @param {string} entryId - 直す履歴の ID
 * @param {*} correction
 * @returns {void}
 * @throws {InvalidReadingCorrectionError} 履歴の ID か、直しの項目が、決められた形でないとき
 */
function assertValidReadingCorrection(entryId, correction) {
    const problem = findCorrectionProblemOrNull(entryId, correction);
    if (problem !== null) {
        throw new InvalidReadingCorrectionError(`読書の履歴の直し（${entryId}）が正しい形ではありません: ${problem}`);
    }
}

/**
 * @param {string} entryId
 * @param {*} correction
 * @returns {string|null} 形の誤りの説明。誤りがなければ null
 */
function findCorrectionProblemOrNull(entryId, correction) {
    if (!ENTRY_ID_PATTERN.test(entryId)) {
        return '履歴の ID が「<本の ID>:<取得の ID>:<取得の ID>」の形でも、「<本の ID>:day:<日付>」の形でもありません';
    }
    if (!isPlainObject(correction)) {
        return '直しがオブジェクトではありません';
    }
    if (correction.day !== null && !(typeof correction.day === 'string' && DAY_PATTERN.test(correction.day))) {
        return `day が、日付（YYYY-MM-DD）でも null でもありません: ${JSON.stringify(correction.day)}`;
    }
    if (correction.finished !== null && typeof correction.finished !== 'boolean') {
        return `finished が、真偽の値でも null でもありません: ${JSON.stringify(correction.finished)}`;
    }
    if (typeof correction.dismissed !== 'boolean') {
        return `dismissed が、真偽の値ではありません: ${JSON.stringify(correction.dismissed)}`;
    }
    if (typeof correction.updatedAt !== 'string' || Number.isNaN(Date.parse(correction.updatedAt))) {
        return `updatedAt が、日時ではありません: ${JSON.stringify(correction.updatedAt)}`;
    }
    return null;
}

/**
 * 履歴への直しを、今の直しに、変えたい項目だけを重ねて作る。
 * @param {import('./reading-history.js').ReadingEntry} entry - 直す履歴
 * @param {ReadingCorrection|null} current - 今の直し。なければ null
 * @param {{day?: string|null, finished?: boolean|null, dismissed?: boolean}} changes - 変える項目だけを持つ。
 *     day に null を渡すと、決まりで決めた日付に戻す。finished に null を渡すと、決まりと推定で決めた読了に戻す
 * @param {{updatedAt: Date, toLocalDay: function(Date): string}} context - 直した日時と、履歴を組み立てたときと同じ、日付への変換
 * @returns {ReadingCorrection} 今の直しの日付が、もう期間にかからなくなっているときは、今の直しを、ないものとして作る
 * @throws {ReadingDayOutOfPeriodError} changes の day が、その履歴の日付として選べる日付（控えからの履歴は、期間にかかる日付。セッションからの履歴は、その日だけ）でないとき
 */
function reviseReadingCorrection(entry, current, changes, { updatedAt, toLocalDay }) {
    // 日付が期間にかからなくなった直しは、どの項目も、履歴に重なっていない。画面に出ていない読了や取り消しを、次の直しで、黙って効かせない。
    // 利用者が今回選んでいない、前の日付を理由に断ると、直し直せなくなるので、断りもしない
    const isCurrentApplied = current !== null && (current.day === null || isDayInPeriod(entry, current.day, toLocalDay));
    const revised = {
        day: null, finished: null, dismissed: false, ...(isCurrentApplied ? current : {}), ...changes,
        updatedAt: updatedAt.toISOString()
    };
    if (revised.day !== null && !isDayInPeriod(entry, revised.day, toLocalDay)) {
        const periodDays = listCorrectableDays(entry, toLocalDay);
        throw new ReadingDayOutOfPeriodError(
            `${revised.day} は、この履歴の期間（${periodDays[0]}〜${periodDays.at(-1)}）に入っていないので、読んだ日付にできません`
        );
    }
    return revised;
}

/**
 * @param {import('./reading-history.js').ReadingEntry} entry
 * @param {string} day
 * @param {function(Date): string} toLocalDay
 * @returns {boolean} day が、この履歴の日付として選べる日付か（控えからの履歴は、期間にかかる日付。セッションからの履歴は、その日だけ）
 */
function isDayInPeriod(entry, day, toLocalDay) {
    return listCorrectableDays(entry, toLocalDay).includes(day);
}

/**
 * 組み立てた履歴に、手での直しを重ねる。
 *
 * 当てはまらなくなった直しは、黙って捨てずに、別に返す。遅れて届いた控えで期間が変わったときなどに、直しが消えたことに気づけるようにするためである。
 *
 * @param {readonly import('./reading-history.js').ReadingEntry[]} entries - 決まりで組み立てた履歴
 * @param {Object<string, ReadingCorrection>} corrections - 履歴の ID をキーにした直し
 * @param {function(Date): string} toLocalDay - 履歴を組み立てたときと同じ、日付への変換
 * @returns {CorrectedReadingHistory}
 */
function applyReadingCorrections(entries, corrections, toLocalDay) {
    const result = { entries: [], dismissedEntries: [], unmatchedCorrections: [] };
    const matchedIds = new Set();
    for (const entry of entries) {
        const correction = Object.hasOwn(corrections, entry.entryId) ? corrections[entry.entryId] : null;
        if (correction === null || (correction.day !== null && !isDayInPeriod(entry, correction.day, toLocalDay))) {
            result.entries.push(entry);
            continue;
        }
        matchedIds.add(entry.entryId);
        const corrected = {
            ...entry,
            ...(correction.day === null ? {} : { day: correction.day, daySource: 'manual' }),
            ...(correction.finished === null ? {} : { finished: correction.finished ? 'manual' : null })
        };
        (correction.dismissed ? result.dismissedEntries : result.entries).push(corrected);
    }
    result.unmatchedCorrections = Object.keys(corrections).filter(entryId => !matchedIds.has(entryId)).sort()
        .map(entryId => ({ entryId, correction: corrections[entryId] }));
    return result;
}

export { readStoredReadingCorrections, assertValidReadingCorrection, reviseReadingCorrection, applyReadingCorrections };
