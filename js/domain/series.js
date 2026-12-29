// Series Manager - 漫画シリーズ検出・グループ化
// book_logs の漫画シリーズをまとめて表示するためのロジック

/**
 * @typedef {Object} SeriesInfo
 * @property {string} seriesId - シリーズ識別子
 * @property {string} seriesName - シリーズ名（巻数除去後）
 * @property {string} authors - 著者名
 * @property {Array<{book: Object, volumeNumber: number|null}>} volumes - 巻情報リスト。巻数の小さい順。
 *     巻数のない巻は後ろに並ぶ
 * @property {number} totalVolumes - 総巻数
 */

/**
 * 自動判定の代わりに使う、手動で設定した 1 冊分のシリーズ情報。次のどちらかの形をとる。
 *
 * - シリーズに入れる: `{ seriesName, volumeNumber }`
 *   - seriesName: シリーズ名。空白・記号だけの名前は不可
 *   - volumeNumber: 巻数。0 以上の整数
 * - シリーズにしない: `{ excluded: true }`（タイトルからの自動判定でもシリーズに入れない）
 *
 * @typedef {{seriesName: string, volumeNumber: number}|{excluded: true}} SeriesOverride
 */

/**
 * 「シリーズにまとめる」画面で、シリーズに入れると選んだ 1 冊。
 * @typedef {Object} CheckedSeriesVolume
 * @property {string} bookId - 本の bookId
 * @property {string} title - 本のタイトル。エラーメッセージでどの本かを示すのに使う
 * @property {string} volumeInput - 入力された巻数。全角数字も可
 */

/**
 * 手動のシリーズ設定（入力値・保存済みデータ）が不正であることを表す。
 */
class InvalidSeriesOverrideError extends Error {
    constructor(message) {
        super(message);
        this.name = 'InvalidSeriesOverrideError';
    }
}

class SeriesManager {
    constructor() {
        // キャッシュ
        this.seriesGroups = [];
        this.bookToSeriesMap = new Map();
        this.cacheValid = false;
    }

    /**
     * 蔵書からシリーズを検出・グループ化
     *
     * 手動のシリーズ設定がある本は、タイトルからの自動判定よりその設定を優先する
     * （「シリーズにしない」設定の本はどのシリーズにも入れない）。
     * 手動の設定でも自動判定と同じくシリーズ名を正規化して比べるので、
     * 自動判定されたシリーズと同じ名前を設定すれば、そのシリーズに加わる。
     * 判定結果はキャッシュするため、本や手動の設定を変えたら clearCache() してから呼ぶ。
     *
     * @param {Object[]} books - 蔵書リスト
     * @param {Object<string, SeriesOverride>} seriesOverrides - bookId をキーにした手動のシリーズ設定。
     *     蔵書に無い bookId の設定は無視する
     * @returns {{seriesGroups: SeriesInfo[], bookToSeriesMap: Map<string, string>}}
     * @throws {InvalidSeriesOverrideError} seriesOverrides がオブジェクトでない、
     *     または不正な設定を含む場合（蔵書に無い bookId の設定も確かめる）
     */
    detectAndGroupSeries(books, seriesOverrides) {
        this.assertValidSeriesOverrides(seriesOverrides);

        if (this.cacheValid && this.seriesGroups.length > 0) {
            return {
                seriesGroups: this.seriesGroups,
                bookToSeriesMap: this.bookToSeriesMap
            };
        }

        // シリーズ候補をグループ化
        const seriesMap = new Map(); // seriesId -> volumes[]

        books.forEach(book => {
            const candidate = this.findSeriesCandidateOrNull(book, seriesOverrides);
            if (candidate === null) {
                return;
            }
            const { seriesName, volumeNumber } = candidate;

            const seriesId = this.generateSeriesId(seriesName, book.authors);

            if (!seriesMap.has(seriesId)) {
                seriesMap.set(seriesId, {
                    seriesId,
                    seriesName,
                    authors: book.authors,
                    volumes: []
                });
            }

            seriesMap.get(seriesId).volumes.push({
                book,
                volumeNumber
            });
        });

        // 2冊以上のものだけをシリーズとして扱う
        this.seriesGroups = [];
        this.bookToSeriesMap = new Map();

        seriesMap.forEach((seriesData, seriesId) => {
            if (seriesData.volumes.length >= 2) {
                // 巻数順にソート
                seriesData.volumes.sort((a, b) => {
                    if (a.volumeNumber === null) return 1;
                    if (b.volumeNumber === null) return -1;
                    return a.volumeNumber - b.volumeNumber;
                });

                const seriesInfo = {
                    seriesId,
                    seriesName: seriesData.seriesName,
                    authors: seriesData.authors,
                    volumes: seriesData.volumes,
                    totalVolumes: seriesData.volumes.length
                };

                this.seriesGroups.push(seriesInfo);

                // 各本からシリーズへのマッピングを作成
                seriesData.volumes.forEach(({ book }) => {
                    this.bookToSeriesMap.set(book.bookId, seriesId);
                });
            }
        });

        this.cacheValid = true;

        return {
            seriesGroups: this.seriesGroups,
            bookToSeriesMap: this.bookToSeriesMap
        };
    }

    /**
     * 1 冊の本が属するシリーズの候補（シリーズ名と巻数）を求める。
     *
     * 手動の設定があればそれを使い、無ければタイトルから自動判定する。
     *
     * @param {Object} book - 蔵書の本
     * @param {Object<string, SeriesOverride>} seriesOverrides - bookId をキーにした手動のシリーズ設定。
     *     assertValidSeriesOverrides で確かめ済みであること
     * @returns {{seriesName: string, volumeNumber: number}|null} シリーズ候補にならない場合は null。
     *     「シリーズにしない」設定の本、または手動の設定が無く、タイトル・著者が無いか巻数を読み取れない本
     */
    findSeriesCandidateOrNull(book, seriesOverrides) {
        if (Object.hasOwn(seriesOverrides, book.bookId)) {
            const override = seriesOverrides[book.bookId];
            if (override.excluded === true) {
                return null;
            }
            return { seriesName: override.seriesName, volumeNumber: override.volumeNumber };
        }

        if (!book.title || !book.authors) {
            return null;
        }
        const { volumeNumber, normalizedTitle } = this.extractVolumeNumber(book.title);
        if (volumeNumber === null) {
            return null;
        }
        return { seriesName: normalizedTitle, volumeNumber };
    }

    /**
     * 「シリーズにまとめる」画面での選択から、書き換える手動のシリーズ設定を作る。
     *
     * 選んだ本はそのシリーズに入れる設定、外した本は「シリーズにしない」設定にする。
     * 戻り値を今の手動の設定に上書きでマージして使う（ここに無い本の設定は変えない）。
     *
     * @param {Object} request - 画面での選択
     * @param {string} request.seriesName - 入力されたシリーズ名。前後の空白はこの関数で除く。
     *     シリーズに入れる本が無い（外すだけの）場合は使わない
     * @param {CheckedSeriesVolume[]} request.checkedVolumes - シリーズに入れる本
     * @param {string[]} request.removedBookIds - シリーズから外す本の bookId。checkedVolumes と重ならないこと
     * @returns {Object<string, SeriesOverride>} bookId をキーにした、書き換える手動のシリーズ設定
     * @throws {InvalidSeriesOverrideError} シリーズに入れる本があるのにシリーズ名が空・記号だけの場合、
     *     または巻数が 0 以上の整数でない本がある場合（そうした本のタイトルをすべてメッセージに含める）
     * @throws {Error} checkedVolumes と removedBookIds に同じ本がある場合（呼び出し側の誤り）
     *
     * @example
     * planSeriesAssignment({
     *     seriesName: '冒険譚',
     *     checkedVolumes: [{ bookId: 'B1', title: '冒険譚 外伝', volumeInput: '９' }],
     *     removedBookIds: ['B2']
     * });
     * // => { B1: { seriesName: '冒険譚', volumeNumber: 9 }, B2: { excluded: true } }
     */
    planSeriesAssignment({ seriesName, checkedVolumes, removedBookIds }) {
        const checkedBookIds = new Set(checkedVolumes.map(({ bookId }) => bookId));
        const conflictingBookIds = removedBookIds.filter(bookId => checkedBookIds.has(bookId));
        if (conflictingBookIds.length > 0) {
            throw new Error(`シリーズに入れる本と外す本が重なっています: ${conflictingBookIds.join(', ')}`);
        }

        const trimmedSeriesName = seriesName.trim();
        if (checkedVolumes.length > 0 && this.normalizeForId(trimmedSeriesName) === '') {
            throw new InvalidSeriesOverrideError('シリーズ名を入力してください（空白や記号だけの名前は使えません）');
        }

        const invalidTitles = checkedVolumes
            .filter(({ volumeInput }) => this.parseVolumeInputOrNull(volumeInput) === null)
            .map(({ title }) => title);
        if (invalidTitles.length > 0) {
            throw new InvalidSeriesOverrideError(
                `巻数を 0 以上の整数で入力してください: ${invalidTitles.join('、')}`
            );
        }

        const changes = {};
        checkedVolumes.forEach(({ bookId, volumeInput }) => {
            changes[bookId] = {
                seriesName: trimmedSeriesName,
                volumeNumber: this.parseVolumeInputOrNull(volumeInput)
            };
        });
        removedBookIds.forEach(bookId => {
            changes[bookId] = { excluded: true };
        });
        return changes;
    }

    /**
     * 巻数欄に入力された文字列を巻数として読み取る。
     *
     * @param {string} volumeInput - 入力された巻数。全角数字も可
     * @returns {number|null} 0 以上の整数として読めなければ null（空欄・小数・負の数・数字以外を含む場合）
     */
    parseVolumeInputOrNull(volumeInput) {
        const normalizedInput = this.normalizeString(volumeInput);
        return /^\d+$/.test(normalizedInput) ? parseInt(normalizedInput, 10) : null;
    }

    /**
     * bookId をキーにした手動のシリーズ設定全体が、正しい形かを確かめる。
     *
     * 読み込んだデータを使ったり保存したりする前に呼ぶ。
     *
     * @param {*} seriesOverrides - 確かめる値。bookId をキー、SeriesOverride を値にしたオブジェクトであること
     * @throws {InvalidSeriesOverrideError} オブジェクトでない（null・配列を含む）、
     *     または不正な設定を含む場合。メッセージに不正だった bookId を含める
     */
    assertValidSeriesOverrides(seriesOverrides) {
        if (seriesOverrides === null || typeof seriesOverrides !== 'object' || Array.isArray(seriesOverrides)) {
            throw new InvalidSeriesOverrideError(
                `手動のシリーズ設定（seriesOverrides）がオブジェクトではありません: ${JSON.stringify(seriesOverrides)}`
            );
        }
        Object.entries(seriesOverrides).forEach(([bookId, override]) => {
            this.assertValidSeriesOverride(bookId, override);
        });
    }

    /**
     * 1 冊分の手動のシリーズ設定が正しい形かを確かめる。
     *
     * @param {string} bookId - 設定の対象の本。エラーメッセージでどの本の設定かを示すのに使う
     * @param {*} override - 確かめる値
     * @throws {InvalidSeriesOverrideError} 正しい形でない場合（どちらの形でも、余分なキーがあれば不正とする）
     */
    assertValidSeriesOverride(bookId, override) {
        const subject = `本 ${bookId} の手動のシリーズ設定`;
        if (override === null || typeof override !== 'object' || Array.isArray(override)) {
            throw new InvalidSeriesOverrideError(`${subject}がオブジェクトではありません: ${JSON.stringify(override)}`);
        }
        const keys = Object.keys(override);
        if (Object.hasOwn(override, 'excluded')) {
            if (override.excluded !== true || keys.length !== 1) {
                throw new InvalidSeriesOverrideError(
                    `${subject}は「シリーズにしない」なら { "excluded": true } だけにしてください: ${JSON.stringify(override)}`
                );
            }
            return;
        }
        const unknownKeys = keys.filter(key => key !== 'seriesName' && key !== 'volumeNumber');
        if (unknownKeys.length > 0) {
            throw new InvalidSeriesOverrideError(
                `${subject}に使えないキーがあります（seriesName と volumeNumber だけにしてください）: ${JSON.stringify(override)}`
            );
        }
        if (typeof override.seriesName !== 'string' || this.normalizeForId(override.seriesName) === '') {
            throw new InvalidSeriesOverrideError(
                `${subject}のシリーズ名が空、または記号だけです: ${JSON.stringify(override.seriesName)}`
            );
        }
        if (!Number.isInteger(override.volumeNumber) || override.volumeNumber < 0) {
            throw new InvalidSeriesOverrideError(
                `${subject}の巻数が 0 以上の整数ではありません: ${JSON.stringify(override.volumeNumber)}`
            );
        }
    }

    /**
     * 文字列を包括的に正規化（全角→半角、記号統一など）
     * @param {string} str - 正規化対象文字列
     * @returns {string}
     */
    normalizeString(str) {
        if (!str) return '';

        return str
            // 全角英数字を半角に
            .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (s) => {
                return String.fromCharCode(s.charCodeAt(0) - 0xFEE0);
            })
            // 全角括弧を半角に
            .replace(/（/g, '(')
            .replace(/）/g, ')')
            .replace(/【/g, '[')
            .replace(/】/g, ']')
            .replace(/「/g, '[')
            .replace(/」/g, ']')
            // 全角スペースを半角に
            .replace(/　/g, ' ')
            // 全角コロン・セミコロンを半角に
            .replace(/：/g, ':')
            .replace(/；/g, ';')
            // 各種ダッシュ・ハイフンを統一
            .replace(/[－―─ー−]/g, '-')
            // 各種チルダを統一
            .replace(/[～〜]/g, '~')
            // 全角記号を半角に
            .replace(/！/g, '!')
            .replace(/？/g, '?')
            .replace(/＆/g, '&')
            .replace(/＊/g, '*')
            .replace(/＋/g, '+')
            .replace(/，/g, ',')
            .replace(/．/g, '.')
            // 連続スペースを単一に
            .replace(/\s+/g, ' ')
            .trim();
    }

    /**
     * タイトルから巻数を抽出
     * @param {string} title - 本のタイトル
     * @returns {{volumeNumber: number|null, normalizedTitle: string}}
     */
    extractVolumeNumber(title) {
        if (!title) {
            return { volumeNumber: null, normalizedTitle: '' };
        }

        // 包括的に正規化（全角→半角など）
        let normalizedTitle = this.normalizeString(title);

        // 巻数パターン（優先度順、正規化後なので半角のみで対応）
        const patterns = [
            // 「第〇巻」「〇巻」パターン
            /^(.+?)\s*\(?第?(\d+)巻\)?\s*$/,
            /^(.+?)\s+第?(\d+)巻\s*.*$/,
            /^(.+?)\s*第(\d+)巻\s*$/,
            // 「第〇話」パターン（話数範囲も対応）
            /^(.+?)\s+第(\d+)話.+$/,
            // 「Vol.〇」「VOL〇」パターン
            /^(.+?)\s*\(?Vol\.?\s*(\d+)\)?\s*$/i,
            // 「分冊版〇」パターン
            /^(.+?)\s+分冊版(\d+)\s*$/,
            // コロン区切りパターン「タイトル : 27 [...]」
            /^(.+?)\s*:\s*(\d+)\s+.+$/,
            // 括弧付き数字の後にレーベルがある場合「タイトル(1) (レーベル)」
            /^(.+?)\((\d+)\)\s+\(.+\)\s*$/,
            // 括弧付き数字の後に副題がある場合「タイトル(11) 副題」
            /^(.+?)\((\d+)\)\s+.+$/,
            // 括弧付き数字の直後に副題がある場合（スペースなし）「タイトル(8)副題」
            /^(.+?)\((\d+)\)\S.+$/,
            // タイトル直後の数字＋スペース＋副題＋レーベル「大長編ドラえもん8 副題 (レーベル)」
            /^(.+?[^\d\s])(\d+)\s+.+\s*\(.+\)\s*$/,
            // 末尾の数字（括弧あり）「タイトル(1)」
            /^(.+?)\s*\((\d+)\)\s*$/,
            // 数字の後に括弧付き副題がある場合「タイトル 17 (副題)」
            /^(.+?)\s+(\d+)\s*\(.+\)\s*$/,
            // 末尾の数字（スペース区切り）「タイトル 1」
            /^(.+?)\s+(\d+)\s*$/,
            // 括弧の直後に数字「タイトル(副題)2」
            /^(.+?\))(\d+)$/,
            // 「上」「中」「下」パターン
            /^(.+?)\s*\(?(上|中|下)\)?\s*$/,
            // 漢数字＋「ノ巻」「の巻」パターン「タイトル 一ノ巻」
            /^(.+?)\s+(一|二|三|四|五|六|七|八|九|十)[ノの]巻\s*$/,
        ];

        // 特殊パターン: 先頭に「番外編〇巻」がある場合
        const prefixVolumeMatch = normalizedTitle.match(/^番外編(\d+)巻\s+(.+)$/);
        if (prefixVolumeMatch) {
            return {
                volumeNumber: parseInt(prefixVolumeMatch[1], 10),
                normalizedTitle: prefixVolumeMatch[2].trim()
            };
        }

        // 特殊パターン: 先頭に巻数範囲がある場合「22~24 タイトル」
        const prefixRangeMatch = normalizedTitle.match(/^(\d+)[~\-]\d+\s+(.+)$/);
        if (prefixRangeMatch) {
            return {
                volumeNumber: parseInt(prefixRangeMatch[1], 10),
                normalizedTitle: prefixRangeMatch[2].trim()
            };
        }

        for (const pattern of patterns) {
            const match = normalizedTitle.match(pattern);
            if (match) {
                let volumeNumber;
                const volumeStr = match[2];

                // 「上」「中」「下」および漢数字を数字に変換
                const kanjiToNumber = {
                    '上': 1, '中': 2, '下': 3,
                    '一': 1, '二': 2, '三': 3, '四': 4, '五': 5,
                    '六': 6, '七': 7, '八': 8, '九': 9, '十': 10
                };
                if (kanjiToNumber[volumeStr] !== undefined) {
                    volumeNumber = kanjiToNumber[volumeStr];
                } else {
                    volumeNumber = parseInt(volumeStr, 10);
                }

                // 正規化タイトル（巻数部分を除去してトリム）
                let cleanTitle = match[1].trim();
                // 末尾の句読点やスペース、記号を除去
                cleanTitle = cleanTitle.replace(/[\s:;\-~]+$/, '').trim();

                return {
                    volumeNumber,
                    normalizedTitle: cleanTitle
                };
            }
        }

        // パターンにマッチしない場合
        return {
            volumeNumber: null,
            normalizedTitle: normalizedTitle.trim()
        };
    }

    /**
     * シリーズIDを生成（タイトルのみで判定、著者は含めない）
     * @param {string} normalizedTitle - 正規化タイトル
     * @param {string} authors - 著者名（互換性のため残すが使用しない）
     * @returns {string} シリーズID
     */
    generateSeriesId(normalizedTitle, authors) {
        // タイトルのみで判定（著者表記の揺れに対応）
        const normalizedTitleForId = this.normalizeForId(normalizedTitle);
        return normalizedTitleForId;
    }

    /**
     * ID生成用に文字列を正規化（より厳密な正規化）
     * @param {string} str - 正規化対象文字列
     * @returns {string}
     */
    normalizeForId(str) {
        if (!str) return '';

        // まず包括的正規化を適用
        let normalized = this.normalizeString(str);

        return normalized
            .toLowerCase()
            // スペース・記号を除去（ID比較用）
            .replace(/[\s\-:;·・、。,.!?'"()[\]<>]/g, '')
            .trim();
    }

    /**
     * シリーズIDからシリーズ情報を取得
     * @param {string} seriesId - シリーズID
     * @returns {SeriesInfo|null}
     */
    getSeriesById(seriesId) {
        return this.seriesGroups.find(s => s.seriesId === seriesId) || null;
    }

    /**
     * 本のbookIdからシリーズ情報を取得
     * @param {string} bookId - 本のbookId
     * @returns {SeriesInfo|null}
     */
    getSeriesByBookId(bookId) {
        const seriesId = this.bookToSeriesMap.get(bookId);
        if (!seriesId) return null;
        return this.getSeriesById(seriesId);
    }

    /**
     * キャッシュをクリア（本の追加/削除時）
     */
    clearCache() {
        this.seriesGroups = [];
        this.bookToSeriesMap = new Map();
        this.cacheValid = false;
    }
}

/**
 * シリーズの巻のうち、最初の巻や最新刊を選ぶ候補にする巻。
 * @param {SeriesInfo} series - 巻が巻数の小さい順に並んだシリーズ
 * @returns {Array<{book: Object, volumeNumber: number|null}>} 巻数のある巻。巻数の小さい順。
 *     どの巻にも巻数がなければ、すべての巻
 */
function listOrderedVolumes(series) {
    const numberedVolumes = series.volumes.filter(volume => volume.volumeNumber !== null);
    return numberedVolumes.length > 0 ? numberedVolumes : series.volumes;
}

/**
 * シリーズの最新刊を選ぶ。
 *
 * 絞り込みで一部の巻だけが一覧に残っていても、シリーズの全巻から選ぶ。
 *
 * @param {SeriesInfo} series - 巻が巻数の小さい順に並んだシリーズ
 * @returns {Object} 巻数のいちばん大きい巻の本。巻数のない巻は、どの巻にも巻数がないときにだけ選び、並びの最後の巻にする
 */
function selectLatestVolumeBook(series) {
    return listOrderedVolumes(series).at(-1).book;
}

/**
 * シリーズのカードに表紙を出す本を選ぶ。
 *
 * 絞り込みで一部の巻だけが一覧に残っていても、シリーズの全巻から選ぶ。
 *
 * @param {SeriesInfo} series - 巻が巻数の小さい順に並んだシリーズ
 * @param {'first'|'latest'} seriesCoverVolume - 'first' は巻数のいちばん小さい巻（手動の設定なら 0 巻もありうる）、
 *     'latest' は巻数のいちばん大きい巻。巻数のない巻は、どの巻にも巻数がないときにだけ選ぶ
 * @returns {Object} 選んだ巻の本
 * @throws {Error} seriesCoverVolume が 'first' でも 'latest' でもないとき（呼び出し側の誤り）
 */
function selectSeriesCoverBook(series, seriesCoverVolume) {
    if (seriesCoverVolume === 'first') {
        return listOrderedVolumes(series)[0].book;
    }
    if (seriesCoverVolume === 'latest') {
        return selectLatestVolumeBook(series);
    }
    throw new Error(`シリーズの表紙に出す巻の指定が不正です: ${JSON.stringify(seriesCoverVolume)}`);
}

export { SeriesManager, InvalidSeriesOverrideError, selectLatestVolumeBook, selectSeriesCoverBook };
