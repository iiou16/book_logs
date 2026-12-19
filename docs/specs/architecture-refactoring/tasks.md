# タスク: アーキテクチャのリファクタリング

- 作成日: 2026-12-19
- 状態: 承認済み（2026-12-19）・未着手
- 要件: [requirements.md](requirements.md) / 設計: [design.md](design.md)

1 つのタスクを 1 本の PR にする。どのタスクも最新の `develop` からブランチを切り、`develop` に向けて PR を出す。
どのタスクでも、`npm test` と `npm run test:e2e` がすべて通ることを完了の条件に含める（R-テスト-2）。
不具合を直すタスクでは、直す前に落ちて直した後に通るテストを足す（R-テスト-3）。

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
  - `domain/book.js` `domain/library-file.js` `domain/errors.js` を作る
  - `BookManager.normalizeBook`、`BookLogApp.loadData` の変換、`syncFromServer` の変換、`exportUnifiedData` の組み立てを、`library-file.js` の呼び出しに置き換える
  - メモと星評価を `notes` だけに持つ（設計 2.3）
  - 本の項目を手で並べている、使われていない `autoSaveUserDataFile` を消す
- テスト
  - 全項目を入れたデータが、書き出しと読み込みで元に戻る
  - 古い形式（`asin`、`updatedAsin`、`seriesOverrides` のないファイル）が読める
  - 形が不正なファイルは、どの項目がなぜ不正かを含む `InvalidLibraryFileError` になる
- 完了の条件: 本の項目を並べている場所が、`domain/book.js` だけになる
- 振る舞いの変更
  - `books` がない、または本のデータが不正な `library.json` は、読み込まずにエラーを出す。「サーバーデータを適用」では適用せず、起動時は起動を止めて理由を画面に出す（今は、本棚や設定だけを読み込むか、空の蔵書で続けていた）
  - ブラウザに保存した蔵書に ID のない本があると、起動を止めて理由を画面に出す（今は、ID のない本として読み込んでいた）。ID のない本を取り込みで新しく作ることも、できなくなる
  - エクスポートで、本にない項目を作った値で埋めない（今は、購入日がなければ今の時刻、読書の状態がなければ `UNREAD` などを書いていた）
  - `updatedBookId` と古い `updatedAsin` の両方がある本は、`updatedBookId` を使う（今は `updatedAsin` を使っていた）

### タスク 3: 保存と読み込みの経路を 1 つにする

- ブランチ: `refactor/library-repository`
- 要件: R-データ-3、R-データ-4、R-データ-6、R-保持-2、R-失敗-1、R-失敗-2
- 内容
  - `adapters/local-storage-repository.js` と `adapters/data-file-source.js` を作る
  - 起動時の読み込みを 1 つの流れにまとめ、`BookManager.initialize` と `loadData` が別々に読むのをやめる
  - 蔵書とユーザーデータの保存（`BookManager.saveLibrary` と `BookLogApp.saveUserData`）を、リポジトリを通す形に直す
  - 両方を書き換える「サーバーデータを適用」は、設計 2.3 の順番（蔵書が先）で続けて保存する。ユーザーデータを書けなかったら、蔵書を保存する前の内容に戻す。ほかの操作は、今は蔵書とユーザーデータを別々の呼び出しで保存している。これらを 1 回の保存にまとめるのは、状態を 1 つにするタスク 4 で行う
  - 呼び出し元で受けられなかった保存の失敗を、`main.js` で受けて知らせる
  - 「サーバーデータを適用」が `library.json` を読む処理も、`data-file-source` を通す
  - 失敗の扱いを設計 2.5 のとおりにする
  - 先に、今の起動時の振る舞い（localStorage あり・なし、`library.json` あり・なし・空・壊れている）を E2E テストで固定する
- テスト: 保存先の代わりのオブジェクトを渡したユニットテスト。壊れたデータで起動すると、理由が画面に出る E2E テスト。1 つめのキーを書いた後に保存が失敗しても、開き直すと本を失わずに起動するテスト
- 完了の条件: 蔵書とユーザーデータについて、`localStorage` と `fetch('data/library.json')` `fetch('data/config.json')` を呼ぶのが `adapters/` の中だけになる。ハイライトのファイル（タスク 8）と Kindle のファイル（タスク 11）の読み込みは、それぞれのタスクで `adapters/` に移す
- 振る舞いの変更
  - ブラウザに保存した蔵書が JSON として壊れているとき、黙って `library.json` に置き換えず、起動を止めて理由を出す
  - `library.json` が JSON として読めないとき、サーバーが 404 以外の失敗を返したとき、黙って空の蔵書で始めず、起動を止めて理由を出す
  - 起動時のエラー表示に、どのデータがなぜ読めないかを添える
  - 保存に失敗したとき、保存できなかったことを知らせる（今は、何も表示されなかった）
  - 蔵書とユーザーデータの両方がブラウザにないとき、`library.json` の取得が 2 回から 1 回になる
  - 起動時に `library.json` から作る蔵書の集計値 `importedFromKindle` を、ファイルに書かれた冊数ではなく本の数にする（「サーバーデータを適用」と同じ数え方にそろえる。この値を読む処理はない）

### タスク 4: 蔵書の状態と操作をまとめる

- ブランチ: `refactor/library-session`
- 要件: R-データ-5、R-構成-5、R-テスト-1
- 内容
  - `usecases/library-session.js` と `domain/user-data.js` を作り、蔵書とユーザーデータを 1 つの状態として持つ
  - `domain/settings.js` に設定のスキーマを作り、既定値を 1 か所にまとめる（設計 2.6）
  - 本と付随データの両方を変える操作（本の削除、商品コードの変更、蔵書のクリア、サーバーデータの適用）を、ドメインの関数とセッションの操作に移す
  - `BookLogApp`、`SeriesEditor`、`HighlightsManager`、共有ページの生成が、セッションを通して状態を読み書きするように直す
  - `usecases/transfer-library.js` にエクスポートとサーバーデータの適用を移す
- テスト: 本を消すとメモ・本棚・並び順・シリーズ設定からも消える、商品コードを変えると付随データが新しい ID に移る、などのユニットテスト
- 完了の条件: `userData` を直接書き換えるコードが `BookLogApp`、`SeriesEditor` からなくなる。使われていない `AutoSaveManager` と、呼び出し元のない別名（`getEffectiveASIN`、`getSeriesByBookAsin`）を消す。`findBookByASIN` は呼び出し元を `findBookById` に直してから消す

## 第 2 段階: 画面の土台

### タスク 5: エスケープ付きの HTML の組み立てと、確認・通知の窓口

- ブランチ: `refactor/safe-html`
- 要件: R-安全-1、R-安全-2、R-安全-3、R-構成-2
- 内容
  - `ui/html.js`（`html` `setHtml` `safeUrl`）と `ui/dialogs.js` を作る
  - `js/` 全体の `innerHTML` への代入 27 か所を、すべて `html` と `setHtml` に置き換える。`onclick` の属性を `addEventListener` に置き換える
  - `alert` `confirm` `prompt` の 61 か所を、`ui/dialogs.js` の呼び出しに置き換える
- テスト: `html` のユニットテスト。HTML を含むタイトル・著者・メモ・本棚の名前・商品コードを読み込んでも、スクリプトが動かない E2E テスト。`js/` 全体で、`ui/html.js` のほかに `innerHTML` への直接の代入と `alert` `confirm` `prompt` の直接の呼び出しが残っていないことを、ソースを調べて確かめるテスト。メモのリンク先が `javascript:` `data:`、URL として解釈できない文字列、引用符を含む URL のときに、リンクにならない・属性の外に出ないテスト
- 振る舞いの変更: HTML として解釈されていた値が、文字のまま表示される。`https:` と `http:` 以外のリンクは、リンクにならない

### タスク 6: 一覧の絞り込みと並び替えを純粋な関数にする

- ブランチ: `refactor/book-list-query`
- 要件: R-テスト-1、R-構成-2
- 内容: `applyFilters` `applySorting` `applySeriesGrouping` とページの切り出しを `domain/book-list.js` に移す
- テスト: 検索、星評価での絞り込み、本棚での絞り込み、各並び順、シリーズでのまとめ、ページの境目のユニットテスト

## 第 3 段階: 画面の分割

1 画面を 1 タスクにする。どのタスクも、先にその画面の E2E テストがあることを確かめ、なければ足す（R-保持-4）。
この段階（タスク 7 以降）は、読書ログ機能や Issue #17 と並行して進めてよい。

| タスク | ブランチ | 移すもの | 行き先 |
| --- | --- | --- | --- |
| 7 | `refactor/book-list-view` | 一覧、本のカード、ページ送り、ドラッグでの並び替え、表示の設定 | `ui/book-list-view.js` `ui/book-card.js` |
| 8 | `refactor/book-detail-view` | 本の詳細、編集、メモ、星評価、ハイライト | `ui/book-detail-view.js` `ui/highlights-view.js`。ハイライトのファイルの読み込みは `adapters/data-file-source.js` |
| 9 | `refactor/series-views` | シリーズ詳細と「シリーズにまとめる」画面 | `ui/series-detail-view.js` `ui/series-editor-view.js` |
| 10 | `refactor/bookshelf-views` | 本棚の管理、本棚の一覧、本棚への追加と削除 | `ui/bookshelf-manager-view.js` `ui/bookshelf-overview-view.js` |
| 11 | `refactor/import-views` | Kindle の取り込み、本の追加（商品コード、Google Books） | `ui/import-view.js` `ui/add-book-view.js` `usecases/import-books.js` `adapters/kindle-file-parser.js` `adapters/google-books-client.js` |
| 12 | `refactor/share-and-transfer-views` | 共有ページ、エクスポート、サーバーデータの適用、蔵書のクリア | `ui/share-view.js` `ui/data-transfer-view.js` `adapters/static-page-generator.js` `adapters/file-download.js` |
| 13 | `refactor/remove-book-log-app` | `js/bookshelf.js` と `js/book-manager.js` の残りを消し、`main.js` を配線だけにする。`window.bookshelf` を消し、E2E テストが内部の状態を読まないように直す。README のプロジェクト構造を直す | `main.js` |

- 完了の条件（各タスク共通）: 移したメソッドが `BookLogApp` から消えている。新しいファイルが 1 つの責任を持ち、200 行を超えるときは理由を設計に書いている

## 進み具合

| タスク | 状態 | PR |
| --- | --- | --- |
| 1 | 完了 | #26 |
| 2 | 完了 | #27 |
| 3 | 実装済み（PR のレビュー中） | — |
| 4〜13 | 未着手 | — |
