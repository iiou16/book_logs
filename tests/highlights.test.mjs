import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHighlights } from '../js/domain/highlights.js';
import { HighlightsLoader } from '../js/usecases/highlights-loader.js';

const FIRST_TEXT = '1 つめのハイライトの本文です。';
const SECOND_TEXT = '2 つめのハイライトの本文です。';
const HIGHLIGHT_FILE = `---\nasin: B000000001\n---\n# 本\n\n## Highlights\n\n${FIRST_TEXT} — location: [120]\n\n---\n\n${SECOND_TEXT} — location: [240]\n`;

describe('parseHighlights', () => {
    test('見出しの後ろのハイライトを、書かれた順に、本文と位置に分けて返す', () => {
        assert.deepEqual(parseHighlights(HIGHLIGHT_FILE), [
            { text: FIRST_TEXT, location: '120' },
            { text: SECOND_TEXT, location: '240' }
        ]);
    });

    test('複数行にわたる本文を、改行ごと 1 つのハイライトにする', () => {
        const [highlight] = parseHighlights('## Highlights\n1 行目の本文です。\n2 行目の本文です。 — location: [5]\n');

        assert.equal(highlight.text, '1 行目の本文です。\n2 行目の本文です。');
    });

    for (const separator of [' —location: [120]', ' —  location: [120]', '—location:[120]']) {
        test(`位置の前後の空白が「${separator}」のように標準と違っても、ハイライトとして読む`, () => {
            assert.deepEqual(parseHighlights(`## Highlights\n${FIRST_TEXT}${separator}\n`), [{ text: FIRST_TEXT, location: '120' }]);
        });
    }

    test('「## Highlights」の見出しがなければ、空を返す', () => {
        assert.deepEqual(parseHighlights(`# 本\n\n${FIRST_TEXT} — location: [120]\n`), []);
    });

    test('位置の付いていない区切りは、ハイライトに数えない', () => {
        const highlights = parseHighlights(`## Highlights\n位置の書かれていない、ただの文章です。\n\n---\n\n${SECOND_TEXT} — location: [240]\n`);

        assert.deepEqual(highlights, [{ text: SECOND_TEXT, location: '240' }]);
    });

    for (const [label, text, expectedCount] of [['10 文字', '1234567890', 0], ['11 文字', '12345678901', 1]]) {
        test(`本文が${label}のものは、${expectedCount === 0 ? '数えない' : '数える'}`, () => {
            assert.equal(parseHighlights(`## Highlights\n${text} — location: [1]\n`).length, expectedCount);
        });
    }
});

/**
 * 決めた一覧表とファイルを返す、ハイライトのファイルを読む口を作る。読んだファイル名を requestedFiles に記録する。
 * @param {Object<string, string>|null} index
 */
function createFileSource(index) {
    const requestedFiles = [];
    return {
        requestedFiles,
        fetchHighlightIndexOrNull: async () => index,
        fetchHighlightFile: async fileName => {
            requestedFiles.push(fileName);
            return HIGHLIGHT_FILE;
        }
    };
}

describe('HighlightsLoader', () => {
    test('一覧表にある本は、そのファイルのハイライトを返す', async () => {
        const fileSource = createFileSource({ B000000001: 'book.md' });

        const highlights = await new HighlightsLoader(fileSource).loadHighlights('B000000001');

        assert.equal(highlights.length, 2);
        assert.deepEqual(fileSource.requestedFiles, ['book.md']);
    });

    test('一覧表にない本は、ファイルを読まずに空を返す', async () => {
        const fileSource = createFileSource({ B000000001: 'book.md' });

        assert.deepEqual(await new HighlightsLoader(fileSource).loadHighlights('B000000002'), []);
        assert.deepEqual(fileSource.requestedFiles, []);
    });

    test('Object が元から持つ名前と同じ本の ID を、一覧表にある本として扱わない', async () => {
        const fileSource = createFileSource({});

        assert.deepEqual(await new HighlightsLoader(fileSource).loadHighlights('constructor'), []);
    });

    test('一覧表が置かれていなければ、空を返す', async () => {
        assert.deepEqual(await new HighlightsLoader(createFileSource(null)).loadHighlights('B000000001'), []);
    });

    test('一度読み込めた本は、ファイルを読み直さない', async () => {
        const fileSource = createFileSource({ B000000001: 'book.md' });
        const loader = new HighlightsLoader(fileSource);

        await loader.loadHighlights('B000000001');
        await loader.loadHighlights('B000000001');

        assert.deepEqual(fileSource.requestedFiles, ['book.md']);
    });

    test('読み込みに失敗したら例外をそのまま伝え、次に呼ばれたときは読み直す', async () => {
        const failure = new Error('読めない');
        let shouldFail = true;
        const fileSource = createFileSource({ B000000001: 'book.md' });
        const loader = new HighlightsLoader({
            ...fileSource,
            fetchHighlightIndexOrNull: async () => {
                if (shouldFail) {
                    throw failure;
                }
                return { B000000001: 'book.md' };
            }
        });

        await assert.rejects(loader.loadHighlights('B000000001'), failure);
        shouldFail = false;

        assert.equal((await loader.loadHighlights('B000000001')).length, 2);
    });
});
