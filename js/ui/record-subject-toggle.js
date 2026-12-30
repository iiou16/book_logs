/**
 * カレンダーとサマリーに出す記録の種類（読んだ本、買った本）を選ぶ、切り替えのボタン。選んだ種類を、URL の `?records=` に持つ。
 * 2 つの画面が同じ値を読むので、片方で選んでからタブで移ると、もう片方も同じ種類になる。
 */
import { DEFAULT_RECORD_SUBJECT, parseSubjectParam } from '../domain/record-subject.js';
import { readUrlParam, writeUrlParam } from './url-params.js';

const SUBJECT_PARAM = 'records';

class RecordSubjectToggle {
    /**
     * @param {{element: HTMLElement, onChanged: function(): void}} dependencies - element は、data-subject に種類を持つボタンを並べた要素。
     *     onChanged は、利用者が種類を変えた後に呼ぶ
     */
    constructor({ element, onChanged }) {
        this.element = element;
        this.onChanged = onChanged;
    }

    /** @returns {string} URL にある種類。値がないか、知らない名前のときは、読んだ本 */
    get subject() {
        return parseSubjectParam(readUrlParam(SUBJECT_PARAM));
    }

    /** ボタンを押したときの処理を登録する。起動時に 1 度だけ呼ぶ。 */
    bindControls() {
        this.element.addEventListener('click', event => {
            const button = event.target.closest('button[data-subject]');
            if (button === null || button.dataset.subject === this.subject) {
                return;
            }
            // URL に指定がないときの種類は、URL に書かない。月や年の移動と同じく、ブラウザの履歴には足さない
            const { subject } = button.dataset;
            writeUrlParam(SUBJECT_PARAM, subject === DEFAULT_RECORD_SUBJECT ? null : subject, { addHistory: false });
            this.onChanged();
        });
    }

    /** ボタンの、選ばれている印を、URL の種類に合わせる。 */
    render() {
        const { subject } = this;
        this.element.querySelectorAll('button[data-subject]').forEach(button => {
            button.setAttribute('aria-pressed', String(button.dataset.subject === subject));
        });
    }
}

export { RecordSubjectToggle };
