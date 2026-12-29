// 取得の途中でサインインが要ると分かったときに、利用者のサインインを待ってから、取得をやり直す
import { KindleSignInRequiredError } from './errors.mjs';

/**
 * 一覧を取得する。サインインが要ると分かったら、利用者がサインインを終えるのを待ってから、もう 1 度だけ取得する。
 * @template T
 * @param {function(): Promise<T>} fetchOnce - 一覧を 1 度取得する。サインインが要るときは KindleSignInRequiredError で拒否する
 * @param {function(): Promise<void>} waitForUserSignIn - ブラウザの画面を出し、利用者がサインインを終えるまで待つ。
 *     サインインが終わらなかったら、その理由を持つ例外で拒否する
 * @returns {Promise<T>} fetchOnce の結果
 * @throws {Error} fetchOnce がサインインのほかの理由で失敗したとき、waitForUserSignIn が失敗したとき、
 *     サインインの後の取得が失敗したとき。その例外をそのまま投げる
 */
async function fetchAfterSignInIfNeeded(fetchOnce, waitForUserSignIn) {
    try {
        return await fetchOnce();
    } catch (error) {
        if (!(error instanceof KindleSignInRequiredError)) {
            throw error;
        }
    }
    await waitForUserSignIn();
    return fetchOnce();
}

export { fetchAfterSignInIfNeeded };
