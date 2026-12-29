// 保存先やファイルとのやり取りの失敗を表す例外

/**
 * ブラウザに保存されているデータが、読める形でないことを表す。
 */
class CorruptStoredDataError extends Error {
    /**
     * @param {string} message - どのデータが、なぜ読めないかを含むメッセージ
     * @param {{cause?: unknown}} [options] - 別の例外から変換したときに、元の例外を cause に渡す
     */
    constructor(message, options) {
        super(message, options);
        this.name = 'CorruptStoredDataError';
    }
}

/**
 * サーバーのデータベースからの読み込みに失敗したことを表す。サーバーに届かない、サーバーが失敗を返した、応答が読める形でない、のいずれか。
 */
class StoredDataReadError extends Error {
    /**
     * @param {string} message - どのデータの読み込みに、なぜ失敗したかを含むメッセージ
     * @param {{cause?: unknown}} [options] - 別の例外から変換したときに、元の例外を cause に渡す
     */
    constructor(message, options) {
        super(message, options);
        this.name = 'StoredDataReadError';
    }
}

/**
 * データの保存に失敗したことを表す。サーバーのデータベースへの保存と、ブラウザへの書き込みの、どちらの失敗も表す。
 */
class StoredDataWriteError extends Error {
    /**
     * @param {string} message - どのデータの保存に、なぜ失敗したかを含むメッセージ
     * @param {{cause?: unknown}} [options] - 別の例外から変換したときに、元の例外を cause に渡す
     */
    constructor(message, options) {
        super(message, options);
        this.name = 'StoredDataWriteError';
    }
}

/**
 * サーバーの API への要求が失敗したことを表す。サーバーに届かない、サーバーが失敗を返した、応答が JSON でない、のいずれか。
 * アダプターの中で受けて、読み込みか保存の失敗を表す例外に変える。
 */
class ServerRequestError extends Error {
    /**
     * @param {string} message - どの要求が、なぜ失敗したかを含むメッセージ
     * @param {{code: string|null, cause?: unknown}} options - code は、サーバーが返した失敗の種類。
     *     サーバーの応答を読めなかったときは null。別の例外から変換したときは、元の例外を cause に渡す
     */
    constructor(message, { code, cause }) {
        super(message, { cause });
        this.name = 'ServerRequestError';
        this.code = code;
    }
}

/**
 * data/ 以下のファイルを取得できない、または中身を読めないことを表す。
 */
class DataFileReadError extends Error {
    /**
     * @param {string} message - どのファイルを、なぜ読めないかを含むメッセージ
     * @param {{cause?: unknown}} [options] - 別の例外から変換したときに、元の例外を cause に渡す
     */
    constructor(message, options) {
        super(message, options);
        this.name = 'DataFileReadError';
    }
}

/**
 * 取り込もうとしたファイルが、Kindle の本の一覧として読めないことを表す。ファイルを開けない場合も含む。
 */
class KindleFileFormatError extends Error {
    /**
     * @param {string} message - どこがなぜ読めないかを含むメッセージ
     * @param {{cause?: unknown}} [options] - 別の例外から変換したときに、元の例外を cause に渡す
     */
    constructor(message, options) {
        super(message, options);
        this.name = 'KindleFileFormatError';
    }
}

/**
 * Google Books への問い合わせに失敗したことを表す。通信できない、サーバーが失敗を返した、答えの形が違う、のいずれか。
 */
class GoogleBooksRequestError extends Error {
    /**
     * @param {string} message - 何を問い合わせて、なぜ失敗したかを含むメッセージ
     * @param {{cause?: unknown}} [options] - 別の例外から変換したときに、元の例外を cause に渡す
     */
    constructor(message, options) {
        super(message, options);
        this.name = 'GoogleBooksRequestError';
    }
}

/**
 * サーバーから、Kindle の本の一覧の取得の結果を受け取れなかったことを表す。サーバーに届かない、サーバーが取得を断った、
 * 取得のスクリプトを起動できなかった、応答を受け取れないか読める形でない、のいずれか。
 * サーバーが取得を終えて、失敗と返したときは含まない。応答を受け取れなかったときは、サーバーの側で取得が始まっていることもある。
 */
class KindleFetchRequestError extends Error {
    /**
     * @param {string} message - なぜ取得させられなかったかを含むメッセージ。利用者にそのまま見せる
     * @param {{cause?: unknown}} [options] - 別の例外から変換したときに、元の例外を cause に渡す
     */
    constructor(message, options) {
        super(message, options);
        this.name = 'KindleFetchRequestError';
    }
}

export {
    CorruptStoredDataError, StoredDataReadError, StoredDataWriteError, ServerRequestError, DataFileReadError,
    KindleFileFormatError, GoogleBooksRequestError, KindleFetchRequestError
};
