// Kindle の本の一覧を取得するスクリプトの、失敗を表す例外

/**
 * Amazon にサインインしていない、またはサインインの期限が切れていることを表す。
 */
class KindleSignInRequiredError extends Error {
    /**
     * @param {string} message - どこで分かったかと、サインインし直す方法を含むメッセージ
     */
    constructor(message) {
        super(message);
        this.name = 'KindleSignInRequiredError';
    }
}

/**
 * Amazon の画面や応答が、本の一覧として読める形でないことを表す。
 */
class KindleResponseFormatError extends Error {
    /**
     * @param {string} message - どこがなぜ読めないかを含むメッセージ。応答の中身そのものは含めない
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

export { KindleSignInRequiredError, KindleResponseFormatError, KindleFetchArgumentError };
