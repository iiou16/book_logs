// js/ 以下と index.html が、エスケープを通らない HTML の入れ方と、ダイアログの直接の呼び出しを使っていないかを確かめるテスト
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PROJECT_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const JS_ROOT = path.join(PROJECT_ROOT, 'js');

/** HTML を文字列のまま要素へ入れる口を持ってよい、ただ 1 つのファイル */
const HTML_MODULE = 'ui/html.js';
/** ブラウザのダイアログを呼んでよい、ただ 1 つのファイル */
const DIALOGS_MODULE = 'ui/dialogs.js';

/** HTML を、文字列のまま要素や文書に入れる書き方 */
const RAW_HTML_PATTERNS = [
    /\.innerHTML\s*\+?=(?!=)/,
    /\.outerHTML\s*\+?=(?!=)/,
    /\[\s*['"`](?:inner|outer)HTML['"`]\s*\]/,
    /\.srcdoc\s*=(?!=)/,
    /\.createContextualFragment\s*\(/,
    /\.insertAdjacentHTML\s*\(/,
    /\bdocument\.write(ln)?\s*\(/,
    /\.setHTMLUnsafe\s*\(/
];
/** ブラウザのダイアログの直接の呼び出し。メソッド名の一部（showAlert( など）は当てはめない */
const DIALOG_CALL_PATTERN = /(?<![\w.$])(?:window\.)?(?:alert|confirm|prompt)\s*\(/;
/** onclick="..." のような、属性に書いたイベントの処理 */
const INLINE_HANDLER_PATTERN = /(?:^|\s)on[a-z]+\s*=\s*["'`$]|setAttribute\(\s*['"`]on/i;

/**
 * js/ 以下の .js ファイルを、js/ からの相対パスで返す。
 * @returns {string[]}
 */
function listModuleFiles() {
    return fs.readdirSync(JS_ROOT, { recursive: true })
        .filter(file => file.endsWith('.js'))
        .map(file => file.split(path.sep).join('/'));
}

/**
 * ソースの中で、パターンに当てはまる行を返す。
 * @param {string} source
 * @param {RegExp[]} patterns
 * @returns {string[]} 「行番号: 行の中身」の一覧。当てはまる行がなければ空
 */
function findMatchingLines(source, patterns) {
    return source.split('\n')
        .map((line, index) => `${index + 1}: ${line.trim()}`)
        .filter(line => patterns.some(pattern => pattern.test(line)));
}

describe('HTML の入れ方とダイアログの呼び方', () => {
    const moduleFiles = listModuleFiles();

    test('調べる対象に、画面のコードが入っている', () => {
        assert.ok(moduleFiles.includes(HTML_MODULE) && moduleFiles.includes(DIALOGS_MODULE) && moduleFiles.length > 10);
    });

    for (const file of moduleFiles.filter(moduleFile => moduleFile !== HTML_MODULE)) {
        test(`${file} は、HTML を文字列のまま要素に入れない`, () => {
            const source = fs.readFileSync(path.join(JS_ROOT, file), 'utf8');

            assert.deepEqual(findMatchingLines(source, RAW_HTML_PATTERNS), []);
        });
    }

    for (const file of moduleFiles.filter(moduleFile => moduleFile !== DIALOGS_MODULE)) {
        test(`${file} は、alert・confirm・prompt を直接呼ばない`, () => {
            const source = fs.readFileSync(path.join(JS_ROOT, file), 'utf8');

            assert.deepEqual(findMatchingLines(source, [DIALOG_CALL_PATTERN]), []);
        });
    }

    for (const file of [...moduleFiles.map(moduleFile => path.join('js', moduleFile)), 'index.html']) {
        test(`${file} は、イベントの処理を属性に書かない`, () => {
            const source = fs.readFileSync(path.join(PROJECT_ROOT, file), 'utf8');

            assert.deepEqual(findMatchingLines(source, [INLINE_HANDLER_PATTERN]), []);
        });
    }

    test('当てはめるパターンは、禁止する書き方を見つけ、許す書き方を見つけない', () => {
        const forbidden = [
            "element.innerHTML = text;", "element.innerHTML += text;", "element.outerHTML = text;",
            "element.insertAdjacentHTML('beforeend', text);", "document.write(text);",
            "element['innerHTML'] = text;", "frame.srcdoc = text;", "range.createContextualFragment(text);"
        ];
        const allowed = ["if (element.innerHTML === '') {", "const text = element.innerHTML;", "setHtml(element, html`<p></p>`);"];

        assert.deepEqual(forbidden.filter(line => findMatchingLines(line, RAW_HTML_PATTERNS).length === 0), []);
        assert.deepEqual(allowed.filter(line => findMatchingLines(line, RAW_HTML_PATTERNS).length > 0), []);
        assert.deepEqual(
            ["alert('a');", "if (confirm('a')) {", "window.prompt('a');", "x = !confirm('a')"]
                .filter(line => !DIALOG_CALL_PATTERN.test(line)), []
        );
        assert.deepEqual(
            ["showMessage('a');", "this.confirm('a');", "confirmAction('a')", "dialogs.alert('a')"]
                .filter(line => DIALOG_CALL_PATTERN.test(line)), []
        );
        assert.deepEqual(
            ['<button onclick="go()">', 'onclick="go()">', "button.setAttribute('onclick', 'go()');"]
                .filter(line => findMatchingLines(line, [INLINE_HANDLER_PATTERN]).length === 0), []
        );
        assert.ok(!INLINE_HANDLER_PATTERN.test("button.addEventListener('click', go); const option = 1;"));
    });
});
