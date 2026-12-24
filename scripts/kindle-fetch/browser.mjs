// サインインの情報を持つブラウザの起動
import fs from 'node:fs';
import { chromium } from '@playwright/test';
import { createBrowserLaunchError } from './errors.mjs';

/** プロファイルのフォルダの権限。サインインの情報が入るので、本人だけが読めるようにする */
const PROFILE_DIR_MODE = 0o700;

/**
 * プロファイルを使ってブラウザを起動し、ページを渡して処理を行い、終わったら閉じる。
 * @template T
 * @param {{profileDir: string, headless: boolean}} launch - profileDir は、サインインの情報を保つフォルダ。なければ作る。
 *     すでにあっても、本人だけが読める権限に変える。
 *     headless が false なら、ブラウザの画面を出す
 * @param {function(import('@playwright/test').Page): Promise<T>} usePage - ページを使う処理
 * @returns {Promise<T>} usePage の結果
 * @throws {import('./errors.mjs').KindleBrowserLaunchError} ブラウザを起動できないとき
 *     （Chromium を入れていない、プロファイルをほかのブラウザが使っている、画面を出せない、など）
 * @throws {Error} usePage が失敗したとき。その例外をそのまま投げる。
 *     usePage が失敗した後でブラウザを閉じられなかったときも、usePage の例外を投げる
 */
async function withBrowserPage({ profileDir, headless }, usePage) {
    fs.mkdirSync(profileDir, { recursive: true });
    fs.chmodSync(profileDir, PROFILE_DIR_MODE);
    // 画面を出すときも出さないときも、同じ Chromium を使う。サインインしたときと同じブラウザで取得するためである
    let context;
    try {
        context = await chromium.launchPersistentContext(profileDir, { channel: 'chromium', headless });
    } catch (error) {
        // 起動の失敗は、どの種類でも、ブラウザを起動する部品の例外をここで自分たちの例外に変える
        throw createBrowserLaunchError(error, headless);
    }
    let result;
    try {
        const page = context.pages()[0] ?? await context.newPage();
        result = await usePage(page);
    } catch (error) {
        // 閉じる失敗を投げると、取得に失敗した本当の理由が消えるので、閉じる失敗は表示だけにして、元の例外を投げる
        await context.close().catch(closeError => {
            console.error(`⚠️ ブラウザを閉じられませんでした: ${closeError instanceof Error ? closeError.message : String(closeError)}`);
        });
        throw error;
    }
    await context.close();
    return result;
}

export { withBrowserPage };
