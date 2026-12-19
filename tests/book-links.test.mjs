import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
    buildCoverImageUrl, describeCardLinkTargets, describeDetailLinks, describeSharedBookLinks, findCoverImageUrlOrNull,
    findKindleReaderUrlOrNull, findStoreLinkOrNull
} from '../js/ui/book-links.js';

const ASIN = 'B000000001';
const UPDATED_ASIN = 'B000000099';
const AMAZON_COVER_URL = `https://images-na.ssl-images-amazon.com/images/P/${ASIN}.01.L.jpg`;
const KINDLE_BOOK = Object.freeze({ bookId: ASIN, title: 'Kindle の本', source: 'kindle_import', productImage: '' });
const MANUAL_BOOK = Object.freeze({ bookId: ASIN, title: '紙の本', source: 'manual_add', productImage: '' });
const GOOGLE_BOOK = Object.freeze({
    bookId: 'volume12345', title: 'Google の本', source: 'google_books', productImage: 'https://books.example/cover.jpg'
});
/** 商品コードが ASIN の形式でなく、ストアのページも表紙も作れない本 */
const UNLINKABLE_BOOK = Object.freeze({ bookId: 'short', title: 'コードの短い本', source: 'manual_add', productImage: '' });

describe('buildCoverImageUrl', () => {
    test('本に入っている画像の URL が https: なら、その URL を返す', () => {
        assert.equal(buildCoverImageUrl(GOOGLE_BOOK), 'https://books.example/cover.jpg');
    });

    test('本に入っている画像の URL が javascript: なら使わず、商品コードから Amazon の画像の URL を作る', () => {
        assert.equal(buildCoverImageUrl({ ...MANUAL_BOOK, productImage: 'javascript:alert(1)' }), AMAZON_COVER_URL);
    });

    test('変更後商品コードがあれば、そのコードで Amazon の画像の URL を作る', () => {
        assert.equal(
            buildCoverImageUrl({ ...MANUAL_BOOK, updatedBookId: UPDATED_ASIN }),
            `https://images-na.ssl-images-amazon.com/images/P/${UPDATED_ASIN}.01.L.jpg`
        );
    });

    test('画像の URL がなく、商品コードも ASIN の形式でなければ、代わりの画像のパスを返す', () => {
        assert.equal(buildCoverImageUrl(UNLINKABLE_BOOK), 'images/no-cover.png');
    });
});

describe('findCoverImageUrlOrNull', () => {
    test('画像のない本は null を返す', () => {
        assert.equal(findCoverImageUrlOrNull(MANUAL_BOOK), null);
    });

    test('画像のある本は、その画像の URL を返す', () => {
        assert.equal(findCoverImageUrlOrNull(GOOGLE_BOOK), 'https://books.example/cover.jpg');
    });
});

describe('findStoreLinkOrNull', () => {
    test('Google Play Books の本は、Google Books のページを返す', () => {
        assert.deepEqual(findStoreLinkOrNull(GOOGLE_BOOK, 'tag-22'), {
            url: 'https://books.google.co.jp/books/about/?id=volume12345', label: 'Google Books', icon: '📖'
        });
    });

    test('アソシエイトのタグが空なら、タグのない Amazon のページを返す', () => {
        assert.deepEqual(findStoreLinkOrNull(KINDLE_BOOK, ''), {
            url: `https://www.amazon.co.jp/dp/${ASIN}`, label: 'Amazon', icon: '📚'
        });
    });

    test('アソシエイトのタグがあれば、Amazon のページの URL に付ける', () => {
        assert.equal(findStoreLinkOrNull(KINDLE_BOOK, 'tag-22').url, `https://www.amazon.co.jp/dp/${ASIN}?tag=tag-22`);
    });

    test('変更後商品コードがあれば、そのコードの Amazon のページを返す', () => {
        assert.equal(
            findStoreLinkOrNull({ ...KINDLE_BOOK, updatedBookId: UPDATED_ASIN }, '').url,
            `https://www.amazon.co.jp/dp/${UPDATED_ASIN}`
        );
    });

    test('商品コードが ASIN の形式でない本は null を返す', () => {
        assert.equal(findStoreLinkOrNull(UNLINKABLE_BOOK, ''), null);
    });
});

describe('findKindleReaderUrlOrNull', () => {
    test('Kindle インポートの本は、変更後商品コードがあっても、元の商品コードの Kindle for Web の URL を返す', () => {
        assert.equal(
            findKindleReaderUrlOrNull({ ...KINDLE_BOOK, updatedBookId: UPDATED_ASIN }),
            `https://read.amazon.co.jp/?asin=${ASIN}`
        );
    });

    test('手で足した本と Google Play Books の本は null を返す', () => {
        assert.equal(findKindleReaderUrlOrNull(MANUAL_BOOK), null);
        assert.equal(findKindleReaderUrlOrNull(GOOGLE_BOOK), null);
    });

    test('Kindle インポートの本の商品コードが ASIN の形式でなければ、その本を示して例外を投げる', () => {
        assert.throws(() => findKindleReaderUrlOrNull({ ...KINDLE_BOOK, bookId: 'short' }), /bookId=short, title=Kindle の本/);
    });
});

describe('describeCardLinkTargets', () => {
    test('Kindle インポートの本は、表紙の移動先を Kindle for Web にする', () => {
        assert.deepEqual(describeCardLinkTargets(KINDLE_BOOK, ''), {
            coverUrl: `https://read.amazon.co.jp/?asin=${ASIN}`,
            readerUrl: `https://read.amazon.co.jp/?asin=${ASIN}`,
            storeUrl: `https://www.amazon.co.jp/dp/${ASIN}`,
            storeLabel: 'Amazon'
        });
    });

    test('Kindle インポートでない本は、表紙の移動先をストアのページにする', () => {
        assert.deepEqual(describeCardLinkTargets(MANUAL_BOOK, ''), {
            coverUrl: `https://www.amazon.co.jp/dp/${ASIN}`,
            readerUrl: null,
            storeUrl: `https://www.amazon.co.jp/dp/${ASIN}`,
            storeLabel: 'Amazon'
        });
    });

    test('ストアのページを作れない本は、移動しないリンクと「詳細」を返す', () => {
        assert.deepEqual(describeCardLinkTargets(UNLINKABLE_BOOK, ''), {
            coverUrl: '#', readerUrl: null, storeUrl: '#', storeLabel: '詳細'
        });
    });
});

describe('describeDetailLinks', () => {
    test('ストアのページを作れない本は、移動しない「ストア」のリンクを返す', () => {
        assert.deepEqual(describeDetailLinks(UNLINKABLE_BOOK, ''), {
            coverImageUrl: null, storeLink: { url: '#', label: 'ストア', icon: '📖' }, readerUrl: null
        });
    });

    test('Kindle インポートの本は、ストアのリンクと Kindle for Web の URL を返す', () => {
        assert.deepEqual(describeDetailLinks({ ...KINDLE_BOOK, productImage: AMAZON_COVER_URL }, 'tag-22'), {
            coverImageUrl: AMAZON_COVER_URL,
            storeLink: { url: `https://www.amazon.co.jp/dp/${ASIN}?tag=tag-22`, label: 'Amazon', icon: '📚' },
            readerUrl: `https://read.amazon.co.jp/?asin=${ASIN}`
        });
    });
});

describe('describeSharedBookLinks', () => {
    test('画像のない本でも、商品コードから作った表紙の URL を返す', () => {
        assert.deepEqual(describeSharedBookLinks(MANUAL_BOOK, ''), {
            linkUrl: `https://www.amazon.co.jp/dp/${ASIN}`, coverImageUrl: AMAZON_COVER_URL
        });
    });

    test('ストアのページを作れない本は、移動しないリンクを返す', () => {
        assert.equal(describeSharedBookLinks(UNLINKABLE_BOOK, '').linkUrl, '#');
    });
});
