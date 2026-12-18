# 設計: アーキテクチャのリファクタリング

- 作成日: 2026-12-19
- 状態: 承認済み（2026-12-19）
- 要件: [requirements.md](requirements.md)

## 1. 今の構成

`index.html` が 7 つのスクリプトを順に読み込み、各ファイルはクラスを `window` に置いて共有している。

| ファイル | 行数 | 中身 |
| --- | --- | --- |
| `js/bookshelf.js` | 3,772 | `BookLogApp`（メソッド 112 個）。下の表のとおり、ほぼすべてを受け持つ |
| `js/book-manager.js` | 882 | 蔵書の保持と保存、読み込み時の変換、Kindle の取り込み、Google Books の問い合わせ、リンクの組み立て |
| `js/series-manager.js` | 521 | シリーズの判定と検証（DOM に触れない。ユニットテストあり） |
| `js/series-editor.js` | 400 | 「シリーズにまとめる」画面。`BookLogApp` のプロパティを直接読み書きする |
| `js/static-bookshelf-generator.js` | 271 | 共有ページの生成 |
| `js/highlights.js` | 269 | ハイライトの読み込みと表示 |
| `js/storage-keys.js` | 77 | localStorage のキーと、旧いキーからの引き継ぎ（ユニットテストあり） |

`BookLogApp` のメソッドを役割で分けると、次のようになる。

| 役割 | メソッド数の目安 | 例 |
| --- | --- | --- |
| 起動、読み込み、イベントの登録 | 6 | `init` `loadData` `setupEventListeners`（1 メソッドで 270 行） |
| 一覧の絞り込み、並び替え、ページ送り | 14 | `applyFilters` `applySorting` `applySeriesGrouping` `setupPagination` |
| 本のカードとドラッグでの並び替え | 10 | `createBookCardElement` `handleDrop` `reorderBooks` |
| 本の詳細、編集、メモ、星評価 | 12 | `showBookDetail`（280 行） `saveBookChanges` `migrateUserData` |
| シリーズ詳細 | 3 | `showSeriesDetail` |
| 本棚の管理と一覧 | 22 | `saveBookshelfForm` `addSeriesToBookshelf` `renderBookshelfOverview` |
| 取り込み | 11 | `importFromFile` `showBookSelectionForImport` |
| 本の追加（商品コード、Google Books） | 13 | `fetchBookInfoFromASIN` `addBookFromGoogle` |
| エクスポート、サーバーデータの適用、クリア | 6 | `exportUnifiedData` `syncFromServer` `clearLibrary` |
| 共有ページ | 6 | `generateStaticPage` |
| 表示の小道具 | 9 | `escapeHtml` `formatMemoForDisplay` `generateStarRating` |

### 分かっている問題

1. **本の形が 3 か所にある**: `BookManager.normalizeBook`、`BookLogApp.syncFromServer`、`BookLogApp.exportUnifiedData` が、
   本の項目をそれぞれ手で並べている
2. **メモと星評価が二重にある**: エクスポートでは本の中に `memo` と `rating` を書く。読み込みでは、
   `normalizeBook` がそれを本に残し、`loadData` が同じ値から `userData.notes` も作る。画面は `notes` だけを使うので、
   本に残った方は古くなる
3. **蔵書を読む経路が 2 つある**: `BookManager.initialize` と `BookLogApp.loadData` が、別々に localStorage と
   `data/library.json` を読む。どちらも失敗を握りつぶして、空のデータで続ける
4. **HTML を文字列の連結で作る**: `innerHTML` への代入が 24 か所、`alert` `confirm` `prompt` が 58 か所ある。
   `onclick="bookshelf.goToPage(...)"` のように、グローバル変数を呼ぶ属性もある
5. **部品が互いの中身に触る**: `SeriesEditor` は `bookshelf.books` `bookshelf.userData` `bookshelf.seriesManager` を
   直接読み、`bookshelf.saveUserData()` `bookshelf.applyFilters()` `bookshelf.updateStats()` を順に呼ぶ
6. **使われていない処理が残っている**: `autoSaveUserDataFile`、`AutoSaveManager`、古い名前の別名（`getEffectiveASIN` など）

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

| 層 | 置くもの | 触れてはいけないもの |
| --- | --- | --- |
| `domain/` | 本、メモ、本棚、並び順、シリーズ、蔵書ファイルの形の定義と検証、例外クラス | DOM、`localStorage`、`fetch`、`alert`、`Date.now()`（時刻は引数で受け取る） |
| `usecases/` | 蔵書の状態を持ち、操作を受けて変え、保存を頼み、変わったことを知らせる。保存先や外部サービスは、インターフェース（JSDoc の `@typedef`）として定義する | 同上 |
| `adapters/` | localStorage への保存、`data/` 以下の読み込み、`library.json` の変換、Google Books の問い合わせ、Kindle のファイルの解析、共有ページの生成、ファイルのダウンロード | DOM の描画 |
| `ui/` | 画面ごとの描画とイベントの受け取り、確認と通知、HTML の組み立て | `localStorage` と `fetch` を直接呼ぶこと |

### 2.2 部品

| 部品 | 層 | 役割 | 満たす要件 |
| --- | --- | --- | --- |
| `domain/book.js` | ドメイン | 本の型（`BookRecord`）、商品コードの形式の判定、リンクと表紙に使う ID の決め方 | R-データ-1 |
| `domain/user-data.js` | ドメイン | メモ、本棚、並び順、設定の型と既定値。本の ID を変える・消すときに、付随データをどう直すか | R-データ-5 |
| `domain/series.js` | ドメイン | 今の `series-manager.js`（判定と検証） | R-保持-1 |
| `domain/library-file.js` | ドメイン | エクスポート形式（`library.json`）と内部の形の相互変換、古い形式の読み替え、検証 | R-データ-1、R-データ-2、R-保持-3 |
| `domain/book-list.js` | ドメイン | 検索、絞り込み、並び替え、シリーズでのまとめ、ページの切り出しを行う純粋な関数 | R-テスト-1 |
| `domain/errors.js` | ドメイン | `InvalidLibraryFileError` `BookNotFoundError` `DuplicateBookError` など | R-失敗-3 |
| `usecases/library-session.js` | ユースケース | 蔵書とユーザーデータを 1 つの状態として持つ。操作（本の追加・編集・削除、メモ、星評価、本棚、並び順、シリーズ設定）を受け、保存し、購読者に知らせる | R-データ-3、R-データ-5、R-構成-5 |
| `usecases/import-books.js` | ユースケース | 取り込む本と今の蔵書を比べ、新規と更新を決める | R-保持-1 |
| `usecases/transfer-library.js` | ユースケース | エクスポート、サーバーデータの適用、蔵書のクリア | R-データ-5 |
| `adapters/local-storage-repository.js` | アダプター | `LibraryRepository` の実装。今の 2 つのキーの形のまま読み書きする | R-データ-4、R-保持-2 |
| `adapters/data-file-source.js` | アダプター | `data/library.json` `data/config.json` とハイライトの読み込み。「ない」と「読めない」を区別する | R-失敗-2 |
| `adapters/google-books-client.js` | アダプター | Google Books の問い合わせ。通信の失敗を固有の例外に変える | R-失敗-3 |
| `adapters/kindle-file-parser.js` | アダプター | Kindle のファイルを `BookRecord` の配列に変える | R-保持-1 |
| `adapters/static-page-generator.js` | アダプター | 今の `static-bookshelf-generator.js` | R-保持-1 |
| `ui/html.js` | 画面 | エスケープ付きの HTML の組み立て（2.4） | R-安全-1 |
| `ui/dialogs.js` | 画面 | `alert` `confirm` `prompt` の窓口 | R-構成-2 |
| `ui/*-view.js` | 画面 | 画面ごとに 1 ファイル。一覧、本のカード、本の詳細、シリーズ詳細、シリーズの編集、本棚の管理、本棚の一覧、取り込み、本の追加、共有、ハイライト | R-構成-4 |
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
 * @property {BookRecord[]} books
 * @property {Object<string, {memo: string, rating: number}>} notes - bookId をキーにしたメモと星評価
 * @property {Bookshelf[]} bookshelves
 * @property {Object<string, string[]>} bookOrder
 * @property {Object<string, SeriesOverride>} seriesOverrides
 * @property {string[]} hiddenBooks
 * @property {Settings} settings
 */
```

- メモと星評価は `notes` だけに持つ。本の中の `memo` と `rating` は、`library.json` の形式としてだけ現れ、
  `domain/library-file.js` が読み込むときに `notes` へ移し、書き出すときに本の中へ戻す
- 項目の一覧は `domain/book.js` と `domain/library-file.js` にだけ書く。項目を足すときに直す場所は、この 2 つとテストになる
- 全項目を入れたスナップショットを書き出して読み込むと元に戻ることを、ユニットテストで確かめる（R-データ-2）。
  項目を足して変換を忘れると、このテストが落ちる

```text
起動:    data-file-source ─┐
         local-storage ────┴→ library-session.load() → スナップショット → 画面が描く
操作:    画面 → library-session.操作() → ドメインの関数で新しいスナップショットを作る
                                        → repository.save() → 購読者（画面）に知らせる
```

保存先のインターフェースは、ユースケースの層に置く。

```js
/**
 * @typedef {Object} LibraryRepository
 * @property {() => Promise<LibrarySnapshot|null>} load - 保存済みのデータ。まだ何も保存していなければ null。壊れていれば例外
 * @property {(snapshot: LibrarySnapshot) => Promise<void>} save
 */
```

localStorage の実装は、今と同じ 2 つのキーに同じ形で書く（R-保持-2）。保存先をサーバーに移すとき（Issue #17）は、
この実装を差し替える。読み書きを非同期にしておくのは、そのためである。

### 2.4 HTML の組み立て

埋め込む値を必ずエスケープする、タグ付きテンプレートを使う（R-安全-1）。

```js
const row = html`<p><strong>著者:</strong> ${book.authors}</p>`;   // 値は自動でエスケープされる
const list = html`<ul>${books.map(book => html`<li>${book.title}</li>`)}</ul>`;  // html`` の結果と配列はそのまま入る
setHtml(container, list);
```

- `html` は「安全な HTML」を表すオブジェクトを返す。埋め込む値が文字列ならエスケープし、
  `html` の結果（とその配列）ならそのまま入れる。エスケープせずに文字列を入れる手段は用意しない
- 要素に入れるのは `setHtml(element, safeHtml)` だけにし、`ui/` で `innerHTML` に直接代入しない。
  直接の代入が残っていないことを、テストでソースを調べて確かめる
- メモの Markdown のリンクは、エスケープした後に、決めた形のリンクだけを `html` で組み立てる
- `onclick="..."` の属性は使わず、`addEventListener` で受ける

### 2.5 失敗の扱い

| 場面 | 今 | これから |
| --- | --- | --- |
| localStorage の蔵書が JSON として壊れている | 黙って `library.json` を読む | 例外。画面に「保存データが壊れている」ことと、直し方を出して止まる |
| `data/library.json` がない（初めての起動） | 空の蔵書 | 空の蔵書（今と同じ） |
| `data/library.json` があるが読めない、形が違う | 空の蔵書で続ける | 例外。どの項目がなぜ不正かを出して止まる |
| 保存に失敗した（容量の上限など） | 例外が上まで届かないことがある | 例外を画面の層で受け、保存できなかったことを出す |

「今」の列は、コードを移す前に E2E テストで確かめ直す。振る舞いを変える点は、PR の本文に書く（R-保持-5）。

## 3. 決めたこと

設計のうち選び方が分かれた点と、採った案（2026-12-19 に決定）。

| # | 決めたこと | 採った案 | 理由 | 採らなかった案 |
| --- | --- | --- | --- | --- |
| 1 | スクリプトの読み込み方 | ES モジュール（`<script type="module">` と `import` / `export`）に変える | 依存が `import` 文として見え、向きをテストで確かめられる。ユニットテストはファイルをそのまま `import` できる。ビルドは要らない | 今のまま `window` に置く。変更は小さいが、依存の向きを確かめにくく、読み込み順を手で保つ必要がある |
| 2 | 状態の持ち方 | `library-session` が 1 つの状態を持ち、変わったら購読者に知らせる | `saveUserData(); applyFilters(); updateStats();` のような、呼び忘れると画面が古くなる並びをなくせる | 今のまま、操作のたびに画面側が更新を呼ぶ |
| 3 | 進める順番 | データの層（タスク 1〜4）を先に済ませ、読書ログ機能と Issue #17 はその上に作る。画面の分割（タスク 5 以降）は、それらと並行して進めてよい | 読書ログも #17 も、データの読み書きを変える。先に 1 か所にまとめておくと、足す場所が 1 つで済む | 画面の分割まで全部終えてから機能に進む。安全だが、機能の追加が遅れる |
| 4 | 握りつぶしていた失敗の扱い | 2.5 のとおり、例外にして画面に出す | 開発フェーズでは、問題を早く見つけることを優先する | 今の振る舞いを保つ |

### ES モジュールにするときの注意

- `file://` では動かない。今も `data/` を `fetch` で読むため HTTP での配信が前提で、条件は変わらない
- `js/` に `package.json`（`{"type": "module"}`）を置き、Node.js でもモジュールとして読めるようにする。
  ユニットテストは `import` で読み込み、`new Function('window', source)` で読む今の方法はやめる
- E2E テストと移行中の画面が使う `window.bookshelf` は、画面の分割が終わるまで `main.js` が置く。
  分割が終わったら、テストが内部の状態を読まないように直して、消す

## 4. 移し方

- 1 回の PR で動かすのは 1 つの役割だけにする。移す前に、その役割の E2E テストがあることを確かめ、なければ先に足す（R-保持-4）
- 移すときは、まずドメインとユースケースに純粋な関数として切り出してユニットテストを書き、
  次に `BookLogApp` の中身をその呼び出しに置き換え、最後に画面の部分を `ui/` のファイルに移す
- 移し終えたメソッドは `BookLogApp` から消す。新旧を並べて残さない
- 使われていない処理（1 章の 6）は、呼び出し元がないことを確かめて消す

順番と完了の条件は [tasks.md](tasks.md) に書く。
