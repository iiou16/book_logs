// 表示の設定のスキーマ。設定の項目、取りうる値、既定値は、このファイルにだけ書く
import { InvalidSettingsError } from './errors.js';

/** 1 ページに全部の本を出すことを表す、booksPerPage の値 */
const ALL_BOOKS_PER_PAGE = 'all';

/**
 * @typedef {Object} Settings
 * @property {'covers'|'list'} defaultView - 起動したときの一覧の表示モード
 * @property {'small'|'medium'|'large'} coverSize - 表紙の大きさ
 * @property {number|'all'} booksPerPage - 1 ページに出す本の数。'all' は全部
 * @property {boolean} enableSeriesGrouping - 一覧でシリーズを 1 つにまとめるか
 * @property {'first'|'latest'} seriesCoverVolume - シリーズのカードに表紙を出す巻。'first' は巻数のいちばん小さい巻、
 *     'latest' は巻数のいちばん大きい巻
 * @property {boolean} showImagesInOverview - 本棚の一覧に表紙を出すか
 * @property {'custom'|'acquiredTime'|'title'|'authors'} sortOrder - 一覧の並び順
 * @property {'asc'|'desc'} sortDirection - 並び順の向き
 * @property {string} affiliateId - Amazon のリンクに付けるアフィリエイト ID。付けないなら空文字
 */

/** 値を確かめる関数が、項目名を知らないまま「取りうる値でない」ことを伝えるための例外。normalizeSettings が項目名を添えて変換する */
class InvalidSettingValue extends Error {}

/**
 * 値が候補のどれかであることを確かめる関数を作る。
 * @param {string[]} candidates - 取りうる値
 * @returns {(value: *) => *} 確かめた値を返し、候補にない値には InvalidSettingValue を投げる関数
 */
function oneOf(candidates) {
    return value => {
        if (!candidates.includes(value)) {
            throw new InvalidSettingValue(`${candidates.map(candidate => `"${candidate}"`).join('、')} のどれかにしてください`);
        }
        return value;
    };
}

/**
 * 値が真偽値であることを確かめる。
 * @param {*} value
 * @returns {boolean}
 */
function parseBoolean(value) {
    if (typeof value !== 'boolean') {
        throw new InvalidSettingValue('true か false にしてください');
    }
    return value;
}

/**
 * 値が文字列であることを確かめる。
 * @param {*} value
 * @returns {string}
 */
function parseString(value) {
    if (typeof value !== 'string') {
        throw new InvalidSettingValue('文字列にしてください');
    }
    return value;
}

/**
 * 表示モードを読む。
 * @param {*} value
 * @returns {'covers'|'list'}
 */
function parseDefaultView(value) {
    // 'hybrid' は以前あった表示モードで、保存データに残っていることがある。今は表紙の表示として扱う
    return value === 'hybrid' ? 'covers' : oneOf(['covers', 'list'])(value);
}

/**
 * 1 ページに出す本の数を読む。
 * @param {*} value - 1 以上の整数、それを表す数字だけの文字列（画面の選択肢の値）、または 'all'
 * @returns {number|'all'}
 */
function parseBooksPerPage(value) {
    if (value === ALL_BOOKS_PER_PAGE) {
        return value;
    }
    const count = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    if (!Number.isInteger(count) || count <= 0) {
        throw new InvalidSettingValue(`1 以上の整数か "${ALL_BOOKS_PER_PAGE}" にしてください`);
    }
    return count;
}

/**
 * 設定の項目ごとの、既定値と、値を確かめる関数。
 * ここにない項目は、値を確かめずにそのまま持つ。
 */
const SETTINGS_SCHEMA = Object.freeze({
    defaultView: { defaultValue: 'covers', parse: parseDefaultView },
    coverSize: { defaultValue: 'medium', parse: oneOf(['small', 'medium', 'large']) },
    booksPerPage: { defaultValue: 50, parse: parseBooksPerPage },
    enableSeriesGrouping: { defaultValue: true, parse: parseBoolean },
    showImagesInOverview: { defaultValue: true, parse: parseBoolean },
    seriesCoverVolume: { defaultValue: 'first', parse: oneOf(['first', 'latest']) },
    sortOrder: { defaultValue: 'acquiredTime', parse: oneOf(['custom', 'acquiredTime', 'title', 'authors']) },
    sortDirection: { defaultValue: 'desc', parse: oneOf(['asc', 'desc']) },
    affiliateId: { defaultValue: '', parse: parseString }
});

/**
 * 読み込んだ設定を確かめ、ない項目を既定値で補った設定を作る。
 *
 * @param {Object} rawSettings - 保存データや設定ファイルから読んだ設定。項目がなくてもよい
 * @returns {Settings} スキーマの項目がすべてそろった設定。スキーマにない項目は、値をそのまま持つ
 * @throws {InvalidSettingsError} スキーマにある項目の値が、取りうる値でないとき
 */
function normalizeSettings(rawSettings) {
    const settings = { ...rawSettings };
    Object.entries(SETTINGS_SCHEMA).forEach(([key, { defaultValue, parse }]) => {
        if (rawSettings[key] === undefined) {
            settings[key] = defaultValue;
            return;
        }
        try {
            settings[key] = parse(rawSettings[key]);
        } catch (error) {
            if (!(error instanceof InvalidSettingValue)) {
                throw error;
            }
            throw new InvalidSettingsError(
                `設定 ${key} の値（${JSON.stringify(rawSettings[key])}）が不正です。${error.message}`, { cause: error }
            );
        }
    });
    return settings;
}

export { ALL_BOOKS_PER_PAGE, normalizeSettings };
