# タスク: アーキテクチャのリファクタリング

- 作成日: 2026-12-19
- 状態: 承認済み（2026-12-19）・未着手
- 要件: [requirements.md](requirements.md) / 設計: [design.md](design.md)

1 つのタスクを 1 本の PR にする。どのタスクも最新の `develop` からブランチを切り、`develop` に向けて PR を出す。
どのタスクでも、`npm test` と `npm run test:e2e` がすべて通ることを完了の条件に含める（R-テスト-2）。

## 前提

- Issue #10 の修正（変更後商品コードの表示とエクスポート）が `develop` に入っていること。タスク 2 が同じ箇所を書き換え、その E2E テストを振る舞いの確認に使うため

## 第 1 段階: データの層

読書ログ機能と Issue #17 より先に済ませる。

### タスク 1: ES モジュールに変える

- ブランチ: `refactor/es-modules`
- 要件: R-構成-1、R-構成-3
- 内容
  - 7 つのファイルを `import` / `export` を使うモジュールに変え、`index.html` は `js/main.js` だけを読み込む
  - 設計 2.1 のフォルダを作り、今の層に合うファイルだけを移す（`series-manager.js` → `domain/series.js`、`storage-keys.js` → `adapters/`）。中身は変えない
  - ユニットテストを、`import` で読み込む形に直す
  - 依存の向きを確かめるユニットテストを足す（`domain/` はどこも import しない、など）
- 完了の条件: 振る舞いが変わらない。既存のテストが、読み込み方の変更以外は手を入れずに通る

### タスク 2: 本とユーザーデータの形を 1 か所にまとめる

- ブランチ: `refactor/library-file-codec`
- 要件: R-データ-1、R-データ-2、R-保持-3、R-失敗-3
- 内容
  - `domain/book.js` `domain/user-data.js` `domain/library-file.js` `domain/errors.js` を作る
  - `BookManager.normalizeBook`、`BookLogApp.loadData` の変換、`syncFromServer` の変換、`exportUnifiedData` の組み立てを、`library-file.js` の呼び出しに置き換える
  - メモと星評価を `notes` だけに持つ（設計 2.3）
- テスト
  - 全項目を入れたデータが、書き出しと読み込みで元に戻る
  - 古い形式（`asin`、`updatedAsin`、`seriesOverrides` のないファイル）が読める
  - 形が不正なファイルは、どの項目がなぜ不正かを含む `InvalidLibraryFileError` になる
- 完了の条件: 本の項目を並べている場所が、`domain/` の中だけになる

### タスク 3: 保存と読み込みの経路を 1 つにする

- ブランチ: `refactor/library-repository`
- 要件: R-データ-3、R-データ-4、R-保持-2、R-失敗-1、R-失敗-2
- 内容
  - `adapters/local-storage-repository.js` と `adapters/data-file-source.js` を作る
  - 起動時の読み込みを 1 つの流れにまとめ、`BookManager.initialize` と `loadData` が別々に読むのをやめる
  - 失敗の扱いを設計 2.5 のとおりにする
  - 先に、今の起動時の振る舞い（localStorage あり・なし、`library.json` あり・なし・空・壊れている）を E2E テストで固定する
- テスト: 保存先の代わりのオブジェクトを渡したユニットテスト。壊れたデータで起動すると、理由が画面に出る E2E テスト
- 完了の条件: `localStorage` と `fetch('data/...')` を呼ぶのが `adapters/` の中だけになる
- 振る舞いの変更: 壊れたデータを黙って空の蔵書に置き換えていたのを、エラーにする

### タスク 4: 蔵書の状態と操作をまとめる

- ブランチ: `refactor/library-session`
- 要件: R-データ-5、R-構成-5、R-テスト-1
- 内容
  - `usecases/library-session.js` を作り、蔵書とユーザーデータを 1 つの状態として持つ
  - 本と付随データの両方を変える操作（本の削除、商品コードの変更、蔵書のクリア、サーバーデータの適用）を、ドメインの関数とセッションの操作に移す
  - `BookLogApp`、`SeriesEditor`、`HighlightsManager`、共有ページの生成が、セッションを通して状態を読み書きするように直す
  - `usecases/transfer-library.js` にエクスポートとサーバーデータの適用を移す
- テスト: 本を消すとメモ・本棚・並び順・シリーズ設定からも消える、商品コードを変えると付随データが新しい ID に移る、などのユニットテスト
- 完了の条件: `userData` を直接書き換えるコードが `ui/` と `BookLogApp` からなくなる。使われていない `autoSaveUserDataFile` と `AutoSaveManager` を消す

## 第 2 段階: 画面の土台

### タスク 5: エスケープ付きの HTML の組み立てと、確認・通知の窓口

- ブランチ: `refactor/safe-html`
- 要件: R-安全-1、R-安全-2、R-構成-2
- 内容
  - `ui/html.js`（`html` と `setHtml`）と `ui/dialogs.js` を作る
  - `innerHTML` への代入 24 か所を、すべて `html` と `setHtml` に置き換える。`onclick` の属性を `addEventListener` に置き換える
- テスト: `html` のユニットテスト。HTML を含むタイトル・著者・メモ・本棚の名前・商品コードを読み込んでも、スクリプトが動かない E2E テスト。`ui/` に `innerHTML` への直接の代入が残っていないことを確かめるテスト
- 振る舞いの変更: HTML として解釈されていた値が、文字のまま表示される

### タスク 6: 一覧の絞り込みと並び替えを純粋な関数にする

- ブランチ: `refactor/book-list-query`
- 要件: R-テスト-1、R-構成-2
- 内容: `applyFilters` `applySorting` `applySeriesGrouping` とページの切り出しを `domain/book-list.js` に移す
- テスト: 検索、星評価での絞り込み、本棚での絞り込み、各並び順、シリーズでのまとめ、ページの境目のユニットテスト

## 第 3 段階: 画面の分割

1 画面を 1 タスクにする。どのタスクも、先にその画面の E2E テストがあることを確かめ、なければ足す（R-保持-4）。
この段階は、読書ログ機能や Issue #17 と並行して進めてよい。

| タスク | ブランチ | 移すもの | 行き先 |
| --- | --- | --- | --- |
| 7 | `refactor/book-list-view` | 一覧、本のカード、ページ送り、ドラッグでの並び替え、表示の設定 | `ui/book-list-view.js` `ui/book-card.js` |
| 8 | `refactor/book-detail-view` | 本の詳細、編集、メモ、星評価、ハイライト | `ui/book-detail-view.js` `ui/highlights-view.js` |
| 9 | `refactor/series-views` | シリーズ詳細と「シリーズにまとめる」画面 | `ui/series-detail-view.js` `ui/series-editor-view.js` |
| 10 | `refactor/bookshelf-views` | 本棚の管理、本棚の一覧、本棚への追加と削除 | `ui/bookshelf-manager-view.js` `ui/bookshelf-overview-view.js` |
| 11 | `refactor/import-views` | Kindle の取り込み、本の追加（商品コード、Google Books） | `ui/import-view.js` `ui/add-book-view.js` `usecases/import-books.js` `adapters/kindle-file-parser.js` `adapters/google-books-client.js` |
| 12 | `refactor/share-and-transfer-views` | 共有ページ、エクスポート、サーバーデータの適用、蔵書のクリア | `ui/share-view.js` `ui/data-menu-view.js` `adapters/static-page-generator.js` |
| 13 | `refactor/remove-book-log-app` | `js/bookshelf.js` と `js/book-manager.js` の残りを消し、`main.js` を配線だけにする。`window.bookshelf` を消し、E2E テストが内部の状態を読まないように直す。README のプロジェクト構造を直す | `main.js` |

- 完了の条件（各タスク共通）: 移したメソッドが `BookLogApp` から消えている。新しいファイルが 1 つの責任を持ち、200 行を超えるときは理由を設計に書いている

## 進み具合

| タスク | 状態 | PR |
| --- | --- | --- |
| 1〜13 | 未着手 | — |
