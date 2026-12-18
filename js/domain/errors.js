// ドメインの状態の異常を表す例外

/**
 * 本 1 冊のデータが、本として扱える形でないことを表す。
 */
class InvalidBookRecordError extends Error {
    /**
     * @param {string} message - どの本の、どの項目が、なぜ不正かを含むメッセージ
     */
    constructor(message) {
        super(message);
        this.name = 'InvalidBookRecordError';
    }
}

/**
 * 蔵書ファイル（library.json）の中身が、決められた形でないことを表す。
 */
class InvalidLibraryFileError extends Error {
    /**
     * @param {string} message - どの項目が、なぜ不正かを含むメッセージ
     */
    constructor(message) {
        super(message);
        this.name = 'InvalidLibraryFileError';
    }
}

export { InvalidBookRecordError, InvalidLibraryFileError };
