// Amazon の「データをリクエスト」のファイルの取り込みの、失敗を表す例外

/**
 * エクスポートのファイルがないか、読める形でないことを表す。
 */
class KindleExportFormatError extends Error {
    /**
     * @param {string} message - どのファイルの、どこが、なぜ読めないかを含むメッセージ
     * @param {{cause?: unknown}} [options] - 別の例外から変換したときに、元の例外を cause に渡す
     */
    constructor(message, options) {
        super(message, options);
        this.name = 'KindleExportFormatError';
    }
}

/**
 * 取り込みのスクリプトの引数が正しくないことを表す。
 */
class KindleImportArgumentError extends Error {
    /**
     * @param {string} message - どの引数がなぜ正しくないかを含むメッセージ
     */
    constructor(message) {
        super(message);
        this.name = 'KindleImportArgumentError';
    }
}

/**
 * 控えのフォルダに、前に取り込んだ記録で、読める形でないものがあることを表す。
 */
class UnreadableSessionImportError extends Error {
    /**
     * @param {string} message - どのファイルが、なぜ読めないかと、どうすればよいかを含むメッセージ
     * @param {{cause?: unknown}} [options] - 別の例外から変換したときに、元の例外を cause に渡す
     */
    constructor(message, options) {
        super(message, options);
        this.name = 'UnreadableSessionImportError';
    }
}

export { KindleExportFormatError, KindleImportArgumentError, UnreadableSessionImportError };
