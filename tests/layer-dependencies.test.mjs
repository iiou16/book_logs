// js/ 以下のモジュールが、層の決まりどおりの向きにだけ依存しているかを確かめるテスト
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const JS_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'js');

/**
 * 層のフォルダ名と、その層が import してよい層。内側の層ほど、依存できる相手が少ない。
 * js/ 直下のファイルは層に属さず、どの層を import してもよい。
 */
const ALLOWED_LAYERS = {
    domain: ['domain'],
    usecases: ['usecases', 'domain'],
    adapters: ['adapters', 'usecases', 'domain'],
    ui: ['ui', 'adapters', 'usecases', 'domain']
};

/**
 * js/ 以下の .js ファイルを、js/ からの相対パスで返す。
 * @returns {string[]}
 */
function listModuleFiles() {
    return fs.readdirSync(JS_ROOT, { recursive: true })
        .filter(file => file.endsWith('.js'))
        .map(file => file.split(path.sep).join('/'));
}

/** 依存先のパスを取り出す書き方。import 文、export ... from 文、文字列を渡す動的な import() */
const DEPENDENCY_PATTERNS = [
    /^\s*import\s[^'"]*['"]([^'"]+)['"]/gm,
    /^\s*export\s[^'";]*\sfrom\s*['"]([^'"]+)['"]/gm,
    /\bimport\s*\(\s*['"]([^'"]+)['"]/g
];

/** 文字列でない値を渡す動的な import()。依存先をソースから読み取れない */
const UNRESOLVABLE_IMPORT_PATTERN = /\bimport\s*\(\s*[^'"\s)]/;

/**
 * モジュールのソースを読む。
 * @param {string} moduleFile - js/ からの相対パス
 * @returns {string}
 */
function readModuleSource(moduleFile) {
    return fs.readFileSync(path.join(JS_ROOT, moduleFile), 'utf8');
}

/**
 * モジュールが依存しているファイルを、js/ からの相対パスで返す。
 * @param {string} moduleFile - js/ からの相対パス
 * @returns {string[]}
 */
function listImportedFiles(moduleFile) {
    const source = readModuleSource(moduleFile);
    const specifiers = DEPENDENCY_PATTERNS.flatMap(pattern =>
        [...source.matchAll(pattern)].map(match => match[1]));
    return specifiers.map(specifier => path.posix.join(path.posix.dirname(moduleFile), specifier));
}

/**
 * ファイルが属する層のフォルダ名を返す。js/ 直下のファイルは null。
 * @param {string} moduleFile - js/ からの相対パス
 * @returns {string|null}
 */
function findLayerOrNull(moduleFile) {
    const [firstSegment, ...rest] = moduleFile.split('/');
    return rest.length > 0 ? firstSegment : null;
}

/**
 * ほかのアプリと共通にする部品と、その部品が import してよいファイル。
 * 本・本棚・履歴の形を知らないままにして、切り出すときに、そのまま動かせるようにする。
 */
const SHARED_MODULE_DEPENDENCIES = {
    'domain/calendar-grid.js': [],
    'domain/app-view.js': [],
    'domain/summary-stats.js': [],
    'domain/summary-chart.js': ['domain/calendar-grid.js'],
    'domain/summary-params.js': [],
    'domain/summary-period.js': [],
    'ui/calendar-grid-html.js': ['domain/calendar-grid.js', 'ui/html.js'],
    'ui/summary-chart-html.js': ['domain/calendar-grid.js', 'domain/summary-chart.js', 'domain/summary-stats.js', 'ui/html.js'],
    'ui/summary-list-html.js': ['domain/summary-chart.js', 'domain/summary-stats.js', 'ui/html.js', 'ui/summary-chart-html.js'],
    'ui/url-params.js': [],
    'ui/view-tabs.js': ['domain/app-view.js', 'ui/url-params.js']
};

describe('モジュールの依存の向き', () => {
    test('共通の部品（カレンダーの格子、タブ、サマリーの集計と計算の部品）は、本・本棚・履歴のモジュールを import していない（R-暦-12、R-集計-9）', () => {
        const violations = Object.entries(SHARED_MODULE_DEPENDENCIES).flatMap(([moduleFile, allowed]) =>
            listImportedFiles(moduleFile)
                .filter(imported => !allowed.includes(imported))
                .map(imported => `${moduleFile} -> ${imported}`));

        assert.deepEqual(violations, []);
    });

    const moduleFiles = listModuleFiles();

    test('依存先をソースから読み取れない動的な import() を使っていない', () => {
        const unresolvable = moduleFiles.filter(moduleFile =>
            UNRESOLVABLE_IMPORT_PATTERN.test(readModuleSource(moduleFile)));

        assert.deepEqual(unresolvable, []);
    });

    test('import しているファイルがすべて js/ の中にある', () => {
        const missing = moduleFiles.flatMap(moduleFile =>
            listImportedFiles(moduleFile)
                .filter(imported => !moduleFiles.includes(imported))
                .map(imported => `${moduleFile} -> ${imported}`));

        assert.deepEqual(missing, []);
    });

    test('層のフォルダは、決めた 4 つの名前だけである', () => {
        const layers = new Set(moduleFiles.map(findLayerOrNull).filter(layer => layer !== null));

        assert.deepEqual([...layers].filter(layer => !Object.hasOwn(ALLOWED_LAYERS, layer)), []);
    });

    test('層の中のモジュールは、自分と同じか内側の層だけを import する', () => {
        const violations = moduleFiles.flatMap(moduleFile => {
            const layer = findLayerOrNull(moduleFile);
            if (layer === null) {
                return [];
            }
            return listImportedFiles(moduleFile)
                .filter(imported => !ALLOWED_LAYERS[layer].includes(findLayerOrNull(imported)))
                .map(imported => `${moduleFile} -> ${imported}`);
        });

        assert.deepEqual(violations, []);
    });
});
