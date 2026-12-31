// 読書の記録（読んだ位置の控え）の取得について、利用者に知らせることを決める
const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;
/** いちばん新しい控えが、これより前なら、毎日の取得が抜けていることを知らせる */
const STALE_CAPTURE_DAYS = 3;

/**
 * 知らせを決める材料。
 * @typedef {Object} ReadingFetchReportSource
 * @property {import('../domain/reading-fetch-status.js').ReadingFetchStatus|null} statusOrNull - 最後の取得の結果の記録。
 *     記録がないときと、読めなかったときは null
 * @property {import('./reading-history.js').ReadingLog|null} logOrNull - 読んだ控え。
 *     控えのフォルダがないときと、読めなかったときは null
 * @property {boolean} isLogUnreadable - 控えのフォルダを読めなかったか。読めなかったときは、控えがあるかどうかが分からないので、控えについての知らせを出さない
 * @property {Date} now - 今の時刻
 * @property {function(Date): string} formatDateTime - 日時を、利用者に見せる形にする
 */

/**
 * 最後の取得の記録と、控えから、知らせる文を作る。
 *
 * 記録は、この PC の data/ にだけあり、失われることがあるので、控えについての知らせは、記録のあるなしに関わらず決める。
 *
 * @param {ReadingFetchReportSource} source
 * @returns {string[]} 知らせる文。知らせることがなければ空
 */
function describeReadingFetchState({ statusOrNull, logOrNull, isLogUnreadable, now, formatDateTime }) {
    const messages = [];
    const attemptedAt = statusOrNull === null ? null : formatDateTime(new Date(statusOrNull.attemptedAt));
    if (statusOrNull !== null && !statusOrNull.succeeded) {
        messages.push(`⚠️ 読書の記録を取得できませんでした（${attemptedAt}）: ${statusOrNull.errorMessage}`);
    }
    if (statusOrNull !== null) {
        messages.push(...statusOrNull.notices.map(notice => `ℹ️ 読書の記録の取得（${attemptedAt}）: ${notice}`));
    }
    if (isLogUnreadable) {
        return messages;
    }
    const snapshots = logOrNull === null ? [] : logOrNull.snapshots;
    if (statusOrNull !== null && statusOrNull.succeeded && !snapshots.some(snapshot => snapshot.captureId === statusOrNull.captureId)) {
        messages.push(
            `⚠️ 読書の記録は取得できていますが（${attemptedAt}）、その控えを、アプリから読めません。`
            + '控えのフォルダ（data/reading-log/）を消していないか、./scripts/serve.sh で起動しているかを確かめてください'
        );
    }
    const latestFetchedAt = Math.max(...snapshots.map(snapshot => Date.parse(snapshot.fetchedAt)));
    if (snapshots.length > 0 && now.getTime() - latestFetchedAt > STALE_CAPTURE_DAYS * MILLISECONDS_PER_DAY) {
        messages.push(
            `⚠️ 読んだ位置を、最後に控えたのは ${formatDateTime(new Date(latestFetchedAt))} です。それより後の読書は、記録されていません。`
            + '毎日の取得（systemctl --user list-timers book-logs-reading.timer）が動いているかを確かめるか、「読書の記録を今すぐ取得」を押してください'
        );
    }
    if (logOrNull !== null && logOrNull.otherNames.length > 0) {
        messages.push(`ℹ️ 控えのフォルダ（data/reading-log/）に、控えでないファイルがあります（読んでいません）: ${logOrNull.otherNames.join('、')}`);
    }
    return messages;
}

/**
 * 取得が成功した直後に、控えた冊数と、読み進めていた本の冊数を知らせる文を作る。
 * @param {import('../domain/reading-fetch-status.js').ReadingFetchStatus} status - 成功の記録
 * @param {import('./reading-history.js').ReadingLog} log - 読んだ控え
 * @param {readonly import('../domain/reading-history.js').ReadingEntry[]} entries - その控えから組み立てた履歴
 * @returns {string|null} 知らせる文。記録の控えを、受け取った中に見つけられなければ null
 */
function describeFetchedReadingOrNull(status, log, entries) {
    const snapshot = log.snapshots.find(candidate => candidate.captureId === status.captureId);
    if (snapshot === undefined) {
        return null;
    }
    const progressedCount = entries
        .filter(entry => entry.basis === 'positions' && entry.periodEndedAt === snapshot.fetchedAt && entry.kind === 'read').length;
    return `✅ 読書の記録を取得しました。${status.bookCount} 冊の位置を控え、前の控えから読み進めていた本は ${progressedCount} 冊でした`;
}

export { describeReadingFetchState, describeFetchedReadingOrNull, STALE_CAPTURE_DAYS };
