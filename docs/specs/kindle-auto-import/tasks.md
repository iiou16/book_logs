# タスク: Kindle の購入済みの本の自動の取り込み

- 作成日: 2026-12-24
- 状態: 実装済み（レビュー待ち）
- 要件: [requirements.md](requirements.md) / 設計: [design.md](design.md)

取得とアプリが 2 つのファイルの形でつながっていて、片方だけでは完了の条件を満たせないので、1 本の PR にまとめる。

## タスク 1: 取得、取り込み、文書

- ブランチ: `feature/kindle-auto-import`
- 要件: R-取得-1〜6、R-取込-1〜7、R-失敗-1〜4、R-秘密-1〜3
- 内容
  - 取得のスクリプト（`scripts/fetch-kindle-library.sh`、`scripts/kindle-fetch/`）を足す
  - `link-data-dir.sh` のリンクの対象に `kindle.json` を足す
  - 起動時の自動の取り込み（`js/domain/kindle-auto-import.js`、`js/usecases/import-books.js`、
    `js/adapters/known-kindle-books-store.js`、`js/ui/kindle-auto-import-view.js`）と、
    取得の記録（`js/domain/kindle-fetch-status.js`）を足す
  - README に、設定のしかた、定期実行、取り込む本の決まり、失敗したときの対処を書く
- 完了の条件
  - `npm test` と `npm run test:e2e` がすべて通る
  - サインインしていないプロファイルで `fetch` を実行すると、失敗が記録され、終了コードが 0 以外になる

## 利用者が行う確認

実際の Amazon にサインインした状態での取得は、利用者の環境でだけ確かめられる。

1. `./scripts/fetch-kindle-library.sh login` でサインインする
2. `./scripts/fetch-kindle-library.sh fetch` で、`kindle.json` に購入済みの本がすべて入ることを確かめる
3. アプリを開き、前回の取り込みより後に買った本だけが足されることを確かめる
4. 定期実行に登録し、翌日に `data/kindle-fetch-status.json` の日時が進んでいることを確かめる
