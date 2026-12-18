// js/ 以下のモジュールが、層の決まりどおりの向きにだけ依存しているかを確かめるテスト
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const JS_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'js');

/**
 * 層のフォルダ名と、その層が import してよい層。内側の層ほど、依存できる相手が少ない。
 * js/ 直下のファイルは層に分ける前のコードで、どの層を import してもよい。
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

/**
 * モジュールが import しているファイルを、js/ からの相対パスで返す。
 * @param {string} moduleFile - js/ からの相対パス
 * @returns {string[]}
 */
function listImportedFiles(moduleFile) {
    const source = fs.readFileSync(path.join(JS_ROOT, moduleFile), 'utf8');
    const specifiers = [...source.matchAll(/^\s*import\s[^'"]*['"]([^'"]+)['"]/gm)].map(match => match[1]);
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

describe('モジュールの依存の向き', () => {
    const moduleFiles = listModuleFiles();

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
