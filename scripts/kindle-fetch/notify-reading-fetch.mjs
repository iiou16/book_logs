// 読んだ位置の取得の失敗を、Slack へ知らせるスクリプトの入口。scripts/fetch-kindle-library.sh が、取得の初めと終わりに呼ぶ
import { parseArgs } from 'node:util';
import { InvalidReadingFetchNotifyStateError, InvalidReadingFetchStatusError } from '../../js/domain/errors.js';
import { SlackNotificationError } from './errors.mjs';
import { notifyReadingFetchResult } from './reading-fetch-notifier.mjs';
import { sendToSlack } from './slack-webhook.mjs';

const WEBHOOK_URL_VARIABLE = 'KINDLE_READING_SLACK_WEBHOOK_URL';
const EXIT_CODE_FAILED = 1;
/** 理由をメッセージに持つ、起こりうる失敗。これ以外の例外は、起きた場所も表示する */
const EXPECTED_ERRORS = [InvalidReadingFetchNotifyStateError, InvalidReadingFetchStatusError, SlackNotificationError];

/**
 * 取得の結果を知らせの控えに足し、--deliver が付いていれば、Slack へ送る。
 * @param {string[]} argv - スクリプト名より後ろの引数（--status-file、--state-file、--deliver）
 * @param {Object<string, string|undefined>} environment - 環境変数。送り先の URL を読む
 * @returns {Promise<number>} プロセスの終了コード。成功なら 0
 */
async function main(argv, environment) {
    try {
        const { values } = parseArgs({
            args: argv,
            options: { 'status-file': { type: 'string' }, 'state-file': { type: 'string' }, deliver: { type: 'boolean', default: false } }
        });
        const webhookUrl = environment[WEBHOOK_URL_VARIABLE];
        if (!values['status-file'] || !values['state-file'] || !webhookUrl) {
            throw new TypeError(`--status-file、--state-file と、環境変数 ${WEBHOOK_URL_VARIABLE} が要ります`);
        }
        const deliveredKinds = await notifyReadingFetchResult(
            { statusFile: values['status-file'], stateFile: values['state-file'] },
            { deliver: values.deliver, now: () => new Date(), send: text => sendToSlack(webhookUrl, text) }
        );
        if (deliveredKinds.length > 0) {
            console.log(`📣 Slack へ知らせを送りました（${deliveredKinds.join('、')}）`);
        }
        return 0;
    } catch (error) {
        // 最外層なので、どの例外もここで受けて、理由の表示と終了コードに変える
        const isExpected = EXPECTED_ERRORS.some(errorClass => error instanceof errorClass);
        console.error(`⚠️ 取得の結果を、Slack へ知らせられませんでした: ${isExpected ? error.message : error?.stack ?? String(error)}`);
        return EXIT_CODE_FAILED;
    }
}

process.exit(await main(process.argv.slice(2), process.env));
