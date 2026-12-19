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
  - `usecases/library-session.js`、`domain/library.js`、`domain/user-data.js` を作り、蔵書とユーザーデータを 1 つの状態として持つ。状態は凍結し、直接書き換えると例外になるようにする
  - `domain/settings.js` に設定のスキーマを作り、既定値を 1 か所にまとめる（設計 2.6）
  - 本と付随データの両方を変える操作（本の削除、商品コードの変更、蔵書のクリア、サーバーデータの適用）を、ドメインの関数とセッションの操作に移す
  - `BookLogApp`、`BookManager`、`SeriesEditor`、共有ページの生成が、セッションを通して状態を読み書きするように直す。`HighlightsManager` は蔵書を読むだけで、書き換えない
  - `usecases/transfer-library.js` にエクスポート、サーバーデータの適用、蔵書のクリアを移す
  - 保存先の口を、設計 2.3 の `load` と `save` にする。蔵書とユーザーデータのうち、変わったほうだけを書く
- テスト: 本を消すとメモ・本棚・並び順・シリーズ設定からも消える、商品コードを変えると付随データが新しい ID に移る、などのユニットテスト。メモ、星評価、本棚、並び替え、本の追加と削除、設定、蔵書のクリアを画面から行う E2E テスト（`tests/e2e/book-data-operations.spec.js`）
- 完了の条件: `userData` を直接書き換えるコードが `BookLogApp`、`SeriesEditor` からなくなる。使われていない `AutoSaveManager` と、呼び出し元のない別名（`getEffectiveASIN`、`getSeriesByBookAsin`）を消す。`findBookByASIN` は呼び出し元を `findBookById` に直してから消す
- 振る舞いの変更
  - 本を消すと、並び順と隠す本からも消える。オリジナル商品コードを変えると、並び順も新しいコードに付け替わる（今は、並び順に古い ID が残っていた）
  - 保存に失敗した操作は、アプリが持つ状態を変えない（今は、保存できなくても画面の状態は変わっていた）
  - 操作が拒否されたとき（本棚が見つからない、設定の値が不正など）、呼び出し元が受けていなくても、理由を知らせる
  - 設定の値が取りうる値でないとき、ユーザーデータの項目の形が不正なとき、起動を止めて、どの項目かを出す（今は、そのまま使っていた）
  - 1 ページの冊数を、数値で保存する（今は、画面の選択肢の文字列のまま保存していた）
  - 設定の既定値を 1 つにそろえる。「シリーズをまとめる」は、保存データにも `config.json` にも値がないとき、有効になる（今は、読み込む経路によって有効と無効に分かれていた）
  - 新しく作るユーザーデータに、使われていない設定項目（`showHighlights` `currentBookshelf` `theme`）を書かない。保存済みのデータにある分は、そのまま残す
  - 蔵書の集計（`metadata` の冊数）を、いつも本から数え直す（今は、操作によって数え直す項目が違い、蔵書ファイルに書かれた冊数を使うこともあった。この値を読む処理はない）
  - 取り込みで選んだ本どうしで ID が重なるとき、2 冊目を重複として扱う（今は、同じ ID の本が 2 冊できていた）
  - 表示モードを切り替えたときの保存をなくす（中身を変えずに保存していた）
  - 使われていない取り込み処理（`initializeFromKindleData` `importFromKindle`）と、本棚の公開設定を直接書き換える処理（`updateBookshelfVisibility`）を消す

## 第 2 段階: 画面の土台

### タスク 5: エスケープ付きの HTML の組み立てと、確認・通知の窓口

- ブランチ: `refactor/safe-html`
- 要件: R-安全-1、R-安全-2、R-安全-3、R-構成-2
- 内容
  - `ui/html.js`（`html` `setHtml` `safeUrlOrNull`）、`ui/memo-html.js`（メモのリンクと改行）、`ui/dialogs.js`（`showMessage` `confirmAction`）を作る
  - `js/` 全体の `innerHTML` への代入 31 か所を、すべて `html` と `setHtml`（空にするだけの箇所は `replaceChildren()`）に置き換える。
    `onclick` の属性 7 か所（ページ送り、共有ページの結果の画面）を `addEventListener` に置き換える
  - 共有ページの HTML の組み立ても `html` に置き換える。メモ、本棚の絵文字、本棚の ID をエスケープせずに書き出していた
  - `alert` `confirm` の 64 か所を、`ui/dialogs.js` の呼び出しに置き換える（`prompt` は使っていない）
  - 画面ごとに 3 つあった `escapeHtml` と、2 つあったメモのリンクの変換を消す
- テスト: `html` `setHtml` `safeUrlOrNull` とメモの表示のユニットテスト。HTML を含むタイトル・著者・メモ・本棚の名前と説明・商品コード・シリーズ名を読み込んでも、
  一覧、本の詳細と編集欄、本棚の一覧と管理画面、シリーズ詳細、共有ページでスクリプトが動かない E2E テスト。
  `js/` 全体で、`ui/html.js` のほかに `innerHTML` への直接の代入が、`ui/dialogs.js` のほかに `alert` `confirm` `prompt` の直接の呼び出しが、
  `js/` と `index.html` に属性に書いたイベントの処理が残っていないことを、ソースを調べて確かめるテスト。
  メモのリンク先が `javascript:` `data:`、URL として解釈できない文字列、引用符を含む URL のときに、リンクにならない・属性の外に出ないテスト
- 振る舞いの変更
  - HTML として解釈されていた値（本の詳細のタイトル・著者・商品コード・メモ、本棚の名前と説明、取り込む本の一覧、共有ページのメモなど）が、文字のまま表示される
  - 本の編集欄に、引用符を含むタイトルや著者が、途中で切れずに入る
  - メモのリンクは、`https:` と `http:` の絶対 URL だけがリンクになる。それ以外（相対パスを含む）は、書かれた文字のまま表示される
  - 本に入っている表紙画像の URL が `https:` `http:` でないときは、商品コードから作る画像か、代わりの画像を表示する
  - タイトルか著者が文字列でない本があると、読み込みで止めて、どの本かを出す（今までは、検索や表示の途中で止まっていた）
  - HTML に埋め込めない値（真偽値、オブジェクト）で画面を表示できなかったときは、そのことを知らせる

### タスク 6: 一覧の絞り込みと並び替えを純粋な関数にする

- ブランチ: `refactor/book-list-query`
- 要件: R-テスト-1、R-構成-2
- 内容: `applyFilters` `applySorting` `applySeriesGrouping` とページの切り出しを `domain/book-list.js` に移す。
  `BookLogApp` は、画面から条件（本棚、星評価、検索の文字、並び順）を集めて、関数を呼ぶだけにする
- テスト: 検索、星評価での絞り込み、本棚での絞り込み、各並び順、利用者が並べた順、シリーズでのまとめ、ページの境目のユニットテスト
- 振る舞いの変更
  - ページの数を、シリーズをまとめた後の数から数える（今は、まとめる前の冊数から数えていて、後ろに空のページができていた）
  - 並び替えで、著者やタイトルのない本があっても止まらず、空の値として並べる
  - 「全て表示」は、いつもすべてを 1 ページに出す（今は、選んだ時点の冊数を 1 ページの冊数として覚えていて、その後に本棚を切り替えたり検索を消したりして本が増えると、ページに分かれていた）
  - 一覧に出すものを、描くたびに作り直す（今は、並び替えたときに作ったものを使い回していて、蔵書をクリアした直後に、消した本が一覧に残っていた）
- 見つけた問題（このタスクでは直さない）
  - シリーズをまとめる表示では、利用者がドラッグで並べた順（カスタム順）が使われず、蔵書の順のまま表示される。
    ドラッグしても並びが変わらない。直すとメインの一覧の並びが変わるので、動きはそのままにして、関数とテストに今の動きを書いた

## 第 3 段階: 画面の分割

1 画面を 1 タスクにする。どのタスクも、先にその画面の E2E テストがあることを確かめ、なければ足す（R-保持-4）。
この段階（タスク 7 以降）は、読書ログ機能や Issue #17 と並行して進めてよい。

| タスク | ブランチ | 移すもの | 行き先 |
| --- | --- | --- | --- |
| 7 | `refactor/book-list-view` | 一覧、本のカード、ページ送り、ドラッグでの並び替え、表示の設定 | `ui/book-list-view.js` `ui/book-card.js` `ui/pagination-view.js` `ui/book-drag-reorder.js` |
| 8 | `refactor/book-detail-view` | 本の詳細、編集、メモ、星評価、ハイライト | `ui/book-detail-view.js` `ui/highlights-view.js`。ハイライトのファイルの読み込みは `adapters/data-file-source.js` |
| 9 | `refactor/series-views` | シリーズ詳細と「シリーズにまとめる」画面 | `ui/series-detail-view.js` `ui/series-editor-view.js` |
| 10 | `refactor/bookshelf-views` | 本棚の管理、本棚の一覧、本棚への追加と削除 | `ui/bookshelf-manager-view.js` `ui/bookshelf-overview-view.js` |
| 11 | `refactor/import-views` | Kindle の取り込み、本の追加（商品コード、Google Books） | `ui/import-view.js` `ui/add-book-view.js` `usecases/import-books.js` `adapters/kindle-file-parser.js` `adapters/google-books-client.js` |
| 12 | `refactor/share-and-transfer-views` | 共有ページ、エクスポート、サーバーデータの適用、蔵書のクリア | `ui/share-view.js` `ui/data-transfer-view.js` `ui/static-page-html.js` `adapters/file-download.js` |
| 13 | `refactor/remove-book-log-app` | `js/bookshelf.js` と `js/book-manager.js` の残りを消し、`main.js` を配線だけにする。`window.bookshelf` を消し、E2E テストが内部の状態を読まないように直す。README のプロジェクト構造を直す | `main.js` |

- 完了の条件（各タスク共通）: 移したメソッドが `BookLogApp` から消えている。新しいファイルが 1 つの責任を持ち、200 行を超えるときは理由を設計に書いている

### タスク 7: 一覧の画面を分ける

- ブランチ: `refactor/book-list-view`
- 要件: R-構成-4、R-構成-5、R-保持-4
- 内容: 一覧の状態（本棚、検索、星評価、並び順、ページ）と描画を `ui/book-list-view.js` に、本とシリーズのカードを `ui/book-card.js` に、
  ページ送りを `ui/pagination-view.js` に、ドラッグでの並べ替えを `ui/book-drag-reorder.js` に移す。
  一覧は `BookLogApp` を知らない。蔵書とシリーズ、カードに出すもの、詳細を開く処理は、作るときに受け取る。
  `BookLogApp` と「シリーズにまとめる」画面は、蔵書が変わったら `refreshBookList` を呼ぶ
- テスト: 表示モードの切り替え、昇順と降順のボタン、カードのメモと星評価、シリーズのカード、ページ送り、ドラッグでの並べ替えの E2E テストを足した。
  どれも、移す前のコードでも通る
- 振る舞いの変更
  - 本のカードに、どこからも使われていない属性 `data-book-id-attr` を付けない
  - 本のカードでないもの（ほかの場所から引いてきた文字やファイル）を本のカードに落としても、並べ替えをしない

## 進み具合

| タスク | 状態 | PR |
| --- | --- | --- |
| 1 | 完了 | #26 |
| 2 | 完了 | #27 |
| 3 | 完了 | #28 |
| 4 | 完了 | #29 |
| 5 | 完了 | #30 |
| 6 | 完了 | #31 |
| 7 | 実装済み（PR のレビュー中） | — |
| 8〜13 | 未着手 | — |
