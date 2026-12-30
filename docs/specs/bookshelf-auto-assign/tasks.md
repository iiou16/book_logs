# タスク: 本を、本棚へ自動で振り分ける

- 作成日: 2026-12-29
- 状態: タスク 1 は完了。タスク 2 がレビュー待ち
- 要件: [requirements.md](requirements.md) / 設計: [design.md](design.md)

## タスク 1: 決まり、振り分け、画面、文書

- ブランチ: `feature/bookshelf-auto-assign`
- 要件: R-決まり-1〜6、R-振分-1〜7、R-手-1〜3、R-表示-1、R-データ-1〜4
- 内容
  - 決まりと、振り分けの計画（`js/domain/bookshelf-rules.js`、`js/domain/bookshelf-auto-assign.js`、
    `js/domain/bookshelf-assignment-plan.js`）を足す
  - ユーザーデータと蔵書ファイルに、決まりと覚えを足す（`js/domain/user-data.js`、`js/domain/library-file.js`）
  - 本を足すときの振り分けと、まとめての振り分け（`js/usecases/bookshelf-auto-assign.js`、
    `js/usecases/library-session.js`、`js/usecases/import-books.js`）を足す
  - 決まりの設定と、まとめての振り分けの画面（`js/ui/bookshelf-rules-view.js`、`js/ui/bookshelf-rules-html.js`）を足す。
    本の詳細に、入れた理由を出す。取り込みの結果に、本棚に入れた冊数を出す
  - README に、使い方と、決まりの例を書く
- 完了の条件
  - `npm test`、`npm run test:server`、`npm run test:e2e` がすべて通る
  - 実際のページで、決まりを足し、まとめての振り分けの確かめに、入れる本と、どの決まりにも当たらない本の冊数が出る

## タスク 2: Amazon が漫画とした本を、手がかりにする

- ブランチ: `feature/bookshelf-manga-hint`
- 要件: R-決まり-7〜9
- 内容
  - 本の一覧の取得（`fetch`）が、Kindle for Web の本の一覧から、本ごとの `mangaOrComicAsin` を受け取り、`kindle.json` の本に書く
    （`scripts/kindle-fetch/manga-flags.mjs`、`reading-data.mjs`、`reading-page.mjs`、`main.mjs`、`fetch-record.mjs`）
  - 取得の記録に、成功した取得の中でできなかったことの知らせを足す（`js/domain/kindle-fetch-status.js`、`js/ui/kindle-auto-import-view.js`）。
    記録の形が変わるので、`docs/specs/kindle-auto-import/` の設計も直す
  - 本の項目に値を足し、自動の取り込みで、蔵書の本に写す（`js/domain/book.js`、`library-file.js`、`kindle-auto-import.js`、`js/usecases/import-books.js`）
  - 手がかりに「Amazon が漫画とした本」を足す（`js/domain/bookshelf-rules.js`、`js/ui/bookshelf-rule-text.js`、`bookshelf-rules-view.js`）
  - README に、手がかり、取得の回数、データの形を書く
- 完了の条件
  - `npm test`、`npm run test:server`、`npm run test:e2e` がすべて通る
  - 実際の Amazon で、プロファイルの写しと作業用の書き出し先を使って `fetch` を実行し、`kindle.json` の本に値が付く。もう 1 度実行すると、Kindle for Web への問い合わせが 0 回になる
  - 実際の蔵書の写しで、値が蔵書の本に写り、「Amazon が漫画とした本」の決まりで、レーベルのない漫画が、まとめての振り分けの確かめに出る

## 利用者が行う確認

1. 「本棚管理」で、「漫画」「小説」などの本棚を作る
2. 「本棚管理」→「🧹 自動の振り分け」で、決まりを足す（例: Amazon が漫画とした本 → 漫画、レーベルに「文庫」を含む → 小説）
3. 「いまある本を振り分ける」を押し、入れる本と、どの決まりにも当たらない本が、思ったとおりかを確かめてから、実行する
4. 自動で入った本を 1 冊、本棚から外し、もう一度まとめて振り分けても、戻らないことを確かめる
5. 本を買って「🔄 Kindle を今すぐ取得」を押し、新しい本が本棚に入ることを確かめる
