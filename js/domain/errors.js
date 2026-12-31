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
 * ブラウザに残っているデータが、蔵書とユーザーデータの両方をそろえていないことを表す。
 * そろっていないデータで保存先を置き換えると、足りないほうが失われるので、置き換えを断るときに投げる。
 */
class IncompleteLegacyDataError extends Error {
    /**
     * @param {string} message - 何が残っていないかを含むメッセージ
     */
    constructor(message) {
        super(message);
        this.name = 'IncompleteLegacyDataError';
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

/**
 * 指定した ID の本が、蔵書にないことを表す。
 */
class BookNotFoundError extends Error {
    /**
     * @param {string} message - どの ID の本がないかを含むメッセージ
     * @param {{cause?: unknown}} [options] - 別の例外から変換したときに、元の例外を cause に渡す
     */
    constructor(message, options) {
        super(message, options);
        this.name = 'BookNotFoundError';
    }
}

/**
 * 同じ ID の本が、すでに蔵書にあることを表す。
 */
class DuplicateBookError extends Error {
    /**
     * @param {string} message - どの ID が重なったかを含むメッセージ
     * @param {{cause?: unknown}} [options] - 別の例外から変換したときに、元の例外を cause に渡す
     */
    constructor(message, options) {
        super(message, options);
        this.name = 'DuplicateBookError';
    }
}

/**
 * 指定した ID の本棚がないことを表す。
 */
class BookshelfNotFoundError extends Error {
    /**
     * @param {string} message - どの ID の本棚がないかを含むメッセージ
     * @param {{cause?: unknown}} [options] - 別の例外から変換したときに、元の例外を cause に渡す
     */
    constructor(message, options) {
        super(message, options);
        this.name = 'BookshelfNotFoundError';
    }
}

/**
 * ユーザーデータ（本棚・メモ・並び順）が、決められた形でないことを表す。
 */
class InvalidUserDataError extends Error {
    /**
     * @param {string} message - どの項目が、なぜ不正かを含むメッセージ
     * @param {{cause?: unknown}} [options] - 別の例外から変換したときに、元の例外を cause に渡す
     */
    constructor(message, options) {
        super(message, options);
        this.name = 'InvalidUserDataError';
    }
}

/**
 * 表示の設定の値が、取りうる値でないことを表す。
 */
class InvalidSettingsError extends Error {
    /**
     * @param {string} message - どの項目の、どの値が、なぜ不正かを含むメッセージ
     * @param {{cause?: unknown}} [options] - 別の例外から変換したときに、元の例外を cause に渡す
     */
    constructor(message, options) {
        super(message, options);
        this.name = 'InvalidSettingsError';
    }
}

/**
 * 指定した ID のシリーズが、今の蔵書から判定したシリーズにないことを表す。
 */
class SeriesNotFoundError extends Error {
    /**
     * @param {string} message - どの ID のシリーズがないかを含むメッセージ
     */
    constructor(message) {
        super(message);
        this.name = 'SeriesNotFoundError';
    }
}

/**
 * Kindle の本の一覧を取得した結果の記録（kindle-fetch-status.json）が、決められた形でないことを表す。
 */
class InvalidKindleFetchStatusError extends Error {
    /**
     * @param {string} message - どの項目が、なぜ不正かを含むメッセージ
     */
    constructor(message) {
        super(message);
        this.name = 'InvalidKindleFetchStatusError';
    }
}

/**
 * 指定した ID の、本を本棚へ振り分ける決まりがないことを表す。
 */
class BookshelfRuleNotFoundError extends Error {
    /**
     * @param {string} message - どの ID の決まりがないかを含むメッセージ
     */
    constructor(message) {
        super(message);
        this.name = 'BookshelfRuleNotFoundError';
    }
}

/**
 * 同じ ID の、本を本棚へ振り分ける決まりが、すでにあることを表す。
 */
class DuplicateBookshelfRuleError extends Error {
    /**
     * @param {string} message - どの ID が重なったかを含むメッセージ
     */
    constructor(message) {
        super(message);
        this.name = 'DuplicateBookshelfRuleError';
    }
}

/**
 * 本を本棚へ振り分ける決まりが、決められた形でないことを表す。
 */
class InvalidBookshelfRuleError extends Error {
    /**
     * @param {string} message - 決まりのどの項目が、なぜ不正かを含むメッセージ
     */
    constructor(message) {
        super(message);
        this.name = 'InvalidBookshelfRuleError';
    }
}

/**
 * 控えのフォルダのファイル（読んだ位置の控え、取得の後の記録、読書のセッションの記録）が、決められた形でないことを表す。
 */
class InvalidReadingLogFileError extends Error {
    /**
     * @param {string} message - どのファイルの、どの項目が、なぜ不正かを含むメッセージ
     */
    constructor(message) {
        super(message);
        this.name = 'InvalidReadingLogFileError';
    }
}

/**
 * 読んだ位置を取得した結果の記録（reading-fetch-status.json）が、決められた形でないことを表す。
 */
class InvalidReadingFetchStatusError extends Error {
    /**
     * @param {string} message - どの項目が、なぜ不正かを含むメッセージ
     */
    constructor(message) {
        super(message);
        this.name = 'InvalidReadingFetchStatusError';
    }
}

/**
 * 取得の失敗の知らせの控え（reading-fetch-notify-state.json）が、決められた形でないことを表す。
 */
class InvalidReadingFetchNotifyStateError extends Error {
    /**
     * @param {string} message - どの項目が、なぜ不正かを含むメッセージ
     */
    constructor(message) {
        super(message);
        this.name = 'InvalidReadingFetchNotifyStateError';
    }
}

/**
 * 読書の履歴の、手での直しが、決められた形でないことを表す。
 */
class InvalidReadingCorrectionError extends Error {
    /**
     * @param {string} message - どの履歴への直しの、どの項目が、なぜ不正かを含むメッセージ
     */
    constructor(message) {
        super(message);
        this.name = 'InvalidReadingCorrectionError';
    }
}

/**
 * 読んだ日付として、その履歴の日付には選べない日付（控えからの履歴では、期間にかからない日付）を選んだことを表す。
 */
class ReadingDayOutOfPeriodError extends Error {
    /**
     * @param {string} message - 選んだ日付と、選べる期間を含むメッセージ
     */
    constructor(message) {
        super(message);
        this.name = 'ReadingDayOutOfPeriodError';
    }
}

export {
    InvalidReadingCorrectionError,
    ReadingDayOutOfPeriodError,
    InvalidBookRecordError,
    IncompleteLegacyDataError,
    InvalidLibraryFileError,
    BookNotFoundError,
    DuplicateBookError,
    BookshelfNotFoundError,
    SeriesNotFoundError,
    InvalidUserDataError,
    InvalidSettingsError,
    InvalidKindleFetchStatusError,
    InvalidBookshelfRuleError,
    BookshelfRuleNotFoundError,
    DuplicateBookshelfRuleError,
    InvalidReadingLogFileError,
    InvalidReadingFetchStatusError,
    InvalidReadingFetchNotifyStateError
};
