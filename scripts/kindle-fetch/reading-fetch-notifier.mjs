// 読んだ位置の取得の結果を、知らせの控えに足し、Slack へ送る
import fs from 'node:fs';
import {
    createEmptyNotifyState, findNextNotificationOrNull, incorporateFetchResult, markNotificationDelivered, parseNotifyState
} from '../../js/domain/reading-fetch-notification.js';
import { parseReadingFetchStatus } from '../../js/domain/reading-fetch-status.js';
import { writeJsonFile } from './json-file.mjs';

/**
 * JSON のファイルを読む。
 * @param {string} filePath
 * @returns {*} JSON として読んだ値。ファイルがなければ undefined
 * @throws {SyntaxError} JSON として読めないとき
 * @throws {Error} ファイルはあるのに開けないとき
 */
function readJsonFileIfExists(filePath) {
    let text;
    try {
        text = fs.readFileSync(filePath, 'utf8');
    } catch (error) {
        if (error.code !== 'ENOENT') {
            throw error;
        }
        return undefined;
    }
    return JSON.parse(text);
}

/**
 * 取得の結果の記録を、知らせの控えに足す。deliver なら、送る待ちの知らせを、起きた順に Slack へ送る。
 *
 * 起きたことは、送る前に控えに書く。取得の結果の記録は、取得のたびに書き換わるので、送れないうちに結果が変わっても、
 * 前の出来事を失わないためである。送れたことは、1 件送るたびに控えに書く。途中で送れなくなったら、そこでやめる
 * （順を入れ替えない）。残りは、次に呼ばれたときに送る。
 *
 * @param {{statusFile: string, stateFile: string}} files - 取得の結果の記録と、知らせの控え。記録がなければ、何もしない
 * @param {{deliver: boolean, now: function(): Date, send: function(string): Promise<void>}} action - deliver は、送るか。
 *     取得を始める前は、足すだけにして、送らない。send は、文を 1 件送る関数
 * @returns {Promise<string[]>} 送れた知らせの種類。起きた順
 * @throws {import('../../js/domain/errors.js').InvalidReadingFetchStatusError} 記録の形が違うとき
 * @throws {import('../../js/domain/errors.js').InvalidReadingFetchNotifyStateError} 控えの形が違うとき
 * @throws {import('./errors.mjs').SlackNotificationError} 送れなかったとき。それまでに送れた分は、控えに書いてある
 * @throws {SyntaxError} 記録か控えを、JSON として読めないとき
 * @throws {Error} ファイルを読み書きできないとき
 */
async function notifyReadingFetchResult({ statusFile, stateFile }, { deliver, now, send }) {
    const statusValue = readJsonFileIfExists(statusFile);
    if (statusValue === undefined) {
        return [];
    }
    const stateValue = readJsonFileIfExists(stateFile);
    const previousState = stateValue === undefined ? createEmptyNotifyState() : parseNotifyState(stateValue);
    let state = incorporateFetchResult(previousState, parseReadingFetchStatus(statusValue));
    if (state !== previousState) {
        writeJsonFile(stateFile, state);
    }
    const deliveredKinds = [];
    let notification = deliver ? findNextNotificationOrNull(state, now()) : null;
    while (notification !== null) {
        await send(notification.text);
        state = markNotificationDelivered(state, notification, now());
        writeJsonFile(stateFile, state);
        deliveredKinds.push(notification.kind);
        notification = findNextNotificationOrNull(state, now());
    }
    return deliveredKinds;
}

export { notifyReadingFetchResult };
