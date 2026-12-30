/**
 * 主な画面（蔵書・カレンダー・サマリー）を切り替えるタブ。開いている画面を、URL の `?view=` に持つ。
 * 画面ごとの要素は、data-view-panel に画面の名前を持たせておく。その画面のときだけ出す。
 */
import { DEFAULT_APP_VIEW, parseViewParam } from '../domain/app-view.js';
import { readUrlParam, writeUrlParam } from './url-params.js';

const VIEW_PARAM = 'view';

class ViewTabs {
    /**
     * @param {{onViewShown: function(string): void}} dependencies - onViewShown は、画面を出すたびに、その画面の名前で呼ぶ
     */
    constructor({ onViewShown }) {
        this.onViewShown = onViewShown;
        this.tabs = [...document.querySelectorAll('#view-tabs [data-view]')];
        this.panels = [...document.querySelectorAll('[data-view-panel]')];
    }

    /** タブを押したときと、ブラウザの「戻る」「進む」のときの処理を登録する。起動時に 1 度だけ呼ぶ。 */
    bindControls() {
        this.tabs.forEach(tab => tab.addEventListener('click', () => this.open(tab.dataset.view)));
        window.addEventListener('popstate', () => this.showFromUrl());
    }

    /**
     * 画面を開く。タブを押したときと、ほかの画面から送るときに使う。
     * @param {string} view - 画面の名前
     */
    open(view) {
        // 開いている画面のタブを押すたびに、同じ URL を履歴に足すと、「戻る」で前の画面に戻れなくなる。
        // 画面は出し直す（読み込みに失敗した画面を、タブを押して読み直せるようにする）
        if (view !== parseViewParam(readUrlParam(VIEW_PARAM))) {
            // URL に指定がないときに開く画面は、URL に書かない。前からある URL のままで、蔵書が開くようにする
            writeUrlParam(VIEW_PARAM, view === DEFAULT_APP_VIEW ? null : view, { addHistory: true });
        }
        this.showFromUrl();
    }

    /** URL にある画面を出し、ほかの画面を隠す。 */
    showFromUrl() {
        const view = parseViewParam(readUrlParam(VIEW_PARAM));
        this.tabs.forEach(tab => {
            const isSelected = tab.dataset.view === view;
            tab.classList.toggle('active', isSelected);
            tab.setAttribute('aria-selected', String(isSelected));
        });
        this.panels.forEach(panel => {
            panel.hidden = panel.dataset.viewPanel !== view;
        });
        this.onViewShown(view);
    }
}

export { ViewTabs };
