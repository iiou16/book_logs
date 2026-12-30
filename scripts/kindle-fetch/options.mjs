// スクリプトの引数の読み取り
import { parseArgs } from 'node:util';
import { KindleFetchArgumentError } from './errors.mjs';

const COMMANDS = Object.freeze(['login', 'fetch', 'fetch-reading']);
const READING_COMMAND = 'fetch-reading';
/** 位置を取得する冊数の上限に指定できる、いちばん大きい値。「最近の順」の 1 回の応答に入る冊数である */
const MAX_READING_BOOK_COUNT = 50;
const POSITIVE_INTEGER_PATTERN = /^[1-9][0-9]*$/;
/**
 * 制限時間に指定できる秒数の上限。Node.js のタイマーは、これを超える待ち時間（ミリ秒にして 2^31 以上）を
 * 1 ミリ秒に置き換えるので、超える値を受け付けると、取得が始まった直後に時間切れになる
 */
const MAX_TIME_LIMIT_SECONDS = 2147483;

/**
 * @typedef {Object} KindleFetchOptions
 * @property {'login'|'fetch'|'fetch-reading'} command - login はサインインのためにブラウザを開く。fetch は一覧を取得して書き出す。
 *     fetch-reading は、読んだ位置を取得して、控えを書く
 * @property {string} profileDir - サインインの情報を持つ、ブラウザのプロファイルのフォルダ
 * @property {string} booksFile - 本の一覧を書き出すファイル（kindle.json）
 * @property {string} statusFile - 取得の結果を記録するファイル（fetch は kindle-fetch-status.json、fetch-reading は reading-fetch-status.json）
 * @property {number} timeLimitSeconds - fetch と fetch-reading で、取得の全体（ブラウザの起動から終了まで。サインインを待つ時間も含む）に
 *     かけてよい秒数。1 以上 2147483 以下の整数。login では使わない
 * @property {boolean} headed - fetch でも、ブラウザの画面を出して動かすか。fetch-reading は、いつも画面を出す
 * @property {boolean} signInIfNeeded - fetch と fetch-reading で、サインインが要ると分かったときに、ブラウザの画面を出して、
 *     利用者がサインインを終えるのを待ってから取得を続けるか。画面の前に利用者がいるときにだけ指定する
 * @property {string} [readingLogDir] - fetch-reading だけが持つ。この PC の中の、控えのフォルダ
 * @property {string|null} [readingLogMirrorDir] - fetch-reading だけが持つ。保存先の写しのフォルダ。保存先を決めていなければ null
 * @property {number} [readingBookCount] - fetch-reading だけが持つ。位置を取得する冊数の上限。1 以上 50 以下の整数
 */

/**
 * スクリプトの引数を読む。
 * @param {string[]} argv - スクリプト名より後ろの引数
 * @returns {KindleFetchOptions}
 * @throws {KindleFetchArgumentError} 知らない引数があるとき、login・fetch・fetch-reading のどれも指定していないとき、
 *     フォルダやファイル、制限時間の指定が欠けているとき、制限時間が 1 以上 2147483 以下の整数でないとき（login でも確かめる）、
 *     fetch-reading で、控えのフォルダか冊数の指定が欠けているとき、冊数が 1 以上 50 以下の整数でないとき
 * @example
 * readOptions(['fetch', '--profile-dir', '/home/me/profile', '--books-file', 'data/kindle.json',
 *     '--status-file', 'data/kindle-fetch-status.json', '--time-limit-seconds', '600']);
 */
function readOptions(argv) {
    let parsed;
    try {
        parsed = parseArgs({
            args: argv,
            allowPositionals: true,
            options: {
                'profile-dir': { type: 'string' },
                'books-file': { type: 'string' },
                'status-file': { type: 'string' },
                'time-limit-seconds': { type: 'string' },
                'reading-log-dir': { type: 'string' },
                'reading-log-mirror-dir': { type: 'string' },
                'reading-book-count': { type: 'string' },
                headed: { type: 'boolean', default: false },
                'sign-in-if-needed': { type: 'boolean', default: false }
            }
        });
    } catch (error) {
        // parseArgs は、知らない引数や値のない引数を TypeError で知らせる
        if (!(error instanceof TypeError)) {
            throw error;
        }
        throw new KindleFetchArgumentError(`引数を読めません: ${error.message}`, { cause: error });
    }

    const [command, ...extraPositionals] = parsed.positionals;
    if (!COMMANDS.includes(command) || extraPositionals.length > 0) {
        throw new KindleFetchArgumentError(`login・fetch・fetch-reading のどれか 1 つを指定してください: ${parsed.positionals.join(' ')}`);
    }
    const readingNames = command === READING_COMMAND ? ['reading-log-dir', 'reading-book-count'] : [];
    const missingNames = ['profile-dir', 'books-file', 'status-file', 'time-limit-seconds', ...readingNames].filter(name => !parsed.values[name]);
    if (missingNames.length > 0) {
        throw new KindleFetchArgumentError(`指定が足りません: ${missingNames.map(name => `--${name}`).join(' ')}`);
    }
    const timeLimitText = parsed.values['time-limit-seconds'];
    if (!POSITIVE_INTEGER_PATTERN.test(timeLimitText) || Number(timeLimitText) > MAX_TIME_LIMIT_SECONDS) {
        throw new KindleFetchArgumentError(
            `--time-limit-seconds は 1 以上 ${MAX_TIME_LIMIT_SECONDS} 以下の整数にしてください: ${timeLimitText}`
        );
    }
    const common = {
        command,
        profileDir: parsed.values['profile-dir'],
        booksFile: parsed.values['books-file'],
        statusFile: parsed.values['status-file'],
        timeLimitSeconds: Number(timeLimitText),
        headed: parsed.values.headed,
        signInIfNeeded: parsed.values['sign-in-if-needed']
    };
    if (command !== READING_COMMAND) {
        return common;
    }
    const bookCountText = parsed.values['reading-book-count'];
    if (!POSITIVE_INTEGER_PATTERN.test(bookCountText) || Number(bookCountText) > MAX_READING_BOOK_COUNT) {
        throw new KindleFetchArgumentError(
            `--reading-book-count は 1 以上 ${MAX_READING_BOOK_COUNT} 以下の整数にしてください: ${bookCountText}`
        );
    }
    return {
        ...common,
        readingLogDir: parsed.values['reading-log-dir'],
        readingLogMirrorDir: parsed.values['reading-log-mirror-dir'] ?? null,
        readingBookCount: Number(bookCountText)
    };
}

export { readOptions, MAX_READING_BOOK_COUNT };
