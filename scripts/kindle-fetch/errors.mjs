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

export {
    KindleSignInRequiredError, KindleResponseFormatError, KindleFetchArgumentError, KindleRequestTimeoutError,
    KindleListRejectedError, KindleFetchRecordError
};
