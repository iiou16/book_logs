import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { ServerRequestError, StoredDataReadError, StoredDataWriteError } from '../js/adapters/errors.js';
import { requestServerApi } from '../js/adapters/server-api.js';
import { ServerLibraryRepository } from '../js/adapters/server-library-repository.js';
import { createLibrary } from '../js/domain/library.js';

const BOOK = Object.freeze({
    bookId: 'B000000001',
    title: '本',
    authors: '著者A',
    acquiredTime: 1700000000000,
    readStatus: 'READ',
    productImage: '',
    source: 'manual_add',
    addedDate: 1700000000000
});
const LIBRARY = createLibrary([BOOK], null);
const USER_DATA = Object.freeze({ notes: { B000000001: { memo: 'メモ' } }, bookshelves: [], seriesOverrides: {} });
const NOT_INITIALIZED_FAILURE = Object.freeze({ error: { code: 'not_initialized', message: 'まだ取り込んでいません' } });

/**
 * 決まった応答を返し、受けた要求を覚えておく、fetch の代わりの関数を作る。
 * @param {number} status - 応答の状態コード
 * @param {string|null} bodyText - 応答の本文。本文のない応答なら null
 */
function createFetch(status, bodyText) {
    const fetchFunction = async (url, init) => {
        fetchFunction.requests.push({ url, init });
        return new Response(bodyText, { status });
    };
    fetchFunction.requests = [];
    return fetchFunction;
}

/**
 * 呼ばれるたびに、並べた応答を前から 1 つずつ返し、受けた要求を覚えておく、fetch の代わりの関数を作る。
 * @param {Array<{status: number, payload: *}>} responses - 返す応答。payload は JSON にして本文にする
 */
function createSequenceFetch(responses) {
    const remaining = [...responses];
    const fetchFunction = async (url, init) => {
        fetchFunction.requests.push({ url, init });
        const { status, payload } = remaining.shift();
        return new Response(JSON.stringify(payload), { status });
    };
    fetchFunction.requests = [];
    return fetchFunction;
}

/** JSON の本文を返す、fetch の代わりの関数を作る */
function createJsonFetch(status, payload) {
    return createFetch(status, JSON.stringify(payload));
}

/** サーバーに届かないときと同じ失敗をする、fetch の代わりの関数 */
async function failingFetch() {
    throw new TypeError('Failed to fetch');
}

describe('requestServerApi', () => {
    test('本文のある要求は、JSON の本文と Content-Type を付けて送る', async () => {
        const fetchFunction = createFetch(204, null);

        await requestServerApi(fetchFunction, { method: 'PUT', path: 'api/library', body: { library: 1 } });

        const [{ url, init }] = fetchFunction.requests;
        assert.equal(url, 'api/library');
        assert.equal(init.method, 'PUT');
        assert.equal(init.headers['Content-Type'], 'application/json');
        assert.equal(init.body, '{"library":1}');
    });

    test('本文のない要求は、本文も Content-Type も付けず、ブラウザのキャッシュを使わない', async () => {
        const fetchFunction = createJsonFetch(200, {});

        await requestServerApi(fetchFunction, { method: 'GET', path: 'api/library' });

        const [{ init }] = fetchFunction.requests;
        assert.equal(Object.hasOwn(init, 'body'), false);
        assert.equal(Object.hasOwn(init, 'headers'), false);
        assert.equal(init.cache, 'no-store');
    });

    test('応答の本文を、JSON として読んで返す', async () => {
        const payload = await requestServerApi(createJsonFetch(200, { initialized: false }), { method: 'GET', path: 'api/library' });

        assert.deepEqual(payload, { initialized: false });
    });

    test('本文のない応答（204）なら null を返す', async () => {
        const payload = await requestServerApi(createFetch(204, null), { method: 'PUT', path: 'api/library', body: {} });

        assert.equal(payload, null);
    });

    test('サーバーに届かなければ、code が null の ServerRequestError で拒否する', async () => {
        await assert.rejects(requestServerApi(failingFetch, { method: 'GET', path: 'api/library' }), error =>
            error instanceof ServerRequestError && error.code === null && error.cause instanceof TypeError);
    });

    test('サーバーが失敗を返したら、サーバーのメッセージと code を持つ ServerRequestError で拒否する', async () => {
        const fetchFunction = createJsonFetch(409, NOT_INITIALIZED_FAILURE);

        await assert.rejects(requestServerApi(fetchFunction, { method: 'PUT', path: 'api/library', body: {} }), error =>
            error instanceof ServerRequestError && error.code === 'not_initialized'
            && error.message === 'まだ取り込んでいません');
    });

    test('応答が JSON でなければ（ファイルを配るだけのサーバーなど）、ServerRequestError で拒否する', async () => {
        const fetchFunction = createFetch(404, '<html>Not Found</html>');

        await assert.rejects(requestServerApi(fetchFunction, { method: 'GET', path: 'api/library' }), error =>
            error instanceof ServerRequestError && error.code === null && error.cause instanceof SyntaxError);
    });

    test('失敗の応答が決まった形でなければ、code が null の ServerRequestError で拒否する', async () => {
        const fetchFunction = createJsonFetch(500, { message: '形が違う' });

        await assert.rejects(requestServerApi(fetchFunction, { method: 'GET', path: 'api/library' }), error =>
            error instanceof ServerRequestError && error.code === null);
    });
});

describe('ServerLibraryRepository.loadOrNull', () => {
    test('サーバーが、まだ何も取り込んでいないと答えたら null を返す', async () => {
        const repository = new ServerLibraryRepository(createJsonFetch(200, { initialized: false }));

        assert.equal(await repository.loadOrNull(), null);
    });

    test('サーバーが返した蔵書とユーザーデータを読み、冊数の集計は本から数え直す', async () => {
        const payload = {
            initialized: true,
            revision: 'r1',
            library: { books: [BOOK], metadata: { lastImportDate: 1700000000000 } },
            userData: USER_DATA
        };

        const stored = await new ServerLibraryRepository(createJsonFetch(200, payload)).loadOrNull();

        assert.deepEqual(stored.library, createLibrary([BOOK], 1700000000000));
        assert.deepEqual(stored.userData, USER_DATA);
    });

    test('サーバーに届かなければ、StoredDataReadError で拒否する', async () => {
        await assert.rejects(new ServerLibraryRepository(failingFetch).loadOrNull(), error =>
            error instanceof StoredDataReadError && error.cause instanceof ServerRequestError);
    });

    for (const [label, payload] of [
        ['initialized がない', {}],
        ['蔵書がない', { initialized: true, userData: {} }],
        ['蔵書の books が配列でない', { initialized: true, library: { books: {}, metadata: {} }, userData: {} }],
        ['ユーザーデータがオブジェクトでない', { initialized: true, library: { books: [], metadata: {} }, userData: [] }],
        ['ID のない本がある', { initialized: true, library: { books: [{ title: 'ID なし' }], metadata: {} }, userData: {} }],
        ['版がない', { initialized: true, library: { books: [], metadata: { lastImportDate: null } }, userData: {} }]
    ]) {
        test(`サーバーの応答が読める形でなければ（${label}）、StoredDataReadError で拒否する`, async () => {
            const repository = new ServerLibraryRepository(createJsonFetch(200, payload));

            await assert.rejects(repository.loadOrNull(), StoredDataReadError);
        });
    }
});

/** 取り込み済みのデータベースを読んだときの応答。版は LOADED_REVISION */
const LOADED_REVISION = 'r1';
const LOADED_RESPONSE = Object.freeze({
    status: 200,
    payload: {
        initialized: true,
        revision: LOADED_REVISION,
        library: { books: [], metadata: { lastImportDate: null } },
        userData: { notes: {}, bookshelves: [], seriesOverrides: {} }
    }
});
const CONFLICT_FAILURE = Object.freeze({ error: { code: 'conflict', message: 'ほかのタブで書き換えられています' } });

describe('ServerLibraryRepository.save', () => {
    const OLD_LIBRARY = createLibrary([], null);
    const OLD_USER_DATA = Object.freeze({ notes: {}, bookshelves: [], seriesOverrides: {} });
    const PREVIOUS = Object.freeze({ library: OLD_LIBRARY, userData: OLD_USER_DATA });
    const CHANGED = Object.freeze({ library: LIBRARY, userData: USER_DATA });

    /**
     * データベースを読んだ後の保存先と、その fetch の代わりの関数を作る。
     * @param {Array<{status: number, payload: *}>} saveResponses - 読んだ後の要求に、順に返す応答
     */
    async function createLoadedRepository(saveResponses) {
        const fetchFunction = createSequenceFetch([LOADED_RESPONSE, ...saveResponses]);
        const repository = new ServerLibraryRepository(fetchFunction);
        await repository.loadOrNull();
        return { repository, fetchFunction };
    }

    /** 読んだ後に、保存の要求を 1 つ送らせて、その本文を返す */
    async function saveAndReadBody(snapshot) {
        const { repository, fetchFunction } = await createLoadedRepository([{ status: 200, payload: { revision: 'r2' } }]);
        await repository.save(snapshot, PREVIOUS);
        assert.equal(fetchFunction.requests.length, 2);
        assert.equal(fetchFunction.requests[1].init.method, 'PUT');
        return JSON.parse(fetchFunction.requests[1].init.body);
    }

    test('蔵書もユーザーデータも変わっていれば、1 つの要求で両方を送る（R-保存-3）', async () => {
        const body = await saveAndReadBody(CHANGED);

        assert.deepEqual(body.library.books, [BOOK]);
        assert.deepEqual(body.userData, USER_DATA);
    });

    test('ユーザーデータだけが変わっていれば、蔵書は送らない', async () => {
        const body = await saveAndReadBody({ library: OLD_LIBRARY, userData: USER_DATA });

        assert.deepEqual(Object.keys(body).sort(), ['baseRevision', 'userData']);
    });

    test('蔵書だけが変わっていれば、ユーザーデータは送らない', async () => {
        const body = await saveAndReadBody({ library: LIBRARY, userData: OLD_USER_DATA });

        assert.deepEqual(Object.keys(body).sort(), ['baseRevision', 'library']);
    });

    test('どちらも変わっていなければ、要求を送らない', async () => {
        const { repository, fetchFunction } = await createLoadedRepository([]);

        await repository.save(PREVIOUS, PREVIOUS);

        assert.equal(fetchFunction.requests.length, 1);
    });

    test('読んだときの版を添えて保存する', async () => {
        const body = await saveAndReadBody(CHANGED);

        assert.equal(body.baseRevision, LOADED_REVISION);
    });

    test('続けて保存するときは、前の保存でサーバーが返した版を添える', async () => {
        const { repository, fetchFunction } = await createLoadedRepository([
            { status: 200, payload: { revision: 'r2' } }, { status: 200, payload: { revision: 'r3' } }
        ]);
        await repository.save(CHANGED, PREVIOUS);

        await repository.save(PREVIOUS, CHANGED);

        assert.equal(JSON.parse(fetchFunction.requests[2].init.body).baseRevision, 'r2');
    });

    test('ほかから書き換えられていてサーバーが断ったら、サーバーの理由を含む StoredDataWriteError で拒否する', async () => {
        const { repository } = await createLoadedRepository([{ status: 409, payload: CONFLICT_FAILURE }]);

        await assert.rejects(repository.save(CHANGED, PREVIOUS), error =>
            error instanceof StoredDataWriteError && error.message.includes('ほかのタブで書き換えられています')
            && error.cause instanceof ServerRequestError && error.cause.code === 'conflict');
    });

    test('サーバーが断った後も、添える版は変えない（読み込み直すまで、保存は断られ続ける）', async () => {
        const { repository, fetchFunction } = await createLoadedRepository([
            { status: 409, payload: CONFLICT_FAILURE }, { status: 409, payload: CONFLICT_FAILURE }
        ]);
        await assert.rejects(repository.save(CHANGED, PREVIOUS), StoredDataWriteError);

        await assert.rejects(repository.save(CHANGED, PREVIOUS), StoredDataWriteError);

        assert.equal(JSON.parse(fetchFunction.requests[2].init.body).baseRevision, LOADED_REVISION);
    });

    test('サーバーが保存を断ったら、サーバーの理由を含む StoredDataWriteError で拒否する（R-保存-4）', async () => {
        const { repository } = await createLoadedRepository([{ status: 409, payload: NOT_INITIALIZED_FAILURE }]);

        await assert.rejects(repository.save(CHANGED, PREVIOUS), error =>
            error instanceof StoredDataWriteError && error.message.includes('まだ取り込んでいません')
            && !error.message.includes('確かめられませんでした'));
    });

    test('通信が切れて応答を受け取れなければ、保存できたか分からないことを含む StoredDataWriteError で拒否する', async () => {
        const responses = [LOADED_RESPONSE];
        const fetchFunction = async () => {
            if (responses.length === 0) {
                throw new TypeError('Failed to fetch');
            }
            const { status, payload } = responses.shift();
            return new Response(JSON.stringify(payload), { status });
        };
        const repository = new ServerLibraryRepository(fetchFunction);
        await repository.loadOrNull();

        await assert.rejects(repository.save(CHANGED, PREVIOUS), error =>
            error instanceof StoredDataWriteError && error.message.includes('保存できたかどうかを確かめられませんでした'));
    });

    test('応答に版がなければ、StoredDataWriteError で拒否する', async () => {
        const { repository } = await createLoadedRepository([{ status: 200, payload: {} }]);

        await assert.rejects(repository.save(CHANGED, PREVIOUS), StoredDataWriteError);
    });

    test('データベースを読む前に保存しようとしたら、例外を投げる', async () => {
        const repository = new ServerLibraryRepository(createJsonFetch(200, { revision: 'r2' }));

        await assert.rejects(repository.save(CHANGED, PREVIOUS), /保存先を読む前/);
    });
});

describe('ServerLibraryRepository.importData', () => {
    const LEGACY_DATA = Object.freeze({ library: LIBRARY, userData: USER_DATA, knownKindleBookIds: ['K1'] });
    const IMPORTED_REVISION = 'r-imported';

    test('蔵書・ユーザーデータ・確かめ済みの ID・置き換えるかどうかを、1 つの要求で送る（R-移行-2）', async () => {
        const fetchFunction = createJsonFetch(200, { revision: IMPORTED_REVISION });

        await new ServerLibraryRepository(fetchFunction).importData(LEGACY_DATA, { replaceExisting: false });

        const [{ url, init }] = fetchFunction.requests;
        const body = JSON.parse(init.body);
        assert.equal(url, 'api/import');
        assert.equal(init.method, 'POST');
        assert.deepEqual(body.library.books, [BOOK]);
        assert.deepEqual(body.userData, USER_DATA);
        assert.deepEqual(body.knownKindleBookIds, ['K1']);
        assert.equal(body.replaceExisting, false);
    });

    test('確かめ済みの ID がなければ、null のまま送る', async () => {
        const fetchFunction = createJsonFetch(200, { revision: IMPORTED_REVISION });

        await new ServerLibraryRepository(fetchFunction).importData(
            { ...LEGACY_DATA, knownKindleBookIds: null }, { replaceExisting: true }
        );

        const body = JSON.parse(fetchFunction.requests[0].init.body);
        assert.equal(body.knownKindleBookIds, null);
        assert.equal(body.replaceExisting, true);
    });

    test('取り込んだ後の保存には、取り込みでサーバーが返した版を添える', async () => {
        const fetchFunction = createSequenceFetch([
            { status: 200, payload: { revision: IMPORTED_REVISION } }, { status: 200, payload: { revision: 'r-saved' } }
        ]);
        const repository = new ServerLibraryRepository(fetchFunction);
        await repository.importData(LEGACY_DATA, { replaceExisting: false });

        await repository.save({ library: LIBRARY, userData: { ...USER_DATA } }, { library: LIBRARY, userData: USER_DATA });

        assert.equal(JSON.parse(fetchFunction.requests[1].init.body).baseRevision, IMPORTED_REVISION);
    });

    test('サーバーが取り込みを断ったら、StoredDataWriteError で拒否する', async () => {
        const failure = { error: { code: 'already_initialized', message: 'すでに取り込んでいます' } };
        const repository = new ServerLibraryRepository(createJsonFetch(409, failure));

        await assert.rejects(repository.importData(LEGACY_DATA, { replaceExisting: false }), error =>
            error instanceof StoredDataWriteError && error.message.includes('すでに取り込んでいます'));
    });
});
