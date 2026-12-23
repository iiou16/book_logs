// Kindle の購入済みの本の一覧を取得して、ファイルに書き出すスクリプトの入口。scripts/fetch-kindle-library.sh から呼ぶ
import { setTimeout as wait } from 'node:timers/promises';
import { AMAZON_ORIGIN, openContentList, requestOwnershipBatch, waitForSignIn } from './content-page.mjs';
import { KindleFetchArgumentError } from './errors.mjs';
import { saveFetchedBooks } from './fetch-record.mjs';
import { readOptions } from './options.mjs';
import { collectOwnedBooks } from './ownership-data.mjs';

/** 開いたブラウザで利用者がサインインを終えるのを待つ時間の上限（ミリ秒） */
const SIGN_IN_TIMEOUT_MS = 10 * 60 * 1000;
/** 問い合わせと問い合わせの間に空ける時間（ミリ秒）。Amazon に続けて問い合わせないためである */
const BATCH_INTERVAL_MS = 1000;
const EXIT_CODE_FAILED = 1;
const EXIT_CODE_INVALID_ARGUMENTS = 2;

/**
 * プロファイルを使ってブラウザを起動し、ページを渡して処理を行う。
 *
 * ブラウザの部品は、使うときに読み込む。依存パッケージを入れていないと読み込みに失敗するので、
 * その失敗も、取得の失敗として記録できるようにするためである。
 *
 * @template T
 * @param {{profileDir: string, headless: boolean}} launch - プロファイルのフォルダと、画面を出さないか
 * @param {function(import('@playwright/test').Page): Promise<T>} usePage - ページを使う処理
 * @returns {Promise<T>} usePage の結果
 */
async function useBrowserPage(launch, usePage) {
    const { withBrowserPage } = await import('./browser.mjs');
    return withBrowserPage(launch, usePage);
}

/**
 * ブラウザの画面を出し、利用者がサインインを終えるまで待つ。
 * @param {import('./options.mjs').KindleFetchOptions} options
 * @returns {Promise<void>}
 */
async function runLogin(options) {
    console.log('🌐 ブラウザを開きます。Amazon にサインインしてください。本の一覧の画面が出たら、自動で閉じます');
    await useBrowserPage(
        { profileDir: options.profileDir, headless: false },
        page => waitForSignIn(page, AMAZON_ORIGIN, SIGN_IN_TIMEOUT_MS)
    );
    console.log('✅ サインインを確かめました');
}

/**
 * 購入済みの本の一覧を取得して書き出し、結果を記録する。
 * @param {import('./options.mjs').KindleFetchOptions} options
 * @param {Date} attemptedAt - 取得を試みた日時として記録する時刻
 * @returns {Promise<void>}
 */
async function runFetch(options, attemptedAt) {
    const fetchEntries = () => useBrowserPage(
        { profileDir: options.profileDir, headless: !options.headed },
        async page => {
            const session = await openContentList(page, AMAZON_ORIGIN);
            return collectOwnedBooks(
                startIndex => requestOwnershipBatch(page, session, startIndex),
                () => wait(BATCH_INTERVAL_MS)
            );
        }
    );
    const bookCount = await saveFetchedBooks(options, fetchEntries, attemptedAt);
    console.log(`✅ ${bookCount} 冊の一覧を ${options.booksFile} に書き出しました`);
}

/**
 * @param {string[]} argv - スクリプト名より後ろの引数
 * @returns {Promise<number>} プロセスの終了コード。成功なら 0
 */
async function main(argv) {
    try {
        const options = readOptions(argv);
        if (options.command === 'login') {
            await runLogin(options);
        } else {
            await runFetch(options, new Date());
        }
        return 0;
    } catch (error) {
        // 最外層なので、どの例外もここで受けて、理由の表示と終了コードに変える
        console.error(`❌ ${error instanceof Error ? error.message : String(error)}`);
        return error instanceof KindleFetchArgumentError ? EXIT_CODE_INVALID_ARGUMENTS : EXIT_CODE_FAILED;
    }
}

process.exitCode = await main(process.argv.slice(2));
