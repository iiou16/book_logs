// スクリプトの引数の読み取り
import { parseArgs } from 'node:util';
import { KindleFetchArgumentError } from './errors.mjs';

const COMMANDS = Object.freeze(['login', 'fetch']);
const POSITIVE_INTEGER_PATTERN = /^[1-9][0-9]*$/;

/**
 * @typedef {Object} KindleFetchOptions
 * @property {'login'|'fetch'} command - login はサインインのためにブラウザを開く。fetch は一覧を取得して書き出す
 * @property {string} profileDir - サインインの情報を持つ、ブラウザのプロファイルのフォルダ
 * @property {string} booksFile - 本の一覧を書き出すファイル（kindle.json）
 * @property {string} statusFile - 取得の結果を記録するファイル（kindle-fetch-status.json）
 * @property {number} timeLimitSeconds - fetch で、取得の全体（ブラウザの起動から終了まで。サインインを待つ時間も含む）に
 *     かけてよい秒数。1 以上の整数。login では使わない
 * @property {boolean} headed - fetch でも、ブラウザの画面を出して動かすか
 * @property {boolean} signInIfNeeded - fetch で、サインインが要ると分かったときに、ブラウザの画面を出して、
 *     利用者がサインインを終えるのを待ってから取得を続けるか。画面の前に利用者がいるときにだけ指定する
 */

/**
 * スクリプトの引数を読む。
 * @param {string[]} argv - スクリプト名より後ろの引数
 * @returns {KindleFetchOptions}
 * @throws {KindleFetchArgumentError} 知らない引数があるとき、login・fetch のどちらも指定していないとき、
 *     フォルダやファイル、制限時間の指定が欠けているとき、制限時間が 1 以上の整数でないとき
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
        throw new KindleFetchArgumentError(`login か fetch のどちらか 1 つを指定してください: ${parsed.positionals.join(' ')}`);
    }
    const missingNames = ['profile-dir', 'books-file', 'status-file', 'time-limit-seconds'].filter(name => !parsed.values[name]);
    if (missingNames.length > 0) {
        throw new KindleFetchArgumentError(`指定が足りません: ${missingNames.map(name => `--${name}`).join(' ')}`);
    }
    if (!POSITIVE_INTEGER_PATTERN.test(parsed.values['time-limit-seconds'])) {
        throw new KindleFetchArgumentError(
            `--time-limit-seconds は 1 以上の整数にしてください: ${parsed.values['time-limit-seconds']}`
        );
    }
    return {
        command,
        profileDir: parsed.values['profile-dir'],
        booksFile: parsed.values['books-file'],
        statusFile: parsed.values['status-file'],
        timeLimitSeconds: Number(parsed.values['time-limit-seconds']),
        headed: parsed.values.headed,
        signInIfNeeded: parsed.values['sign-in-if-needed']
    };
}

export { readOptions };
