// 読んだ位置の控えの読み書きと、取得の結果の記録
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { InvalidReadingLogFileError } from '../../js/domain/errors.js';
import { createFailedReadingFetchStatus, createSucceededReadingFetchStatus } from '../../js/domain/reading-fetch-status.js';
import { parseReadingLogFile } from '../../js/domain/reading-log-file.js';
import { buildReadingLogFileName, findReadingLogFileKindOrNull } from '../../js/domain/reading-log.js';
import { KindleFetchRecordError } from './errors.mjs';
import { writeJsonFile, writeNewJsonFile } from './json-file.mjs';

/** 取得の ID の長さ（バイト）。16 進数にして 8 桁になる */
const CAPTURE_ID_BYTES = 4;

/**
 * 取得ごとの ID を作る。2 台の PC が同じ秒に取得しても、ファイルの名前がぶつからないようにするためである。
 * @returns {string} でたらめな 8 桁の 16 進数
 */
function createCaptureId() {
    return crypto.randomBytes(CAPTURE_ID_BYTES).toString('hex');
}

/**
 * この PC の中の控えのフォルダから、控えと、取得の後の記録を、すべて読む。読書のセッションの記録は、読めるかだけを確かめる。
 * @param {string} localDir - 控えのフォルダ。なければ、何もないものとして扱う
 * @returns {{snapshots: import('../../js/domain/reading-log.js').ReadingSnapshot[],
 *     followups: import('../../js/domain/reading-log.js').ReadingFollowup[], unreadableNames: string[]}}
 *     unreadableNames は、名前は控えの形なのに、中身を読めなかったファイル。読めたものだけを snapshots と followups に入れる
 * @throws {Error} フォルダやファイルを開けないとき。Node.js のファイル操作の例外をそのまま投げる
 */
function readLocalReadingLog(localDir) {
    const snapshots = [];
    const followups = [];
    const unreadableNames = [];
    const names = fs.existsSync(localDir) ? fs.readdirSync(localDir).sort() : [];
    for (const name of names) {
        if (findReadingLogFileKindOrNull(name) === null) {
            continue;
        }
        try {
            const file = parseReadingLogFile(JSON.parse(fs.readFileSync(path.join(localDir, name), 'utf8')), name);
            // 読書のセッションの記録は、位置の取得には使わない。読めるかだけを確かめる
            if (file.kind === 'snapshot') {
                snapshots.push(file.content);
            } else if (file.kind === 'followup') {
                followups.push(file.content);
            }
        } catch (error) {
            // 読めない控えが 1 つあっても、今日の位置は、今日しか取れないので、ないものとして数えて、取得を続ける
            if (!(error instanceof SyntaxError) && !(error instanceof InvalidReadingLogFileError)) {
                throw error;
            }
            unreadableNames.push(name);
        }
    }
    return { snapshots, followups, unreadableNames };
}

/**
 * 控えを、この PC の中のフォルダに書く。
 * @param {string} localDir - 控えのフォルダ。なければ作る
 * @param {import('../../js/domain/reading-log.js').ReadingSnapshot} snapshot
 * @throws {import('./errors.mjs').ReadingLogFileExistsError} 同じ名前の控えが、もうあるとき
 * @throws {Error} 書き込めないとき
 */
function writeSnapshot(localDir, snapshot) {
    writeNewJsonFile(path.join(localDir, buildReadingLogFileName('snapshot', snapshot.fetchedAt, snapshot.captureId)), snapshot);
}

/**
 * 取得の後の記録を、この PC の中のフォルダに書く。
 * @param {string} localDir - 控えのフォルダ
 * @param {import('../../js/domain/reading-log.js').ReadingFollowup} followup
 * @throws {import('./errors.mjs').ReadingLogFileExistsError} 同じ名前の記録が、もうあるとき
 * @throws {Error} 書き込めないとき
 */
function writeFollowup(localDir, followup) {
    writeNewJsonFile(path.join(localDir, buildReadingLogFileName('followup', followup.fetchedAt, followup.captureId)), followup);
}

/**
 * 例外を、記録に書く 1 行の文にする。
 * @param {unknown} error
 * @returns {string} 例外のメッセージの 1 行目。ブラウザを動かす部品は、2 行目以降に操作の記録を付けるので、それは含めない
 */
function describeError(error) {
    const message = error instanceof Error ? error.message : String(error);
    return message.split('\n')[0];
}

/**
 * 控えを保存できたことを記録する。
 * @param {string} statusFile - 結果を記録するファイル
 * @param {{attemptedAt: Date, captureId: string, bookCount: number}} capture
 * @param {readonly string[]} notices - 利用者に知らせること
 * @throws {Error} 記録を書けなかったとき
 */
function recordReadingSuccess(statusFile, capture, notices) {
    writeJsonFile(statusFile, createSucceededReadingFetchStatus(capture, notices));
}

/**
 * 控えを保存できなかったことを記録する。
 * @param {string} statusFile - 結果を記録するファイル
 * @param {Date} attemptedAt - 取得を始めた日時
 * @param {unknown} fetchError - 取得に失敗したときの例外
 * @param {readonly string[]} notices - 保存先の写しをそろえたときに分かった、利用者に知らせること
 * @throws {KindleFetchRecordError} 記録を書けなかったとき。取得に失敗した理由も、メッセージに含める
 */
function recordReadingFailure(statusFile, attemptedAt, fetchError, notices) {
    const reason = describeError(fetchError);
    try {
        writeJsonFile(statusFile, createFailedReadingFetchStatus(attemptedAt, reason, notices));
    } catch (writeError) {
        // 記録を書けない例外だけを投げると、取得に失敗した理由がどこにも残らないので、両方を 1 つの例外にまとめる
        throw new KindleFetchRecordError(
            `読んだ位置を取得できませんでした（${reason}）。その記録も書けませんでした（${describeError(writeError)}）`,
            { cause: fetchError }
        );
    }
}

export {
    createCaptureId, readLocalReadingLog, writeSnapshot, writeFollowup, describeError, recordReadingSuccess, recordReadingFailure
};
