/**
 * アプリの主な画面と、URL の `?view=` の読み方。
 * 画面の中身を知らない。ほかのアプリでも、そのまま使えるようにするためである。
 */

/** 主な画面の名前。URL の `?view=` と、タブと画面の要素に持たせる値 */
const APP_VIEW = Object.freeze({ library: 'library', calendar: 'calendar', summary: 'summary' });
/** 主な画面。タブに並べる順 */
const APP_VIEWS = Object.freeze(Object.values(APP_VIEW));
/** URL に画面の指定がないときと、起動したときに開く画面 */
const DEFAULT_APP_VIEW = APP_VIEW.library;

/**
 * URL の `?view=` の値を読む。
 * @param {string|null|undefined} value - URL にあった値。なければ null か undefined
 * @returns {string} APP_VIEWS のどれか。値がない、知らない画面の名前のときは、DEFAULT_APP_VIEW
 */
function parseViewParam(value) {
    return APP_VIEWS.includes(value) ? value : DEFAULT_APP_VIEW;
}

export { APP_VIEW, APP_VIEWS, DEFAULT_APP_VIEW, parseViewParam };
