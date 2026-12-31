// Amazon の「データをリクエスト」のファイル（Kindle の分）から、読書のセッションと、本の題名を読む
import crypto from 'node:crypto';
import { parseCsv } from './csv.mjs';
import { KindleExportFormatError } from './errors.mjs';

/** 読書のセッションのファイルの、エクスポートの中での場所 */
const SESSIONS_FILE = 'Kindle.Devices.ReadingSession/Kindle.Devices.ReadingSession.csv';
/** 本の権利の記録のフォルダの、エクスポートの中での場所。中の JSON のファイルに、本の題名がある */
const OWNERSHIP_DIR = 'Digital.Content.Ownership';
/** 読書のセッションのファイルから読む列 */
const COLUMNS = Object.freeze({
    asin: 'ASIN', startedAt: 'start_timestamp', endedAt: 'end_timestamp', readingMillis: 'total_reading_millis',
    deviceFamily: 'device_family', deviceSerial: 'device_serial_number'
});
/** Amazon が、値のない欄に書く文字列 */
const NOT_AVAILABLE = 'Not Available';
/** エクスポートの日時の形（協定世界時）。小数の秒は、あってもなくてもよい */
const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
/** 日時の値の、日付の部分（YYYY-MM-DD）の長さ */
const DATE_LENGTH = 10;
const MILLIS_PATTERN = /^\d+$/;
/** 端末を見分ける名前の長さ（16 進数の桁）。端末の番号の代わりに、これだけを記録に残す */
const DEVICE_ID_LENGTH = 12;
/** 題名の終わりに Amazon が付ける、言語の版の表記（「 (Japanese Edition)」など）。蔵書の題名には付いていないので、外す */
const EDITION_SUFFIX_PATTERN = /\s*\([A-Za-z]+ Edition\)$/;

/**
 * @param {string} value - 欄の値
 * @returns {string|null} 前後の空白を除いた値。空か、値がないことを表す文字列なら null
 */
function presentOrNull(value) {
    const trimmed = value.trim();
    return trimmed === '' || trimmed === NOT_AVAILABLE ? null : trimmed;
}

/**
 * 端末の番号を、端末を見分けるための名前に置き換える。
 * 同じ番号は、いつも同じ名前になる（取り込み直しても、端末ごとの決まりが変わらない）。名前から、番号には戻せない。
 * @param {string} serial - 端末の番号
 * @returns {string} 16 進数の名前
 */
function toDeviceId(serial) {
    return crypto.createHash('sha256').update(serial).digest('hex').slice(0, DEVICE_ID_LENGTH);
}

/**
 * @param {string|null} value - 日時の欄の値
 * @param {string} where - 例外の文に出す、ファイルと行と列
 * @returns {string|null} ISO 8601 の日時。値がなければ null
 * @throws {KindleExportFormatError} 日時として読めないとき
 */
function readTimestampOrNull(value, where) {
    if (value === null) {
        return null;
    }
    const timestamp = TIMESTAMP_PATTERN.test(value) ? Date.parse(value) : NaN;
    // 2 月 30 日のような、ない日付は、次の月の日付として読めてしまうので、読んだ結果の日付が、元の値と同じかを確かめる
    if (Number.isNaN(timestamp) || !new Date(timestamp).toISOString().startsWith(value.slice(0, DATE_LENGTH))) {
        throw new KindleExportFormatError(`${where} が、日時として読めません: ${JSON.stringify(value)}`);
    }
    return new Date(timestamp).toISOString();
}

/**
 * 読書のセッションのファイルを読む。
 *
 * 読めない行が 1 つでもあれば、読めた行だけを返さずに、例外にする。本の ID のない行（本でない文書など）は、数えて、飛ばす。
 *
 * @param {string} csvText - Kindle.Devices.ReadingSession.csv の中身
 * @returns {{sessions: import('../../js/domain/reading-sessions.js').ReadingSession[], skippedRowCount: number}}
 *     sessions は、ファイルにあった順。skippedRowCount は、本の ID がなくて飛ばした行の数
 * @throws {KindleExportFormatError} 中身が空のとき、引用符が閉じていないとき、列がないとき、欄の数が見出しと合わない行があるとき、終わりの日時がない行があるとき、
 *     日時か読んだ時間を読めない行があるとき
 */
function readExportSessions(csvText) {
    const [header, ...rows] = parseCsv(csvText, SESSIONS_FILE);
    if (header === undefined) {
        throw new KindleExportFormatError(`${SESSIONS_FILE}: 中身が空です`);
    }
    const indexes = Object.fromEntries(Object.entries(COLUMNS).map(([key, column]) => [key, header.indexOf(column)]));
    const missingColumns = Object.entries(COLUMNS).filter(([key]) => indexes[key] === -1).map(([, column]) => column);
    if (missingColumns.length > 0) {
        throw new KindleExportFormatError(`${SESSIONS_FILE}: 列がありません: ${missingColumns.join('、')}`);
    }
    const sessions = [];
    let skippedRowCount = 0;
    rows.forEach((row, rowIndex) => {
        // 見出しの行が 1 行目なので、データの行は 2 行目から
        const rowLabel = `${SESSIONS_FILE} の ${rowIndex + 2} 行目`;
        // 欄の足りない行（途中で切れた行）を、値のない欄として読むと、読んだ時間のないセッションと見分けられない
        if (row.length !== header.length) {
            throw new KindleExportFormatError(`${rowLabel}の欄の数（${row.length}）が、見出し（${header.length}）と合いません`);
        }
        const where = column => `${rowLabel}の ${column}`;
        const read = key => presentOrNull(row[indexes[key]]);
        const asin = read('asin');
        if (asin === null) {
            skippedRowCount += 1;
            return;
        }
        const endedAt = readTimestampOrNull(read('endedAt'), where(COLUMNS.endedAt));
        if (endedAt === null) {
            throw new KindleExportFormatError(`${where(COLUMNS.endedAt)} が、空です`);
        }
        const readingMillis = read('readingMillis');
        if (readingMillis !== null && !MILLIS_PATTERN.test(readingMillis)) {
            throw new KindleExportFormatError(`${where(COLUMNS.readingMillis)} が、0 以上の整数ではありません: ${JSON.stringify(readingMillis)}`);
        }
        // 端末の番号は、引用符ごと欄に入っていることがある
        const deviceSerial = presentOrNull((read('deviceSerial') ?? '').replaceAll('"', ''));
        sessions.push({
            asin,
            startedAt: readTimestampOrNull(read('startedAt'), where(COLUMNS.startedAt)),
            endedAt,
            readingMillis: readingMillis === null ? null : Number(readingMillis),
            deviceId: deviceSerial === null ? null : toDeviceId(deviceSerial),
            deviceFamily: read('deviceFamily')
        });
    });
    return { sessions, skippedRowCount };
}

/**
 * 本の権利の記録のファイルから、本の題名を読む。
 * @param {string} jsonText - Digital.Content.Ownership の中の、JSON のファイル 1 つの中身
 * @param {string} fileLabel - 例外の文に出す、ファイルの名前
 * @returns {Map<string, string>} asin から題名。asin か題名のない項目は、入らない
 * @throws {KindleExportFormatError} JSON として読めないとき、中身が配列でないとき
 */
function readOwnershipTitles(jsonText, fileLabel) {
    let items;
    try {
        items = JSON.parse(jsonText);
    } catch (error) {
        if (!(error instanceof SyntaxError)) {
            throw error;
        }
        throw new KindleExportFormatError(`${fileLabel}: JSON として読めません`, { cause: error });
    }
    if (!Array.isArray(items)) {
        throw new KindleExportFormatError(`${fileLabel}: 中身が配列ではありません`);
    }
    const titles = new Map();
    for (const item of items) {
        const asin = item?.resource?.ASIN;
        const title = item?.resource?.['Product Name'];
        if (typeof asin === 'string' && typeof title === 'string' && presentOrNull(asin) !== null && presentOrNull(title) !== null) {
            titles.set(asin.trim(), title.trim().replace(EDITION_SUFFIX_PATTERN, ''));
        }
    }
    return titles;
}

export { SESSIONS_FILE, OWNERSHIP_DIR, readExportSessions, readOwnershipTitles };
