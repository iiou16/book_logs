/**
 * カレンダーとサマリーに出す記録の種類（読んだ本、買った本）と、URL の `?records=` の読み方。
 */

/** 出す記録の種類。URL の `?records=` と、切り替えのボタンに持たせる値 */
const RECORD_SUBJECT = Object.freeze({ read: 'read', bought: 'bought' });
/** 出す記録の種類のすべて */
const RECORD_SUBJECTS = Object.freeze(Object.values(RECORD_SUBJECT));
/** URL に指定がないときに出す記録の種類 */
const DEFAULT_RECORD_SUBJECT = RECORD_SUBJECT.read;

/**
 * URL の `?records=` の値を読む。
 * @param {string|null|undefined} value - URL にあった値。なければ null か undefined
 * @returns {string} RECORD_SUBJECTS のどれか。値がない、知らない名前のときは、DEFAULT_RECORD_SUBJECT
 */
function parseSubjectParam(value) {
    return RECORD_SUBJECTS.includes(value) ? value : DEFAULT_RECORD_SUBJECT;
}

export { RECORD_SUBJECT, RECORD_SUBJECTS, DEFAULT_RECORD_SUBJECT, parseSubjectParam };
