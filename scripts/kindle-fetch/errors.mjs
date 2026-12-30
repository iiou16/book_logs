// Kindle の本の一覧と読んだ位置の取得、知らせの送信の、失敗を表す例外

/**
 * Amazon にサインインしていない、サインインの期限が切れている、またはサインインをやり直そうとして終わらなかったことを表す。
 */
class KindleSignInRequiredError extends Error {
    /**
     * @param {string} message - 何が起きたかと、サインインし直す方法を含むメッセージ
     */
    constructor(message) {
        super(message);
        this.name = 'KindleSignInRequiredError';
    }
}

/**
 * Amazon の画面や応答を受け取れないか、読める形でないことを表す。
 */
class KindleResponseFormatError extends Error {
    /**
     * @param {string} message - どこがなぜ読めないかを含むメッセージ。記録と画面に届くので、応答の本文は含めない（どの本かを示す asin は含めてよい）
     * @param {{cause?: unknown}} [options] - 別の例外から変換したときに、元の例外を cause に渡す
     */
    constructor(message, options) {
        super(message, options);
        this.name = 'KindleResponseFormatError';
    }
}

/**
 * スクリプトの引数が正しくないことを表す。
 */
class KindleFetchArgumentError extends Error {
    /**
     * @param {string} message - どの引数がなぜ正しくないかを含むメッセージ
     * @param {{cause?: unknown}} [options] - 別の例外から変換したときに、元の例外を cause に渡す
     */
    constructor(message, options) {
        super(message, options);
        this.name = 'KindleFetchArgumentError';
    }
}

/**
 * Amazon が、決めた時間のうちに応答しなかったことを表す。
 */
class KindleRequestTimeoutError extends Error {
    /**
     * @param {string} message - どの問い合わせが、何秒待っても応答しなかったかを含むメッセージ
     */
    constructor(message) {
        super(message);
        this.name = 'KindleRequestTimeoutError';
    }
}

/**
 * 取得の全体が、決めた制限時間のうちに終わらなかったことを表す。
 */
class KindleFetchTimeLimitError extends Error {
    /**
     * @param {string} message - 制限時間が何秒だったかと、対処を含むメッセージ
     */
    constructor(message) {
        super(message);
        this.name = 'KindleFetchTimeLimitError';
    }
}

/**
 * 取得した一覧を、前の一覧と置き換えてはいけないことを表す。
 */
class KindleListRejectedError extends Error {
    /**
     * @param {string} message - なぜ置き換えないかと、置き換えたいときの方法を含むメッセージ
     */
    constructor(message) {
        super(message);
        this.name = 'KindleListRejectedError';
    }
}

/**
 * 取得に失敗し、さらに、その失敗を記録することもできなかったことを表す。
 */
class KindleFetchRecordError extends Error {
    /**
     * @param {string} message - 取得に失敗した理由と、記録を書けなかった理由の両方を含むメッセージ
     * @param {{cause?: unknown}} [options] - 取得に失敗したときの例外を cause に渡す
     */
    constructor(message, options) {
        super(message, options);
        this.name = 'KindleFetchRecordError';
    }
}

/**
 * ブラウザを起動できなかったことを表す。
 */
class KindleBrowserLaunchError extends Error {
    /**
     * @param {string} message - 起動できなかった理由と、対処を含むメッセージ
     * @param {{cause?: unknown}} [options] - ブラウザを起動する部品の例外を cause に渡す
     */
    constructor(message, options) {
        super(message, options);
        this.name = 'KindleBrowserLaunchError';
    }
}

/**
 * この PC の中の控えのフォルダと、保存先の写しを、そろえられなかったことを表す。
 */
class ReadingLogSyncError extends Error {
    /**
     * @param {string} message - 何ができなかったかを含むメッセージ
     * @param {{cause?: unknown}} [options] - 元になった例外
     */
    constructor(message, options) {
        super(message, options);
        this.name = 'ReadingLogSyncError';
    }
}

/**
 * 同じ名前の控えのファイルが、もうあることを表す。書いたファイルは書き換えない決まりなので、上書きしない。
 */
class ReadingLogFileExistsError extends Error {
    /**
     * @param {string} message - どのファイルが、もうあるかを含むメッセージ
     */
    constructor(message) {
        super(message);
        this.name = 'ReadingLogFileExistsError';
    }
}

/**
 * 読んだ位置を、1 冊も得られなかったことを表す（どの本も読めなかったか、「最近の順」に本がない）。
 */
class ReadingPositionsUnreadableError extends Error {
    /**
     * @param {string} message - 得られなかった理由を含むメッセージ
     */
    constructor(message) {
        super(message);
        this.name = 'ReadingPositionsUnreadableError';
    }
}

/**
 * Slack への知らせが届かなかったことを表す。
 */
class SlackNotificationError extends Error {
    /**
     * @param {string} message - 届かなかった理由。送り先の URL は、知っていれば誰でも投稿できる値なので、含めない
     */
    constructor(message) {
        super(message);
        this.name = 'SlackNotificationError';
    }
}

/** 画面を出すブラウザが、画面を出す先につながらなかったときに、ブラウザを起動する部品のメッセージに入る文言 */
const MISSING_DISPLAY_PATTERN = /XServer|X server|\$DISPLAY/;

/**
 * ブラウザを起動する部品の例外を、理由と対処が分かる例外に変える。
 * 部品のメッセージは、2 行目以降に起動の長い記録が付くので、1 行目だけを使う。
 * @param {unknown} error - ブラウザを起動する部品が投げた例外
 * @param {boolean} headless - 画面を出さずに起動しようとしたか
 * @returns {KindleBrowserLaunchError}
 */
function createBrowserLaunchError(error, headless) {
    const message = error instanceof Error ? error.message : String(error);
    if (!headless && MISSING_DISPLAY_PATTERN.test(message)) {
        return new KindleBrowserLaunchError(
            'ブラウザの画面を出せません。画面を出す仕組み（WSL なら WSLg）が動いていないか、画面を出す先（DISPLAY）が分かりません。'
            + 'WSL なら、Windows の側で「wsl --shutdown」を実行して WSL を起動し直してから、もう一度実行してください。'
            + 'サーバーを systemd のサービスとして動かしているときは、.env に DISPLAY を書いて、サービスを起動し直してください',
            { cause: error }
        );
    }
    return new KindleBrowserLaunchError(
        `ブラウザを起動できません（${message.split('\n')[0]}）。「npx playwright install chromium」を実行したかと、`
        + '同じプロファイルをほかのブラウザが使っていないか（login の最中や、ほかの取得の途中ではないか）を確かめてください',
        { cause: error }
    );
}

/**
 * Node.js のファイル操作の失敗（ENOENT、EACCES など）かを返す。知らせに変えてよい失敗と、想定していない例外を見分けるのに使う。
 * @param {unknown} error
 * @returns {boolean} 文字列の code を持つ例外なら true
 */
function isFileOperationError(error) {
    return typeof error?.code === 'string';
}

export {
    KindleSignInRequiredError, KindleResponseFormatError, KindleFetchArgumentError, KindleRequestTimeoutError,
    KindleFetchTimeLimitError, KindleListRejectedError, KindleFetchRecordError, KindleBrowserLaunchError, createBrowserLaunchError,
    ReadingLogFileExistsError, ReadingPositionsUnreadableError, SlackNotificationError, ReadingLogSyncError, isFileOperationError
};
