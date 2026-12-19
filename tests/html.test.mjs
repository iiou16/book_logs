import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { InvalidHtmlValueError, html, safeUrlOrNull, setHtml } from '../js/ui/html.js';
import { renderMemo, renderMemoWithoutLineBreaks } from '../js/ui/memo-html.js';

describe('html', () => {
    test('文字列の値は、要素の内容でも属性値でも文字として表示される形にエスケープする', () => {
        const value = `<img src=x onerror="alert(1)"> & 'quote'`;

        const result = html`<p title="${value}">${value}</p>`;

        const escaped = '&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;quote&#39;';
        assert.equal(String(result), `<p title="${escaped}">${escaped}</p>`);
    });

    test('html の結果は、エスケープせずにそのまま入れる', () => {
        const inner = html`<b>${'A & B'}</b>`;

        assert.equal(String(html`<p>${inner}</p>`), '<p><b>A &amp; B</b></p>');
    });

    test('配列は、要素を順につなげる。文字列の要素はエスケープする', () => {
        const items = ['<a>', 'b'].map(item => html`<li>${item}</li>`);

        assert.equal(String(html`<ul>${items}${['<', '>']}</ul>`), '<ul><li>&lt;a&gt;</li><li>b</li>&lt;&gt;</ul>');
    });

    test('数値は文字にし、null と undefined は何も出さない', () => {
        assert.equal(String(html`<p>${12}|${0}|${null}|${undefined}|</p>`), '<p>12|0|||</p>');
    });

    test('値のないテンプレートは、地の文をそのまま返す', () => {
        assert.equal(String(html`<br>`), '<br>');
    });

    for (const value of [true, false, { toString: () => '<b>' }, () => '<b>']) {
        test(`${typeof value} の値を埋め込もうとすると InvalidHtmlValueError を投げる`, () => {
            assert.throws(() => html`<p>${value}</p>`, InvalidHtmlValueError);
        });
    }

    test('html の結果を文字列にしてから埋め込むと、HTML ではなく文字として扱う', () => {
        const asText = String(html`<b>太字</b>`);

        assert.equal(String(html`<p>${asText}</p>`), '<p>&lt;b&gt;太字&lt;/b&gt;</p>');
    });
});

describe('setHtml', () => {
    test('html の結果を、要素の中身にする', () => {
        const element = { innerHTML: '' };

        setHtml(element, html`<p>${'<本>'}</p>`);

        assert.equal(element.innerHTML, '<p>&lt;本&gt;</p>');
    });

    for (const value of ['<p>文字列</p>', { toString: () => '<p>' }, null, undefined]) {
        test(`html の結果でない値（${JSON.stringify(value) ?? 'undefined'}）を渡すと InvalidHtmlValueError を投げ、要素を変えない`, () => {
            const element = { innerHTML: '元の中身' };

            assert.throws(() => setHtml(element, value), InvalidHtmlValueError);

            assert.equal(element.innerHTML, '元の中身');
        });
    }
});

describe('safeUrlOrNull', () => {
    for (const url of ['https://example.com/a?b=1#c', 'http://example.com/cover.jpg']) {
        test(`${url} は通す`, () => {
            assert.equal(safeUrlOrNull(url), url);
        });
    }

    for (const url of [
        'javascript:alert(1)', 'JavaScript:alert(1)', ' javascript:alert(1)', 'java\tscript:alert(1)',
        'data:text/html,<script>alert(1)</script>', 'vbscript:msgbox(1)', 'file:///etc/passwd',
        'images/cover.png', '//example.com/a', 'リンクではない文字', '', null, undefined, 123
    ]) {
        test(`${JSON.stringify(url) ?? 'undefined'} は通さない`, () => {
            assert.equal(safeUrlOrNull(url), null);
        });
    }
});

describe('renderMemo', () => {
    test('https: と http: のリンクを、別タブで開く a 要素にする', () => {
        const memo = '参考: [公式](https://example.com/a) と [旧](http://example.com/b)';

        assert.equal(String(renderMemo(memo)),
            '参考: <a href="https://example.com/a" target="_blank" rel="noopener noreferrer">公式</a>'
            + ' と <a href="http://example.com/b" target="_blank" rel="noopener noreferrer">旧</a>');
    });

    for (const url of ['javascript:alert(1)', 'data:text/html,x', 'ただの文字', 'page.html']) {
        test(`リンク先が ${url} のときは、リンクにせず書かれた文字のまま表示する`, () => {
            const rendered = String(renderMemo(`[押す](${url})`));

            assert.equal(rendered, `[押す](${url})`);
        });
    }

    test('リンク先に引用符や山かっこがあっても、属性の外に出ない', () => {
        const rendered = String(renderMemo('[x](https://example.com/"onmouseover="alert`1`"><script>)'));

        assert.doesNotMatch(rendered, /"onmouseover=|<script>/);
        assert.match(rendered, /^<a href="https:\/\/example\.com\/[^"<>]*" target="_blank" rel="noopener noreferrer">x<\/a>$/);
    });

    test('リンクの文字と地の文の HTML は、文字として表示する', () => {
        const rendered = String(renderMemo('<b>地</b> [<i>文字</i>](https://example.com/)'));

        assert.equal(rendered,
            '&lt;b&gt;地&lt;/b&gt; <a href="https://example.com/" target="_blank" rel="noopener noreferrer">&lt;i&gt;文字&lt;/i&gt;</a>');
    });

    test('改行を br 要素にする', () => {
        assert.equal(String(renderMemo('1 行目\n2 行目\n\n4 行目')), '1 行目<br>2 行目<br><br>4 行目');
    });

    test('renderMemoWithoutLineBreaks は、改行をそのまま残す', () => {
        assert.equal(String(renderMemoWithoutLineBreaks('1 行目\n[a](https://example.com/)')),
            '1 行目\n<a href="https://example.com/" target="_blank" rel="noopener noreferrer">a</a>');
    });
});
