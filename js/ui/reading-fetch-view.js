/**
 * 「読書の記録を今すぐ取得」のボタンと、読書の記録の取得についての知らせ。
 * 起動時と、ボタンで取得し終えた後に、最後の取得の記録と控えを読んで、失敗や、取得の抜けを知らせる。
 * 知らせの欄は、本の一覧の取得とは別に持つ。2 つの取得の結果が、互いを消さないようにするためである。
 */
import { DataFileReadError, KindleFetchRequestError, KindleFileFormatError } from '../adapters/errors.js';
import { isFailureRecordedSince } from '../domain/kindle-fetch-status.js';
import { describeFetchedReadingOrNull, describeReadingFetchState } from '../usecases/reading-fetch-report.js';
import { html, setHtml } from './html.js';

const IDLE_LABEL = '📖 読書の記録を今すぐ取得';
const FETCHING_LABEL = '⏳ 読書の記録を取得中…';
const FETCHING_MESSAGE = '⏳ 読書の記録（Kindle の読んだ位置）を取得しています。サーバーを動かしている PC の画面に、ブラウザのウィンドウが開き、'
    + '1 分ほどで閉じます。Amazon のサインインが要るときは、そのウィンドウでサインインしてください';
const FAILED_WITHOUT_RECORD_MESSAGE = '⚠️ 読書の記録を取得できませんでした。今回の失敗の理由が記録されていないので、'
    + 'サーバー（./scripts/serve.sh）の表示（起動した端末。systemd のサービスなら journalctl --user -u book-logs）を確かめてください';
const DONE_WITHOUT_NOTICE_MESSAGE = '✅ 読書の記録を取得しました';

/** 記録や控えのファイルを読めなかったときの例外。読めない理由をメッセージに持つ */
const UNREADABLE_FILE_ERRORS = [DataFileReadError, KindleFileFormatError];

/**
 * ボタンと知らせが、ほかの部品から受け取るもの。
 * @typedef {Object} ReadingFetchViewDependencies
 * @property {function(): Promise<import('../adapters/kindle-fetch-client.js').KindleFetchOutcome>} requestReadingFetch -
 *     サーバーに読書の記録を取得させ、終わるまで待って、結果を返す。結果を受け取れなかったら KindleFetchRequestError で拒否する
 * @property {function(): Promise<import('../domain/reading-fetch-status.js').ReadingFetchStatus|null>} fetchReadingFetchStatusOrNull -
 *     最後に取得を試みた結果を読む。一度も試みていなければ null
 * @property {function(): Promise<import('../usecases/reading-history.js').ReadingLog|null>} fetchReadingLogOrNull -
 *     控えを読む。控えのフォルダがなければ null。読めないファイルがあれば、その名前を持つ DataFileReadError で拒否する
 * @property {function(import('../usecases/reading-history.js').ReadingLog):
 *     Promise<import('../domain/reading-corrections.js').CorrectedReadingHistory>} assembleReadingHistory -
 *     読んだ控えから、履歴を組み立てる。本の一覧（data/kindle.json）を読めなければ、DataFileReadError か KindleFileFormatError で拒否する
 * @property {function(): Date} getNow - 今の時刻を返す。取得が抜けているかを見るのに使う
 */

/**
 * ファイルを読む。読めなかったら、例外ではなく、読めなかった理由を返す。
 * @template T
 * @param {function(): Promise<T>} read
 * @returns {Promise<{value: T|null, problem: string|null}>} problem は、読めなかった理由。読めたら null
 */
async function readOrDescribeProblem(read) {
    try {
        return { value: await read(), problem: null };
    } catch (error) {
        if (!UNREADABLE_FILE_ERRORS.some(errorClass => error instanceof errorClass)) {
            throw error;
        }
        return { value: null, problem: error.message };
    }
}

/**
 * @param {unknown} error
 * @returns {string} 知らせに出す、失敗の理由
 */
function describeError(error) {
    return error instanceof Error ? error.message : String(error);
}

class ReadingFetchView {
    /**
     * @param {ReadingFetchViewDependencies} dependencies
     */
    constructor(dependencies) {
        Object.assign(this, dependencies);
        this.button = document.getElementById('fetch-reading-now');
        this.notice = document.getElementById('reading-fetch-notice');
        this.messageList = document.getElementById('reading-fetch-messages');
    }

    /** ボタンと、知らせを閉じるボタンの処理を登録する。起動時に 1 度だけ呼ぶ。 */
    bindControls() {
        this.button.addEventListener('click', () => this.fetchNow());
        document.getElementById('reading-fetch-notice-close').addEventListener('click', () => {
            this.notice.style.display = 'none';
        });
    }

    /** ボタンを押せるようにする。ボタンは、押せない状態で画面に置いてある。起動時の知らせを出し終えてから呼ぶこと。 */
    enable() {
        this.button.disabled = false;
    }

    /**
     * 最後の取得の記録と、控えを読んで、知らせることを出す。知らせることがなければ、何も出さない。
     * 終わったら、成功でも失敗でも、知らせの欄の data-reading-fetch を done にする。
     * @returns {Promise<void>} 記録や控えを読めないときは、読めなかったことを知らせに出して終わる。
     *     それ以外の失敗は、失敗したことを知らせに出したうえで、その例外で拒否する
     */
    async showStartupNotices() {
        try {
            this.showMessages((await this.collectState()).messages);
        } catch (error) {
            // ここで出さないと、例外の種類によっては、どこにも表示されず、取得の失敗にも気づけない
            this.showMessages([`⚠️ 読書の記録の取得の状態を確かめられませんでした: ${describeError(error)}`]);
            throw error;
        } finally {
            this.notice.dataset.readingFetch = 'done';
        }
    }

    /**
     * 読書の記録を取得させ、結果を知らせの欄に出す。終わるまで、ボタンを押せなくする。
     * @returns {Promise<void>} サーバーが取得を断ったときなど、取得の結果を受け取れなかったときは、理由を知らせに出して終わる。
     *     それ以外の失敗は、失敗したことを知らせに出したうえで、その例外で拒否する
     */
    async fetchNow() {
        this.button.disabled = true;
        this.button.textContent = FETCHING_LABEL;
        try {
            await this.fetchAndReport();
        } finally {
            this.button.textContent = IDLE_LABEL;
            this.button.disabled = false;
        }
    }

    /**
     * 読書の記録を取得させ、途中であることと結果を、知らせの欄に出す。
     * @returns {Promise<void>} 拒否する場合は fetchNow と同じ
     */
    async fetchAndReport() {
        this.showMessages([FETCHING_MESSAGE]);
        let outcome;
        try {
            outcome = await this.requestReadingFetch();
        } catch (error) {
            // どの失敗でも、取得の途中の知らせを残さないように、失敗したことを出す
            this.showMessages([`⚠️ 読書の記録を取得できませんでした: ${describeError(error)}`]);
            if (!(error instanceof KindleFetchRequestError)) {
                throw error;
            }
            return;
        }
        let state;
        try {
            state = await this.collectState();
        } catch (error) {
            // 取得の途中の知らせを残すと、取得が続いているように見える
            this.showMessages([`⚠️ 読書の記録の取得は終わりましたが、結果を確かめられませんでした: ${describeError(error)}`]);
            throw error;
        }
        const { statusOrNull, logOrNull, historyOrNull, messages } = state;
        if (!outcome.succeeded && !isFailureRecordedSince(statusOrNull, outcome.startedAt)) {
            // 記録が前の取得のままだと、記録からは今回の失敗が分からない
            messages.unshift(FAILED_WITHOUT_RECORD_MESSAGE);
        }
        if (outcome.succeeded && statusOrNull !== null && statusOrNull.succeeded && logOrNull !== null && historyOrNull !== null) {
            const summary = describeFetchedReadingOrNull(statusOrNull, logOrNull, historyOrNull.entries);
            messages.unshift(...(summary === null ? [] : [summary]));
        }
        // 取得の途中の知らせが残らないように、知らせることがなくても、終わったことを出す
        this.showMessages(messages.length === 0 ? [DONE_WITHOUT_NOTICE_MESSAGE] : messages);
    }

    /**
     * 最後の取得の記録と、控えを読み、履歴を組み立てて、知らせる文を作る。
     * @returns {Promise<{statusOrNull: import('../domain/reading-fetch-status.js').ReadingFetchStatus|null,
     *     logOrNull: import('../usecases/reading-history.js').ReadingLog|null,
     *     historyOrNull: import('../domain/reading-corrections.js').CorrectedReadingHistory|null, messages: string[]}>}
     *     記録、控え、本の一覧のどれかを読めなかったときは、その分の値を null にして、読めなかったことを messages に入れる
     */
    async collectState() {
        const status = await readOrDescribeProblem(() => this.fetchReadingFetchStatusOrNull());
        const log = await readOrDescribeProblem(() => this.fetchReadingLogOrNull());
        const history = log.value === null
            ? { value: null, problem: null }
            : await readOrDescribeProblem(() => this.assembleReadingHistory(log.value));
        const messages = [];
        if (status.problem !== null) {
            // 記録を読めないと、取得が失敗していても気づけないので、読めなかったことを画面に出す
            messages.push(`⚠️ 読書の記録を取得した結果の記録を読めません: ${status.problem}`);
        }
        if (log.problem !== null) {
            messages.push(`⚠️ 読んだ位置の控えを読めないので、読書の履歴を組み立てていません: ${log.problem}`);
        }
        if (history.problem !== null) {
            messages.push(`⚠️ 取得した本の一覧（data/kindle.json）を読めないので、読書の履歴を組み立てていません: ${history.problem}`);
        }
        // 本の一覧を読めなくても、読めた控えで、控えについての知らせ（記録と合わない、取得が抜けている）は確かめる
        messages.push(...describeReadingFetchState({
            statusOrNull: status.value,
            logOrNull: log.value,
            isLogUnreadable: log.problem !== null,
            now: this.getNow(),
            formatDateTime: date => date.toLocaleString('ja-JP')
        }));
        return { statusOrNull: status.value, logOrNull: log.value, historyOrNull: history.value, messages };
    }

    /**
     * 知らせる文を、知らせの欄に出す。文がなければ、欄は今のままにする。
     * @param {readonly string[]} messages
     */
    showMessages(messages) {
        if (messages.length === 0) {
            return;
        }
        setHtml(this.messageList, html`${messages.map(message => html`<li>${message}</li>`)}`);
        this.notice.style.display = 'flex';
    }
}

export { ReadingFetchView };
