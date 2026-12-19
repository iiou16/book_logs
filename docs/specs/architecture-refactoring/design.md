# 設計: アーキテクチャのリファクタリング

- 作成日: 2026-12-19
- 状態: 承認済み（2026-12-19）
- 要件: [requirements.md](requirements.md)

## 1. 今の構成

`index.html` が 7 つのスクリプトを順に読み込み、各ファイルはクラスを `window` に置いて共有している。

| ファイル | 行数 | 中身 |
| --- | --- | --- |
| `js/bookshelf.js` | 3,772 | `BookLogApp`（メソッド 110 個）。下の表のとおり、ほぼすべてを受け持つ |
| `js/book-manager.js` | 882 | 蔵書の保持と保存、読み込み時の変換、Kindle の取り込み、Google Books の問い合わせ、リンクの組み立て |
| `js/series-manager.js` | 521 | シリーズの判定と検証（DOM に触れない。ユニットテストあり） |
| `js/series-editor.js` | 400 | 「シリーズにまとめる」画面。`BookLogApp` のプロパティを直接読み書きする |
| `js/static-bookshelf-generator.js` | 271 | 共有ページの生成 |
| `js/highlights.js` | 269 | ハイライトの読み込みと表示 |
| `js/storage-keys.js` | 77 | localStorage のキーと、旧いキーからの引き継ぎ（ユニットテストあり） |

`BookLogApp` のメソッドを役割で分けると、次のようになる。

| 役割 | 例 |
| --- | --- |
| 起動、読み込み、イベントの登録 | `init` `loadData` `setupEventListeners`（1 メソッドで 270 行） |
| 一覧の絞り込み、並び替え、ページ送り | `applyFilters` `applySorting` `applySeriesGrouping` `setupPagination` |
| 本のカードとドラッグでの並び替え | `createBookCardElement` `handleDrop` `reorderBooks` |
| 本の詳細、編集、メモ、星評価 | `showBookDetail`（272 行） `saveBookChanges` `migrateUserData` |
| シリーズ詳細 | `showSeriesDetail` |
| 本棚の管理と一覧 | `saveBookshelfForm` `addSeriesToBookshelf` `renderBookshelfOverview` |
| 取り込み | `importFromFile` `showBookSelectionForImport` |
| 本の追加（商品コード、Google Books） | `fetchBookInfoFromASIN` `addBookFromGoogle` |
| エクスポート、サーバーデータの適用、クリア | `exportUnifiedData` `syncFromServer` `clearLibrary` |
| 共有ページ | `generateStaticPage` |
| 表示の小道具 | `escapeHtml` `formatMemoForDisplay` `generateStarRating` |

### 分かっている問題

1. **本の形が 3 か所にある**: `BookManager.normalizeBook`、`BookLogApp.syncFromServer`、`BookLogApp.exportUnifiedData` が、
   本の項目をそれぞれ手で並べている
2. **メモと星評価が二重にある**: エクスポートでは本の中に `memo` と `rating` を書く。読み込みでは、
   `normalizeBook` がそれを本に残し、`loadData` が同じ値から `userData.notes` も作る。画面は `notes` だけを使うので、
   本に残った方は古くなる
3. **蔵書を読む経路が 2 つある**: `BookManager.initialize` と `BookLogApp.loadData` が、別々に localStorage と
   `data/library.json` を読む。`BookManager.initialize` は、localStorage の蔵書が壊れていても `library.json` が読めなくても、
   失敗を握りつぶして続ける。`loadData` は、`library.json` の読み込みの失敗を握りつぶして既定のデータで続ける
   （localStorage のユーザーデータが壊れているときは例外になり、画面に出る）
4. **HTML を文字列の連結で作る**: `innerHTML` への代入が 27 か所（`bookshelf.js` に 24、`series-editor.js` に 2、`highlights.js` に 1）、
   `alert` `confirm` `prompt` が 61 か所（`bookshelf.js` に 58、`series-editor.js` に 3）ある。
   `onclick="bookshelf.goToPage(...)"` のように、グローバル変数を呼ぶ属性もある
5. **部品が互いの中身に触る**: `SeriesEditor` は `bookshelf.books` `bookshelf.seriesGroups` `bookshelf.bookToSeriesMap`
   `bookshelf.seriesManager` を直接読み、`bookshelf.userData.seriesOverrides` を直接書き換えたうえで、
   `saveUserData()` `reloadBooksAndSeries()` `applyFilters()` `updateStats()` を順に呼ぶ。
   `HighlightsManager` も `bookshelf.books` を直接読む
6. **使われていない処理が残っている**: `autoSaveUserDataFile`、`AutoSaveManager`、呼び出し元のない古い名前の別名
   （`getEffectiveASIN`、`getSeriesByBookAsin`）。同じ別名でも `findBookByASIN` は共有ページの生成が使っている

## 2. 目指す構成

### 2.1 層とフォルダ

```text
js/
├── main.js                 起動の配線だけ（部品を作ってつなぐ）
├── domain/                 ドメイン: 何であるか。ほかのどの層も import しない
├── usecases/               ユースケース: 何をするか。domain だけを import する
├── adapters/               アダプター: 外とのやり取り。domain と usecases を import する
└── ui/                     画面: DOM の描画と操作。すべての層を import してよい
```

依存の向きは `ui → adapters → usecases → domain` の一方向（R-構成-1、R-構成-2）。

層の分け方は、開発ガイドライン（`.claude/rules/dev-guidelines/02-architecture.md`）の層構成に従う。フォルダ名との対応は次のとおり。

| フォルダ | ガイドラインの層 |
| --- | --- |
| `domain/` | Entities（ドメイン層） |
| `usecases/` | Use Cases（アプリケーション層） |
| `adapters/` | Interface Adapters（インターフェース適合層） |
| `ui/` と `main.js` | Frameworks & Drivers（最外層）。`main.js` がエントリーポイント |

| 層 | 置くもの | 触れてはいけないもの |
| --- | --- | --- |
| `domain/` | 本、メモ、本棚、並び順、シリーズ、蔵書ファイルの形の定義と検証、例外クラス | DOM、`localStorage`、`fetch`、`alert`、`Date.now()`（時刻は引数で受け取る） |
| `usecases/` | 蔵書の状態を持ち、操作を受けて変え、保存を頼み、変わったことを知らせる。保存先や外部サービスは、インターフェース（JSDoc の `@typedef`）として定義する | 同上 |
| `adapters/` | localStorage への保存、`data/` 以下の読み込み、`library.json` の変換、Google Books の問い合わせ、Kindle のファイルの解析、ファイルのダウンロード | DOM の描画 |
| `ui/` | 画面ごとの描画とイベントの受け取り、確認と通知、HTML の組み立て（共有ページの HTML を含む） | `localStorage` と `fetch` を直接呼ぶこと |

### 2.2 部品

| 部品 | 層 | 役割 | 満たす要件 |
| --- | --- | --- | --- |
| `domain/book.js` | ドメイン | 本の型（`BookRecord`）、商品コードの形式の判定、リンクと表紙に使う ID の決め方 | R-データ-1 |
| `domain/library.js` | ドメイン | 蔵書（本の一覧と、本から数える集計）の型。本を足す・書き換える・消す関数 | R-データ-5 |
| `domain/user-data.js` | ドメイン | メモ、本棚、並び順の型と、それを変える関数。本の ID を変える・消すときに、付随データをどう直すか | R-データ-5 |
| `domain/settings.js` | ドメイン | 表示の設定のスキーマ（項目、型、取りうる値、既定値）と、読み込み直後の検証（2.6） | R-構成-2 |
| `domain/series.js` | ドメイン | 今の `series-manager.js`（判定と検証） | R-保持-1 |
| `domain/library-file.js` | ドメイン | エクスポート形式（`library.json`）と内部の形の相互変換、古い形式の読み替え、検証 | R-データ-1、R-データ-2、R-保持-3 |
| `domain/book-list.js` | ドメイン | 検索、絞り込み、並び替え、シリーズでのまとめ、ページの切り出し、共有ページに載せる本棚の本の並びを行う純粋な関数 | R-テスト-1 |
| `domain/highlights.js` | ドメイン | ハイライトのファイル（Markdown）から、本文と位置を取り出す純粋な関数 | R-テスト-1 |
| `domain/errors.js` | ドメイン | `InvalidBookRecordError` `InvalidLibraryFileError` `BookNotFoundError` `DuplicateBookError` など | R-失敗-3 |
| `usecases/library-session.js` | ユースケース | 蔵書とユーザーデータを 1 つの状態として持つ。操作（本の追加・編集・削除、メモ、星評価、本棚、並び順、シリーズ設定）を受け、保存し、購読者に知らせる | R-データ-3、R-データ-5、R-構成-5 |
| `usecases/highlights-loader.js` | ユースケース | 本のハイライトを、一覧表とファイルから読み込む。読み込めた本は覚えておき、読み直さない | R-保持-1 |
| `usecases/import-books.js` | ユースケース | 取り込む本と今の蔵書を比べ、蔵書にない本だけを足す | R-保持-1 |
| `usecases/transfer-library.js` | ユースケース | 蔵書とユーザーデータをまるごと出し入れする操作（蔵書と設定のエクスポート、蔵書ファイルの適用、蔵書のクリア） | R-データ-5 |
| `adapters/storage-keys.js` | アダプター | 今の `storage-keys.js`（localStorage のキーと、旧いキーからの引き継ぎ） | R-保持-2 |
| `adapters/local-storage-repository.js` | アダプター | `LibraryRepository` の実装。今の 2 つのキーの形のまま読み書きする | R-データ-4、R-保持-2 |
| `adapters/data-file-source.js` | アダプター | `data/library.json` `data/config.json` とハイライト、共有ページのテンプレートの読み込み。「ない」と「読めない」を区別する | R-失敗-2 |
| `adapters/errors.js` | アダプター | 保存先やファイルとのやり取りの失敗を表す例外（`CorruptStoredDataError` `StoredDataWriteError` `DataFileReadError` `KindleFileFormatError` `GoogleBooksRequestError`） | R-失敗-3 |
| `adapters/google-books-client.js` | アダプター | Google Books の問い合わせ。通信の失敗を固有の例外に変える | R-失敗-3 |
| `adapters/kindle-file-parser.js` | アダプター | Kindle のファイルを `BookRecord` の配列に変える | R-保持-1 |
| `ui/static-page-html.js` | 画面 | 今の `static-bookshelf-generator.js` のうち、共有ページの HTML の組み立て。`ui/html.js` でエスケープするため、画面の層に置く | R-保持-1、R-安全-1 |
| `adapters/file-download.js` | アダプター | エクスポートしたデータや共有ページを、ファイルとしてダウンロードさせる | R-保持-1 |
| `ui/html.js` | 画面 | エスケープ付きの HTML の組み立て（2.4） | R-安全-1 |
| `ui/memo-html.js` | 画面 | メモの表示。`[文字](URL)` のリンクと改行を HTML にする | R-安全-3 |
| `ui/dialogs.js` | 画面 | 通知（`alert`）と確認（`confirm`）の窓口。`prompt` は使っていないので、口を作らない | R-構成-2 |
| `ui/*-view.js` | 画面 | 画面ごとに 1 ファイル。一覧、本の詳細、シリーズ詳細、シリーズの編集、本棚の管理、本棚の一覧、取り込み、本の追加、共有、データの出し入れ（エクスポート、サーバーデータの適用、蔵書のクリア）、ハイライト。複数の画面が使う本のカードは `ui/book-card.js` に置く。本の詳細は、HTML の組み立てを `ui/book-detail-html.js` に、編集欄の読み取りと確かめを `ui/book-edit-form.js` に分ける。シリーズの編集は、チェックと巻数欄の状態と、一覧に出す本の求め方を、画面の要素に触れない `ui/series-editor-selection.js` に分ける。`ui/series-editor-view.js` は 200 行を超える（約 280 行）。残っているのは、画面の骨組みの HTML、入力とボタンの配線、保存の流れで、どれも 1 つの画面を開いてから閉じるまでの状態（開いている要素、選択の状態）を共有するため、これ以上は分けない。本棚は、管理画面（`ui/bookshelf-manager-view.js`、ドラッグでの並べ替えは `ui/bookshelf-drag-reorder.js`）、本棚の一覧（`ui/bookshelf-overview-view.js`）、本やシリーズを本棚に足す・外す操作（`ui/bookshelf-membership.js`）に分ける。本棚を映す画面は、`LibrarySession` を購読して、本棚が変わったときに自分で描き直す。本を手で足す画面は、商品コードの欄（`ui/product-code-book-form.js`）と Google Play Books の欄（`ui/google-book-form.js`）を分け、画面（`ui/add-book-view.js`）は、開閉・タブ・蔵書に足して結果を出すことを受け持つ。一覧のうち、ページ送りは `ui/pagination-view.js`、ドラッグでの並べ替えは `ui/book-drag-reorder.js` に分ける。`ui/book-list-view.js` は 200 行を超える（約 250 行）。一覧の条件（本棚、検索、星評価、並び順、ページ、表示の設定）は 1 つの状態としてまとめて変わり、どれを変えても同じ描き直しに行き着くので、分けずに 1 つにしている | R-構成-4 |
| `usecases/series-catalog.js` | ユースケース | 蔵書から判定した今のシリーズを持ち、蔵書か手動のシリーズ設定が変わるたびに判定し直す | R-構成-5 |
| `ui/book-links.js` | 画面 | 本の表紙の URL と、ストアや Kindle for Web へのリンクを組み立てる純粋な関数。データの URL を `ui/html.js` で確かめるため、画面の層に置く | R-テスト-1、R-安全-1 |
| `ui/startup-view.js` | 画面 | 読み込み中の表示と、起動に失敗した理由の表示 | R-失敗-1 |
| `ui/operation-failure-notice.js` | 画面 | 画面のどこにも受けられなかった操作の失敗を、利用者に知らせる | R-失敗-1 |
| `ui/lazy-image-loader.js` `ui/book-count-view.js` `ui/bookshelf-selector-view.js` | 画面 | 表紙画像の遅延読み込み、蔵書の冊数の表示、一覧に出す本棚を選ぶ欄 | R-構成-4 |
| `main.js` | 画面 | 部品を作ってつなぎ、起動時の失敗を画面に出す | R-失敗-1 |

### 2.3 データの形と流れ

内部では、蔵書とユーザーデータを 1 つのスナップショットとして扱う。

```js
/**
 * @typedef {Object} BookRecord
 * @property {string} bookId - 本を見分ける ID（ASIN、ISBN-10、Google Books のボリューム ID）
 * @property {string} title
 * @property {string} authors
 * @property {number} acquiredTime - 購入日（ミリ秒）
 * @property {string} readStatus - 'READ' または 'UNKNOWN'
 * @property {string} productImage - 表紙画像の URL。なければ空文字
 * @property {string} source - 'kindle_import' 'manual_add' 'google_books' など
 * @property {number} addedDate - 蔵書に足した日時（ミリ秒）
 * @property {string} [updatedBookId] - 変更後商品コード。あるときだけ付く
 */

/**
 * @typedef {Object} LibrarySnapshot
 * @property {{books: BookRecord[], metadata: LibraryMetadata}} library - 蔵書。metadata は books から数えた集計
 * @property {UserData} userData - 本棚・メモ・星評価・並び順・シリーズ設定・表示の設定
 */

/**
 * @typedef {Object} UserData
 * @property {Bookshelf[]} bookshelves
 * @property {Object<string, {memo: string, rating: number}>} notes - bookId をキーにしたメモと星評価
 * @property {Object<string, string[]>} bookOrder
 * @property {Object<string, SeriesOverride>} seriesOverrides
 * @property {Settings} settings
 * @property {string[]} [hiddenBooks] - 古いデータにだけある
 */
```

- スナップショットは、蔵書とユーザーデータの 2 つに分けて持つ。保存先の 2 つのキーと同じ分け方にして、
  保存のたびの変換をなくし、変わったほうだけを書けるようにするためである
- スナップショットは凍結する。画面のコードが直接書き換えると例外になり、操作を通さない変更を見逃さない
- メモと星評価は `notes` だけに持つ。本の中の `memo` と `rating` は、`library.json` の形式としてだけ現れ、
  `domain/library-file.js` が読み込むときに `notes` へ移し、書き出すときに本の中へ戻す
- 本の項目の一覧は `domain/book.js` の `BOOK_FIELDS` にだけ書く。読み込みも書き出しも、この一覧を使って項目を写す。
  項目を足すときに直す場所は、`BOOK_FIELDS` と型の定義とテストになる
- 全項目を入れたスナップショットを書き出して読み込むと元に戻ることを、ユニットテストで確かめる（R-データ-2）。
  項目を足して変換を忘れると、このテストが落ちる

```text
起動:    local-storage ────┐
         data-file-source ─┴→ openLibrarySession() → スナップショット → 画面が描く
操作:    画面 → library-session.操作() → ドメインの関数で新しいスナップショットを作る
                                        → repository.save() → スナップショットを入れ替える → 購読者（画面）に知らせる
```

- 操作は、保存できてからスナップショットを入れ替える。保存に失敗したら、スナップショットは変えず、購読者にも知らせない。
  セッションが持つ状態は、いつも保存先にある内容と同じになる
- 操作は呼んだ順に 1 つずつ行う。前の操作の保存が終わってから、その結果の上に次の操作を重ねる

保存先のインターフェースは、ユースケースの層に置く。

```js
/**
 * @typedef {Object} LibraryRepository
 * @property {() => Promise<{library: Library|null, userData: Object|null}>} load - 保存済みのデータ。
 *     蔵書とユーザーデータのそれぞれについて、まだ保存していなければ null。壊れていれば例外
 * @property {(snapshot: LibrarySnapshot, previous: LibrarySnapshot) => Promise<void>} save - snapshot を保存する。
 *     previous は直前の状態で、変わったほうだけを書くために使ってよい。保存できなければ例外を投げ、保存先を previous の内容のままにする
 */
```

`load` が蔵書とユーザーデータを別々に返すのは、片方だけが保存されている状態があり、
保存していないほうだけを `data/library.json` から補うためである。

localStorage の実装は、今と同じ 2 つのキーに同じ形で書く（R-保持-2）。保存先をサーバーに移すとき（Issue #17）は、
この実装を差し替える。読み書きを非同期にしておくのは、そのためである。

#### 2 つのキーに分けて書くことへの備え

localStorage には、2 つのキーをまとめて書く手段がない。1 つめを書いた後に失敗すると（容量の上限、ページを閉じた）、
蔵書とユーザーデータの世代がずれる。保存先を移す（Issue #17）までの間、次の決まりで、ずれてもデータを失わないようにする（R-データ-6）。

- **書く順番**: 蔵書（`bookLog_library`）を先に、ユーザーデータ（`bookLog_userData`）を後に書く。
  途中で失敗したときに残るずれを、「ユーザーデータが、蔵書にない本の ID を指している」「蔵書にある本の付随データがまだない」の
  2 通りに限るためである。どちらも、本そのものは失わない
- **蔵書をまるごと入れ替える保存は、失敗したら元に戻す**: 「サーバーデータを適用」のように蔵書とユーザーデータの両方を入れ替えるとき、
  ユーザーデータを書けなかったら、蔵書を保存する前の内容に戻す。入れ替え前後の蔵書は別物で、新しい蔵書と古いユーザーデータの組は
  上の 2 通りのずれに収まらないためである
- **保存は 1 つずつ**: 前の保存が終わる前に次の保存を始めない。セッションが操作を順に並べる
- **変わったほうだけを書く**: 蔵書とユーザーデータのうち、直前の状態と同じオブジェクトのままのものは書かない。
  メモを 1 つ書くたびに蔵書の全体を書き直さないためである
- **読み込みはずれを許す**: 蔵書にない本の ID を指すメモ、本棚の中身、並び順、シリーズ設定があっても、エラーにしない。
  データには残したまま、表示と集計の対象から外す。付随データのない本は、メモなし・星評価なしの本として扱う
- **失敗は知らせる**: 保存の失敗は例外にして画面に出す（2.5）。セッションの状態は変えない。
  画面には操作した値が残ることがあるので、再読み込みを促す

### 2.4 HTML の組み立て

埋め込む値を必ずエスケープする、タグ付きテンプレートを使う（R-安全-1）。

```js
const row = html`<p><strong>著者:</strong> ${book.authors}</p>`;   // 値は自動でエスケープされる
const list = html`<ul>${books.map(book => html`<li>${book.title}</li>`)}</ul>`;  // html`` の結果と配列はそのまま入る
setHtml(container, list);
```

- `html` は「安全な HTML」を表すオブジェクトを返す。埋め込む値が文字列ならエスケープし、
  `html` の結果（とその配列）ならそのまま入れる。エスケープせずに文字列を入れる手段は用意しない。
  数値は文字にし、`null` と `undefined` は何も出さない。それ以外（真偽値、オブジェクト）は `InvalidHtmlValueError` にし、`ui/operation-failure-notice.js` が利用者に知らせる
- 値を置けるのは、要素の内容と、引用符で囲んだ属性値だけにする。属性ごと出し分けるとき（`style="..."` を付ける・付けない）は、
  属性は地の文に書き、値だけを出し分ける
- 要素に入れるのは `setHtml(element, safeHtml)` だけにし、`js/` のほかの場所で `innerHTML` に直接代入しない。
  中身を空にするときは `replaceChildren()` を使う。
  直接の代入が残っていないことを、テストでソースを調べて確かめる
- メモの Markdown のリンクは、`ui/memo-html.js` が、決めた形のリンクだけを `html` で組み立てる
- 共有ページは HTML のファイルとして書き出す。これも `html` で組み立て、テンプレートに入れる値をすべてエスケープする
- エスケープだけでは、リンク先の安全は守れない（`javascript:` で始まる URL は、エスケープしても動く）。
  データ由来の URL を `href` や `src` に入れるときは、`safeUrlOrNull(value)` を通す（R-安全-3）。`safeUrlOrNull` は絶対 URL として解釈でき、
  種類が `https:` か `http:` のものだけを通し、それ以外は `null` を返す。`null` のときは、リンクにせず文字のまま表示する。
  表紙画像は、商品コードから作る URL か代わりの画像に切り替える。
  対象は、メモのリンク、表紙画像の URL、ストアへのリンク、共有ページの URL
- `onclick="..."` の属性は使わず、`addEventListener` で受ける

### 2.5 失敗の扱い

| 場面 | 今 | これから |
| --- | --- | --- |
| localStorage のユーザーデータが JSON として壊れている | 例外になり、「データの読み込みに失敗しました」と出る | 例外。どのデータが壊れているかと、直し方を出して止まる |
| localStorage の蔵書が JSON として壊れている | 黙って `library.json` を読む | 例外。画面に「保存データが壊れている」ことと、直し方を出して止まる |
| `data/library.json` がない（初めての起動） | 空の蔵書 | 空の蔵書（今と同じ） |
| `data/library.json` があるが読めない、形が違う | 空の蔵書で続ける | 例外。どの項目がなぜ不正かを出して止まる |
| ハイライトの一覧表（`data/highlights-index.json`）がない、一覧表にその本がない | ハイライトなし | ハイライトなし（今と同じ） |
| ハイライトの一覧表が読めない、一覧表にあるファイルがない | ハイライトなしと表示する | ハイライトの欄に、読めなかったことと理由を出す。本の詳細のほかの欄は使える |
| 保存に失敗した（容量の上限など） | 例外が上まで届かないことがある | 例外を画面の層で受け、保存できなかったことを出す |

「今」の列は、コードを移す前に E2E テストで確かめ直す。振る舞いを変える点は、PR の本文に書く（R-保持-5）。

### 2.6 設定の既定値

今は、表示の設定の既定値が 3 か所に分かれている。`getDefaultSettings()`、`data/config.json`、
使う場所ごとの `|| 'medium'` や `|| 50` である。ガイドライン（`05-configuration.md`）は、既定値をコードの中に散らさず、
設定スキーマで定義し、読み込み直後に検証することを求めている。

- 設定の項目、型、取りうる値、既定値を、`domain/settings.js` のスキーマ 1 か所に定義する
- 設定を読み込んだ直後に、スキーマで検証して既定値を補う。不正な値は、どの項目がなぜ不正かを含む例外にする
- 使う側は、補い終えた設定を受け取る。使う場所で `|| 既定値` と書かない
- `data/config.json` は、利用者が設定を決めるためのファイルとして残す。設定は、既定値、保存済みの設定、`data/config.json` の順に重ね、
  後のものを優先する（今と同じ優先順）
- スキーマにない項目は、確かめずにそのまま持つ。古いデータにある、今は使っていない項目を落とさないためである

これはタスク 4 で行う。

`domain/user-data.js` は 200 行を超える。ユーザーデータを変える関数を 1 か所に集めたもので、
どの関数も同じ抽象化の高さにあり、半分以上が説明のコメントである。本棚、メモ、並び順で分けると、
本の ID を変える・消すときに全部をまとめて直す関数の置き場がなくなるため、分けない。`usecases/library-session.js` も同じ理由で 200 行を超える。

`main.js` も 200 行を超える。中身は、部品を作って、互いの呼び出しをつなぐ処理だけで、判定や計算を持たない。
画面は互いを呼び合うため、つなぐ処理をファイルに分けると、どの画面がどの画面を呼ぶかを 1 か所で読めなくなるので、分けない。
作った部品は 1 つの入れ物（`AppParts`）に置き、後から作る画面も、呼ばれる時点でそこから引けるようにする。

## 3. 決めたこと

設計のうち選び方が分かれた点と、採った案（2026-12-19 に決定）。

| # | 決めたこと | 採った案 | 理由 | 採らなかった案 |
| --- | --- | --- | --- | --- |
| 1 | スクリプトの読み込み方 | ES モジュール（`<script type="module">` と `import` / `export`）に変える | 依存が `import` 文として見え、向きをテストで確かめられる。ユニットテストはファイルをそのまま `import` できる。ビルドは要らない | 今のまま `window` に置く。変更は小さいが、依存の向きを確かめにくく、読み込み順を手で保つ必要がある |
| 2 | 状態の持ち方 | `library-session` が 1 つの状態を持ち、変わったら購読者に知らせる | `saveUserData(); applyFilters(); updateStats();` のような、呼び忘れると画面が古くなる並びをなくせる | 今のまま、操作のたびに画面側が更新を呼ぶ |
| 3 | 進める順番 | データの層（タスク 1〜4）を先に済ませ、読書ログ機能と Issue #17 はその上に作る。画面の分割（タスク 7 以降）は、それらと並行して進めてよい | 読書ログも #17 も、データの読み書きを変える。先に 1 か所にまとめておくと、足す場所が 1 つで済む | 画面の分割まで全部終えてから機能に進む。安全だが、機能の追加が遅れる |
| 4 | 握りつぶしていた失敗の扱い | 2.5 のとおり、例外にして画面に出す | 開発フェーズでは、問題を早く見つけることを優先する | 今の振る舞いを保つ |

### ES モジュールにするときの注意

- `file://` では動かない。今も `data/` を `fetch` で読むため HTTP での配信が前提で、条件は変わらない
- `js/` に `package.json`（`{"type": "module"}`）を置き、Node.js でもモジュールとして読めるようにする。
  ユニットテストは `import` で読み込み、`new Function('window', source)` で読む今の方法はやめる
- アプリの部品を `window` に置かない。E2E テストは、画面の表示、ブラウザに保存されたデータ、エクスポートしたファイルで確かめる

## 4. 移し方

- 1 回の PR で動かすのは 1 つの役割だけにする。移す前に、その役割の E2E テストがあることを確かめ、なければ先に足す（R-保持-4）
- 移すときは、まずドメインとユースケースに純粋な関数として切り出してユニットテストを書き、
  次に `BookLogApp` の中身をその呼び出しに置き換え、最後に画面の部分を `ui/` のファイルに移す
- 移し終えたメソッドは `BookLogApp` から消す。新旧を並べて残さない
- 使われていない処理（1 章の 6）は、呼び出し元がないことを確かめて消す

順番と完了の条件は [tasks.md](tasks.md) に書く。
