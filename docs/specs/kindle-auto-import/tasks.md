# タスク: Kindle の購入済みの本の自動の取り込み

- 作成日: 2026-12-24
- 状態: 実装済み（レビュー待ち）
- 要件: [requirements.md](requirements.md) / 設計: [design.md](design.md)

取得とアプリが 2 つのファイルの形でつながっていて、片方だけでは完了の条件を満たせないので、1 本の PR にまとめる。

## タスク 1: 取得、取り込み、文書

- ブランチ: `feature/kindle-auto-import`
- 要件: R-取得-1〜7、R-取込-1〜7、R-失敗-1〜4、R-秘密-1〜3
- 内容
  - 取得のスクリプト（`scripts/fetch-kindle-library.sh`、`scripts/kindle-fetch/`）を足す
  - `link-data-dir.sh` のリンクの対象に `kindle.json` を足す
  - 起動時の自動の取り込み（`js/domain/kindle-auto-import.js`、`js/usecases/import-books.js`、
    `js/adapters/known-kindle-books-store.js`、`js/ui/kindle-auto-import-view.js`）と、
    取得の記録（`js/domain/kindle-fetch-status.js`）を足す
  - README に、設定のしかた、取り込む本の決まり、失敗したときの対処を書く
- 完了の条件
  - `npm test` と `npm run test:e2e` がすべて通る
  - サインインしていないプロファイルで `fetch` を実行すると、失敗が記録され、終了コードが 0 以外になる

## タスク 2: ページのボタンから、今すぐ取得する

- ブランチ: `feature/kindle-fetch-from-page`
- 要件: R-即時-1〜7
- 内容
  - サーバーに、取得を起動する口（`POST /api/kindle-fetch`）を足す（`server/usecases/kindle_fetch.py`、
    `server/adapters/kindle_fetch_process.py`、`server/web/http_handler.py`）。起動するスクリプトと間隔は引数で受け取り、
    `scripts/serve.sh` が渡す。`.env.example` に `KINDLE_FETCH_MIN_INTERVAL_SECONDS` を足す
  - 画面に「🔄 Kindle を今すぐ取得」のボタンを足す（`js/adapters/kindle-fetch-client.js`、`js/ui/kindle-fetch-now-view.js`）。
    取得が終わったら、起動時と同じ取り込みを呼ぶ
  - 取得のスクリプトに、サインインが要るときに、ブラウザの画面を出してサインインを待ち、取得を続ける指定
    （`fetch --sign-in-if-needed`、`scripts/kindle-fetch/sign-in-on-demand.mjs`）を足し、サーバーは、その指定で起動する
  - README に、使い方と、押しても始まらないときの理由を書く
- 完了の条件
  - `npm test`、`npm run test:server`、`npm run test:e2e` がすべて通る

## タスク 3: 取得が固まったときに、制限時間で止める

- ブランチ: `feature/kindle-fetch-timeout`
- 要件: R-失敗-5
- 内容
  - 取得のスクリプトに、取得の全体の制限時間（`--time-limit-seconds`、`scripts/kindle-fetch/time-limit.mjs`）を足す。
    過ぎたら、時間切れを失敗として記録し、プロセスを終わらせて、起動したブラウザも止める
  - `scripts/fetch-kindle-library.sh` が、`.env` の `KINDLE_FETCH_TIME_LIMIT_SECONDS`（既定 600）を確かめて渡す。
    `.env.example` に足す。取得のプロセスそのものが固まったときは、`timeout` コマンドで、制限時間の少し後に外から止める
  - README に、制限時間と、時間切れのときの対処を書く
- 完了の条件
  - `npm test`、`npm run test:server`、`npm run test:e2e` がすべて通る
  - ブラウザの起動が終わらない状態で `fetch` を実行すると、制限時間で終わり、時間切れが記録され、ブラウザのプロセスが残らない

## 利用者が行う確認

実際の Amazon にサインインした状態での取得は、利用者の環境でだけ確かめられる。

1. `./scripts/fetch-kindle-library.sh login` でサインインする
2. `./scripts/fetch-kindle-library.sh fetch` で、`kindle.json` に購入済みの本がすべて入ることを確かめる
3. アプリを開き、前回の取り込みより後に買った本だけが足されることを確かめる
4. `./scripts/serve.sh` で起動したページで「🔄 Kindle を今すぐ取得」を押し、取得の途中であることが出て、
   終わると結果が出ることを確かめる。続けて押すと、間隔が空いていないと出ることを確かめる
5. サインインの期限が切れた状態で「🔄 Kindle を今すぐ取得」を押し、サインインのウィンドウが開くことと、
   サインインを終えると、押し直さなくても取得が続いて、結果が出ることを確かめる
