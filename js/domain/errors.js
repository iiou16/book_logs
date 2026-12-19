// ドメインの状態の異常を表す例外

/**
 * 本 1 冊のデータが、本として扱える形でないことを表す。
 */
class InvalidBookRecordError extends Error {
    /**
     * @param {string} message - どの本の、どの項目が、なぜ不正かを含むメッセージ
     * @param {{cause?: unknown}} [options] - 別の例外から変換したときに、元の例外を cause に渡す
     */
    constructor(message, options) {
        super(message, options);
        this.name = 'InvalidBookRecordError';
    }
}

/**
 * 蔵書ファイル（library.json）の中身が、決められた形でないことを表す。
 */
class InvalidLibraryFileError extends Error {
    /**
     * @param {string} message - どの項目が、なぜ不正かを含むメッセージ
     * @param {{cause?: unknown}} [options] - 別の例外から変換したときに、元の例外を cause に渡す
     */
    constructor(message, options) {
        super(message, options);
        this.name = 'InvalidLibraryFileError';
    }
}

export { InvalidBookRecordError, InvalidLibraryFileError };
