// Slack の Incoming Webhook へ、文を送る
import { SlackNotificationError } from './errors.mjs';

/** Slack の応答を待つ時間の上限（ミリ秒） */
const SEND_TIMEOUT_MS = 10 * 1000;

/**
 * Slack の Incoming Webhook へ、文を 1 件送る。
 * @param {string} webhookUrl - 送り先の URL。知っていれば誰でも投稿できる値なので、例外のメッセージにも表示にも出さない
 * @param {string} text - 送る文
 * @param {typeof fetch} [send] - 送るのに使う関数。テストで差し替える。省けば、Node.js の fetch を使う
 * @returns {Promise<void>}
 * @throws {SlackNotificationError} 通信できないとき、上限の時間までに応答がないとき、Slack が成功以外の状態を返したとき。
 *     メッセージに、送り先の URL は含めない
 */
async function sendToSlack(webhookUrl, text, send = fetch) {
    let response;
    try {
        response = await send(webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text }),
            signal: AbortSignal.timeout(SEND_TIMEOUT_MS)
        });
    } catch (error) {
        // fetch は、通信できないときに TypeError を、打ち切りのときに DOMException を投げる。
        // どちらのメッセージにも送り先の URL が入ることがあるので、種類の名前だけを残す
        if (!(error instanceof TypeError) && !(error instanceof DOMException)) {
            throw error;
        }
        throw new SlackNotificationError(`Slack へ送れませんでした（${error.name}）`);
    }
    if (!response.ok) {
        throw new SlackNotificationError(`Slack が HTTP ${response.status} を返しました`);
    }
}

export { sendToSlack };
