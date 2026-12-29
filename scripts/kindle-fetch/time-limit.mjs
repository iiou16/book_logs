// 終わらないかもしれない処理に、制限時間を付ける

/**
 * 処理を始め、制限時間のうちに終わればその結果を返し、終わらなければ、待つのをやめて失敗にする。
 *
 * 制限時間を過ぎても、始めた処理そのものは止めない（止める手段がない）。止めるのは、呼び出した側の役目である。
 *
 * @template T
 * @param {function(): Promise<T>} run - 制限時間を付ける処理
 * @param {number} limitMs - 制限時間（ミリ秒）。0 より大きく、2147483647 以下の数。
 *     これを超えると、Node.js のタイマーが待ち時間を 1 ミリ秒に置き換えるので、すぐに制限時間を過ぎたことになる
 * @param {function(): Error} createTimeLimitError - 制限時間を過ぎたときに投げる例外を作る関数
 * @returns {Promise<T>} run の結果
 * @throws {Error} run が制限時間のうちに失敗したときは、その例外をそのまま投げる。
 *     制限時間を過ぎたときは、createTimeLimitError が作った例外を投げる
 */
async function withTimeLimit(run, limitMs, createTimeLimitError) {
    let timer;
    const timeLimit = new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(createTimeLimitError()), limitMs);
    });
    try {
        return await Promise.race([run(), timeLimit]);
    } finally {
        clearTimeout(timer);
    }
}

export { withTimeLimit };
