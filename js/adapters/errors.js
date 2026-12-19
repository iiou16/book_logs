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

export { CorruptStoredDataError, StoredDataWriteError, DataFileReadError };
