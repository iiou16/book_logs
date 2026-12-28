# タスク: データの保存先を SQLite とローカルサーバーに移す

- 作成日: 2026-12-28
- 状態: 実装済み（レビュー待ち）
- 要件: [requirements.md](requirements.md) / 設計: [design.md](design.md)

サーバーだけ、画面の側だけでは、どちらも動かせない（画面の保存先がなくなるか、サーバーを使うものがない）ので、1 本の PR にまとめる。

## タスク 1: サーバー、画面の保存先の切り替え、移行、文書

- ブランチ: `feature/sqlite-local-server`
- 要件: R-保存-1〜8、R-移行-1〜7、R-バックアップ-1〜5、R-サーバー-1〜5、R-文書-1〜3
- 内容
  - サーバー（`server/`）と、そのテスト（`tests/server/`）を足す
  - `scripts/serve.sh` が、`python3 -m http.server` の代わりにサーバーを起動する。`.env.example` に
    `BOOK_LOG_DB_PATH` と `BOOK_LOG_BACKUP_KEEP` を足す
  - 画面の保存先を API に切り替える（`js/adapters/server-api.js`、`server-library-repository.js`、
    `known-kindle-books-store.js`）
  - localStorage と `library.json` からの取り込み（`js/adapters/legacy-browser-storage.js`、
    `js/usecases/legacy-data.js`）と、取り込んでいないデータの知らせ（`js/ui/legacy-data-notice-view.js`）を足す
  - E2E テストを、テストごとのサーバーで流す（`tests/e2e/app-test.js`）
  - CI の `unit-test` で、サーバーのテストも流す
  - README を、起動のしかた・データの置き場所・バックアップ・移行の手順に合わせる
- 完了の条件
  - `npm test`、`npm run test:server`、`npm run test:e2e` がすべて通る
  - `./scripts/serve.sh` で起動し、止めると、`BOOKSHELF_DATA_DIR/db-backups/` に写しが残る

## 利用者が行う確認

実際のデータの移行は、利用者のブラウザでだけ確かめられる。

1. 念のため、今のアプリで「💾 データエクスポート」をして、`library.json` を手元に残す
2. `./scripts/serve.sh` で起動し、いつも使っているブラウザとアドレスで開く
3. 蔵書の冊数、メモ、本棚、並び順、シリーズ設定が、移す前と同じであることを確かめる
4. 別のブラウザで開き、同じデータが見えることを確かめる
5. サーバーを止め、`BOOKSHELF_DATA_DIR/db-backups/` に写しができていることを確かめる
