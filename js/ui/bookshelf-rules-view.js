/**
 * 本棚への自動の振り分けの画面。決まりを足す・直す・消す・並べ替える操作と、いまある本をまとめて振り分ける操作を受ける。
 */
import { getAutoAssign } from '../domain/bookshelf-auto-assign.js';
import { RULE_CLUES, createBookshelfRule } from '../domain/bookshelf-rules.js';
import { BookshelfRuleNotFoundError, InvalidBookshelfRuleError } from '../domain/errors.js';
import { applyBulkAssignment, planBulkAssignment } from '../usecases/bookshelf-auto-assign.js';
import { CLUE_OPTIONS, describeRuleCondition } from './bookshelf-rule-text.js';
import { renderAssignmentPreview, renderBookshelfOptions, renderRuleList } from './bookshelf-rules-html.js';
import { confirmAction, showMessage } from './dialogs.js';
import { html, setHtml } from './html.js';

const FORM_TITLES = { create: '決まりを足す', edit: '決まりを直す' };
const SAVE_BUTTON_LABELS = { create: '追加', edit: '変更を保存' };
/** 決まりの並びのボタンのクラスと、試す順を動かす数 */
const MOVE_OFFSETS = { 'move-rule-up': -1, 'move-rule-down': 1 };

/**
 * 自動の振り分けの画面が、ほかの部品から受け取るもの。
 * @typedef {Object} BookshelfRulesViewDependencies
 * @property {import('../usecases/library-session.js').LibrarySession} session - 決まりと本棚を読み、変える。
 *     画面を開いている間は、状態が変わるたびに、決まりの並びと本棚の選択肢を描き直す
 * @property {function(): Date} getNow - 今の時刻を返す。新しい決まりの ID に使う
 * @property {function(): void} onAssigned - まとめての振り分けで、本棚の中身を変えた後に呼ぶ処理
 */

class BookshelfRulesView {
    /**
     * @param {BookshelfRulesViewDependencies} dependencies
     */
    constructor(dependencies) {
        Object.assign(this, dependencies);
        this.modal = document.getElementById('bookshelf-rules-modal');
        this.ruleList = document.getElementById('bookshelf-rules-list');
        this.clueSelect = document.getElementById('bookshelf-rule-clue');
        this.keywordInput = document.getElementById('bookshelf-rule-keyword');
        this.bookshelfSelect = document.getElementById('bookshelf-rule-bookshelf');
        this.saveButton = document.getElementById('save-bookshelf-rule');
        this.cancelEditButton = document.getElementById('cancel-bookshelf-rule-edit');
        this.preview = document.getElementById('bookshelf-assignment-preview');
        /** @type {string|null} フォームで直している決まりの ID。新しい決まりを作っているときは null */
        this.editingRuleId = null;
        this.session.subscribe(() => {
            if (this.modal.classList.contains('show')) {
                this.render();
            }
        });
    }

    /** 画面のボタンと入力欄の処理を登録する。起動時に 1 度だけ呼ぶ。 */
    bindControls() {
        setHtml(this.clueSelect, html`${CLUE_OPTIONS.map(({ clue, name }) => html`<option value="${clue}">${name}</option>`)}`);
        document.getElementById('open-bookshelf-rules').addEventListener('click', () => this.open());
        document.getElementById('bookshelf-rules-modal-close').addEventListener('click', () => this.close());
        this.clueSelect.addEventListener('change', () => this.updateKeywordInput());
        this.saveButton.addEventListener('click', () => this.saveRule());
        this.cancelEditButton.addEventListener('click', () => this.resetForm());
        this.keywordInput.addEventListener('keypress', event => {
            if (event.key === 'Enter') {
                this.saveRule();
            }
        });
        this.ruleList.addEventListener('click', event => this.handleRuleListClick(event.target));
        document.getElementById('preview-bookshelf-assignment').addEventListener('click', () => this.showPreview());
        this.preview.addEventListener('click', event => {
            if (event.target.id === 'apply-bookshelf-assignment') {
                this.applyAssignment(event.target);
            } else if (event.target.id === 'cancel-bookshelf-assignment') {
                this.hidePreview();
            }
        });
    }

    open() {
        this.resetForm();
        this.render();
        this.modal.classList.add('show');
    }

    close() {
        this.modal.classList.remove('show');
        this.hidePreview();
    }

    /**
     * 決まりの並びと、行き先の本棚の選択肢を描き直す。確かめの表示は、描いた後に状態が変わっていることがあるので消す。
     * フォームに入れている途中の値は残す。直している決まりが消されていたら、フォームを、新しい決まりを作る状態に戻す。
     */
    render() {
        const { bookshelves } = this.session.userData;
        const { rules } = getAutoAssign(this.session.userData);
        setHtml(this.ruleList, renderRuleList(rules, bookshelves));

        const selectedBookshelfId = this.bookshelfSelect.value;
        setHtml(this.bookshelfSelect, renderBookshelfOptions(bookshelves));
        this.bookshelfSelect.value = bookshelves.some(bookshelf => bookshelf.id === selectedBookshelfId) ? selectedBookshelfId : '';
        document.getElementById('bookshelf-rules-no-bookshelves').style.display = bookshelves.length === 0 ? 'block' : 'none';

        if (this.editingRuleId !== null && !rules.some(rule => rule.id === this.editingRuleId)) {
            this.resetForm();
        }
        this.hidePreview();
    }

    /** 「レーベルがない」の決まりは言葉を持たないので、選ばれている間は、言葉の欄を使えなくする。 */
    updateKeywordInput() {
        const needsKeyword = this.clueSelect.value !== RULE_CLUES.NO_LABEL;
        this.keywordInput.disabled = !needsKeyword;
        if (!needsKeyword) {
            this.keywordInput.value = '';
        }
    }

    /** フォームを、新しい決まりを作る、何も入っていない状態に戻す。 */
    resetForm() {
        this.editingRuleId = null;
        this.clueSelect.value = RULE_CLUES.LABEL;
        this.keywordInput.value = '';
        this.bookshelfSelect.value = '';
        this.showFormMode('create');
        this.updateKeywordInput();
    }

    /**
     * @param {'create'|'edit'} mode
     */
    showFormMode(mode) {
        document.getElementById('bookshelf-rule-form-title').textContent = FORM_TITLES[mode];
        this.saveButton.textContent = SAVE_BUTTON_LABELS[mode];
        this.cancelEditButton.style.display = mode === 'edit' ? '' : 'none';
    }

    /**
     * 決まりの並びの中の、押されたボタンの処理を行う。
     * @param {Element} target - 押された要素
     */
    async handleRuleListClick(target) {
        const item = target.closest('.bookshelf-rule-item');
        if (item === null) {
            return;
        }
        const { ruleId } = item.dataset;
        const moveClass = Object.keys(MOVE_OFFSETS).find(className => target.classList.contains(className));
        if (moveClass !== undefined) {
            await this.session.moveBookshelfRule(ruleId, MOVE_OFFSETS[moveClass]);
        } else if (target.classList.contains('edit-rule')) {
            this.startEditing(ruleId);
        } else if (target.classList.contains('delete-rule')) {
            await this.deleteRule(ruleId);
        }
    }

    /**
     * @param {string} ruleId
     * @returns {import('../domain/bookshelf-rules.js').BookshelfRule}
     * @throws {BookshelfRuleNotFoundError} その ID の決まりがないとき
     */
    getRule(ruleId) {
        const rule = getAutoAssign(this.session.userData).rules.find(candidate => candidate.id === ruleId);
        if (rule === undefined) {
            throw new BookshelfRuleNotFoundError(`決まりが見つかりません: ${ruleId}`);
        }
        return rule;
    }

    /**
     * 決まりをフォームに入れて、直せるようにする。
     * @param {string} ruleId
     */
    startEditing(ruleId) {
        const rule = this.getRule(ruleId);
        this.editingRuleId = ruleId;
        this.clueSelect.value = rule.clue;
        this.updateKeywordInput();
        this.keywordInput.value = rule.keyword ?? '';
        this.bookshelfSelect.value = rule.bookshelfId;
        this.showFormMode('edit');
    }

    /**
     * 確認を取ってから、決まりを消す。
     * @param {string} ruleId
     */
    async deleteRule(ruleId) {
        const rule = this.getRule(ruleId);
        const isConfirmed = confirmAction(
            `決まり「${describeRuleCondition(rule)}」を削除しますか？\n\nこの決まりで本棚に入れた本は、次に「いまある本を振り分ける」を実行するまで、本棚に残ります。`
        );
        if (isConfirmed) {
            await this.session.removeBookshelfRule(ruleId);
        }
    }

    /** フォームの内容で、決まりを足すか、直している決まりを入れ替える。保存できない内容なら、理由を知らせて、入力を続けさせる。 */
    async saveRule() {
        let rule;
        try {
            rule = createBookshelfRule({
                id: this.editingRuleId ?? `rule_${this.getNow().getTime()}`,
                bookshelfId: this.bookshelfSelect.value,
                clue: this.clueSelect.value,
                keyword: this.keywordInput.value
            });
        } catch (error) {
            if (!(error instanceof InvalidBookshelfRuleError)) {
                throw error;
            }
            showMessage(error.message);
            return;
        }
        // 保存が終わる前にもう一度押されると、同じ決まりを、別の ID で重ねて足すため、終わるまで押せなくする
        this.saveButton.disabled = true;
        try {
            if (this.editingRuleId === null) {
                await this.session.addBookshelfRule(rule);
            } else {
                await this.session.replaceBookshelfRule(rule);
            }
        } finally {
            this.saveButton.disabled = false;
        }
        this.resetForm();
    }

    /**
     * いまある本をまとめて振り分けたときに、入る本・外れる本・入らない本を、実行する前に出す。
     * 決まりがなくても、自動で入れた本が残っていれば、それを外すために出す。
     */
    showPreview() {
        const { rules, assignments } = getAutoAssign(this.session.userData);
        if (rules.length === 0 && Object.keys(assignments).length === 0) {
            showMessage('先に、決まりを足してください');
            return;
        }
        const { snapshot } = this.session;
        setHtml(this.preview, renderAssignmentPreview(planBulkAssignment(snapshot), {
            books: snapshot.library.books, bookshelves: snapshot.userData.bookshelves
        }));
        this.preview.style.display = 'block';
    }

    hidePreview() {
        this.preview.style.display = 'none';
        this.preview.replaceChildren();
    }

    /**
     * いまある本をまとめて振り分けて、結果を知らせる。
     * @param {HTMLButtonElement} applyButton - 押された「実行する」のボタン。終わるまで押せなくする
     */
    async applyAssignment(applyButton) {
        // 終わる前にもう一度押されると、同じ振り分けを 2 回保存するため、終わるまで押せなくする
        applyButton.disabled = true;
        let plan;
        try {
            plan = await applyBulkAssignment(this.session);
        } finally {
            applyButton.disabled = false;
        }
        this.onAssigned();
        showMessage(`✅ ${plan.additions.length} 冊を本棚に入れ、${plan.removals.length} 冊を本棚から外しました`);
    }
}

export { BookshelfRulesView };
