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
 * ブラウザへの保存に失敗したことを表す。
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

export {
    CorruptStoredDataError, StoredDataWriteError, DataFileReadError, KindleFileFormatError, GoogleBooksRequestError
};
