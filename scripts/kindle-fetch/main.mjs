// Kindle の購入済みの本の一覧と、読んだ位置を取得して、ファイルに書き出すスクリプトの入口。scripts/fetch-kindle-library.sh から呼ぶ
import { setTimeout as wait } from 'node:timers/promises';
import { AMAZON_ORIGIN, openContentList, requestOwnershipBatch, waitForSignIn } from './content-page.mjs';
import {
    KindleBrowserLaunchError, KindleFetchArgumentError, KindleFetchRecordError, KindleFetchTimeLimitError,
    KindleListRejectedError, KindleRequestTimeoutError, KindleResponseFormatError, KindleSignInRequiredError,
    ReadingLogFileExistsError, ReadingPositionsUnreadableError
} from './errors.mjs';
import { saveFetchedBooks } from './fetch-record.mjs';
import { addMangaFields } from './manga-flags.mjs';
import { readOptions } from './options.mjs';
import { collectOwnedBooks } from './ownership-data.mjs';
import { runReadingFetch } from './reading-fetch.mjs';
import { syncReadingLogFoldersWithin } from './reading-log-mirror.mjs';
import {
    KINDLE_READER_ORIGIN, openKindleLibrary, readDaysReadValue, requestBookHtml, requestRecencyList, requestRecencyPage
} from './reading-page.mjs';
import { fetchAfterSignInIfNeeded } from './sign-in-on-demand.mjs';
import { withTimeLimit } from './time-limit.mjs';

/** login で、開いたブラウザで利用者がサインインを終えるのを待つ時間の上限（ミリ秒） */
const SIGN_IN_TIMEOUT_MS = 10 * 60 * 1000;
/**
 * 取得の途中で、開いたブラウザで利用者がサインインを終えるのを待つ時間の上限（ミリ秒）。
 * 呼び出した側（ページ）は、取得が終わるまで 1 つの求めの答えを待っている。答えのない通信を 5 分ほどで切るブラウザがあるので、それより短くする
 */
const SIGN_IN_DURING_FETCH_TIMEOUT_MS = 4 * 60 * 1000;
/** 問い合わせと問い合わせの間に空ける時間（ミリ秒）。Amazon に続けて問い合わせないためである */
const BATCH_INTERVAL_MS = 1000;
/** 1 回の問い合わせで、Amazon の応答を待つ時間の上限（ミリ秒） */
const REQUEST_TIMEOUT_MS = 60 * 1000;
const MILLISECONDS_PER_SECOND = 1000;
const EXIT_CODE_FAILED = 1;
/** 引数の誤りの終了コード。scripts/fetch-kindle-library.sh が、この値を見て失敗を記録する */
const EXIT_CODE_INVALID_ARGUMENTS = 2;
/** 理由と対処をメッセージに持つ、起こりうる失敗。これ以外の例外は、起きた場所も表示する */
const EXPECTED_ERRORS = [
    KindleBrowserLaunchError, KindleFetchArgumentError, KindleFetchRecordError, KindleFetchTimeLimitError, KindleListRejectedError,
    KindleRequestTimeoutError, KindleResponseFormatError, KindleSignInRequiredError, ReadingLogFileExistsError, ReadingPositionsUnreadableError
];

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
 * @param {number} timeoutMs - サインインを待つ時間の上限（ミリ秒）
 * @returns {Promise<void>}
 */
async function runLogin(options, timeoutMs) {
    console.log('🌐 ブラウザを開きます。Amazon にサインインしてください。本の一覧の画面が出たら、自動で閉じます');
    await useBrowserPage(
        { profileDir: options.profileDir, headless: false },
        page => waitForSignIn(page, AMAZON_ORIGIN, timeoutMs)
    );
    console.log('✅ サインインを確かめました');
}

/**
 * 購入済みの本の一覧を取得して書き出し、結果を記録する。前に取得した一覧があれば、そこにない本だけを問い合わせる。
 * Amazon が漫画としているかの値のない本があれば、同じブラウザで Kindle for Web の本の一覧を開いて、値を受け取る。
 * 値を受け取れなくても、本の一覧の取得は成功とし、成功の記録に知らせを残す。
 * options.signInIfNeeded なら、購入済みの本の一覧の取得でサインインが要ると分かったときに、ブラウザの画面を出してサインインを待ち、取得を続ける。
 * 値の受け取りでサインインが要ると分かったときは、待たずに、知らせを残す。
 *
 * 取得が options.timeLimitSeconds 秒のうちに終わらなければ、失敗として記録して、待つのをやめる。
 * そのときは、ブラウザの起動や終了が終わらないまま残っていることがあるので、呼び出した側がプロセスを終わらせること。
 *
 * @param {import('./options.mjs').KindleFetchOptions} options
 * @param {Date} attemptedAt - 取得を試みた日時として記録する時刻
 * @returns {Promise<void>}
 * @throws {KindleFetchTimeLimitError} 取得が制限時間のうちに終わらなかったとき
 * @throws {Error} そのほかの理由で取得か書き出しに失敗したとき（saveFetchedBooks と同じ）
 */
async function runFetch(options, attemptedAt) {
    let requestCount = 0;
    let mangaRequestCount = 0;
    const fetchOnce = previousEntries => useBrowserPage(
        { profileDir: options.profileDir, headless: !options.headed },
        async page => {
            const session = await openContentList(page, AMAZON_ORIGIN);
            const ownedEntries = await collectOwnedBooks(
                startIndex => {
                    requestCount += 1;
                    return requestOwnershipBatch(page, session, { startIndex, timeoutMs: REQUEST_TIMEOUT_MS });
                },
                () => wait(BATCH_INTERVAL_MS),
                previousEntries
            );
            return addMangaFields(ownedEntries, previousEntries, {
                openLibrary: () => openKindleLibrary(page, KINDLE_READER_ORIGIN),
                requestPage: paginationToken => {
                    mangaRequestCount += 1;
                    return requestRecencyPage(page, KINDLE_READER_ORIGIN, { paginationToken, timeoutMs: REQUEST_TIMEOUT_MS });
                },
                waitBeforeNextPage: () => wait(BATCH_INTERVAL_MS)
            });
        }
    );
    const fetchEntries = options.signInIfNeeded
        ? previousEntries => fetchAfterSignInIfNeeded(() => fetchOnce(previousEntries), () => runLogin(options, SIGN_IN_DURING_FETCH_TIMEOUT_MS))
        : fetchOnce;
    // 1 回の問い合わせの打ち切りでは止まらない、ブラウザの起動や終了が終わらないときにも、取得を終わらせる
    const fetchEntriesWithinTimeLimit = previousEntries => withTimeLimit(
        () => fetchEntries(previousEntries),
        options.timeLimitSeconds * MILLISECONDS_PER_SECOND,
        () => new KindleFetchTimeLimitError(
            `一覧の取得が、制限時間（${options.timeLimitSeconds} 秒）のうちに終わらなかったので、打ち切りました`
            + `（一覧の問い合わせは ${requestCount} 回、漫画かどうかの問い合わせは ${mangaRequestCount} 回まで送りました）。`
            + 'もう一度試しても同じなら、「./scripts/fetch-kindle-library.sh fetch --headed」でブラウザの画面を出して、どこで止まるかを確かめてください。'
            + '制限時間は、.env の KINDLE_FETCH_TIME_LIMIT_SECONDS で変えられます'
        )
    );
    const { bookCount, notices } = await saveFetchedBooks(options, fetchEntriesWithinTimeLimit, attemptedAt);
    console.log(
        `✅ ${bookCount} 冊の一覧を ${options.booksFile} に書き出しました`
        + `（一覧の問い合わせ ${requestCount} 回、漫画かどうかの問い合わせ ${mangaRequestCount} 回）`
    );
    for (const notice of notices) {
        console.log(`⚠️ ${notice}`);
    }
}

/**
 * 読んだ位置を取得して、控えを書き、結果を記録する。
 *
 * ブラウザは、いつも画面を出して動かす。Amazon は、画面なしのブラウザからの漫画の画面の求めを断るためである。
 *
 * @param {import('./options.mjs').KindleFetchOptions} options - fetch-reading の引数
 * @param {Date} attemptedAt - 取得を始めた日時として記録する時刻
 * @returns {Promise<void>}
 * @throws {Error} 控えを保存できなかったとき、結果の記録を書けなかったとき（runReadingFetch と同じ）
 */
async function runReadingCommand(options, attemptedAt) {
    const withReader = useReader => useBrowserPage({ profileDir: options.profileDir, headless: false }, page => useReader({
        openLibrary: () => openKindleLibrary(page, KINDLE_READER_ORIGIN),
        requestRecencyList: timeoutMs => requestRecencyList(page, KINDLE_READER_ORIGIN, timeoutMs),
        requestBookHtml: request => requestBookHtml(page, KINDLE_READER_ORIGIN, request),
        readDaysReadValue: () => readDaysReadValue(page, AMAZON_ORIGIN)
    }));
    const { bookCount, notices } = await runReadingFetch(options, {
        attemptedAt, now: () => new Date(), wait, withReader, syncReadingLog: syncReadingLogFoldersWithin,
        waitForUserSignIn: () => runLogin(options, SIGN_IN_DURING_FETCH_TIMEOUT_MS)
    });
    console.log(`✅ ${bookCount} 冊の読んだ位置を ${options.readingLogDir} に控えました`);
    for (const notice of notices) {
        console.log(`⚠️ ${notice}`);
    }
}

/**
 * 例外を、表示する文にする。
 * @param {unknown} error
 * @returns {string} 起こりうる失敗ならメッセージ。それ以外の例外なら、起きた場所（スタック）も含む。
 *     元になった例外（cause）は、Amazon の応答の本文を含むことがあるので、含めない
 */
function describeFailure(error) {
    if (!(error instanceof Error)) {
        return String(error);
    }
    return EXPECTED_ERRORS.some(errorClass => error instanceof errorClass) ? error.message : error.stack;
}

/**
 * 引数で指定された処理（サインイン、一覧の取得、読んだ位置の取得）を行い、結果を終了コードにする。
 * @param {string[]} argv - スクリプト名より後ろの引数
 * @returns {Promise<number>} プロセスの終了コード。成功なら 0
 */
async function main(argv) {
    try {
        const options = readOptions(argv);
        if (options.command === 'login') {
            await runLogin(options, SIGN_IN_TIMEOUT_MS);
        } else if (options.command === 'fetch-reading') {
            await runReadingCommand(options, new Date());
        } else {
            await runFetch(options, new Date());
        }
        return 0;
    } catch (error) {
        // 最外層なので、どの例外もここで受けて、理由の表示と終了コードに変える
        console.error(`❌ ${describeFailure(error)}`);
        return error instanceof KindleFetchArgumentError ? EXIT_CODE_INVALID_ARGUMENTS : EXIT_CODE_FAILED;
    }
}

// 制限時間で打ち切ったときは、ブラウザの起動や終了が終わらないまま残っていて、待っていてもプロセスが終わらないので、ここで終わらせる。
// プロセスが終わるときに、ブラウザを起動する部品（Playwright）が、起動したブラウザも止める
process.exit(await main(process.argv.slice(2)));
