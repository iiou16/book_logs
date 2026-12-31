# タスク: 読書の履歴を、毎日の自動の取得で記録する

- 作成日: 2026-12-29
- 状態: タスク 1〜7 は完了。タスク 8 がレビュー待ち。控えがたまってから行う確認が残る
- 要件: [requirements.md](requirements.md) / 設計: [design.md](design.md)

控えは、取り始めた日からの分しか残らない。そこで、取得と毎日の実行（タスク 2、3）を先に入れて、控えをため始め、
履歴の組み立てと画面（タスク 4）を後にする。タスク 4 までの間、取得の失敗は、ターミナルか systemd の記録で確かめる。

## タスク 1: 仕様書

- ブランチ: `docs/reading-log-spec`
- 内容
  - 要件・設計・タスクを書く
  - `docs/specs/README.md` の一覧に足す
  - `docs/specs/sqlite-local-server/` の、読書ログをデータベースに持つ計画（`design.md` の 4.3、`requirements.md` の R-保存-8 と対象外）を、この設計に合わせて直す
- 完了の条件
  - 設計の「決めたこと」（[design.md](design.md) の 2）を、利用者が確かめた

## タスク 2: 読んだ位置の取得と、控えの保存

- ブランチ: `feature/reading-position-fetch`
- 要件: R-位置-1〜7、R-控え-1〜7、R-毎日-2、R-毎日-3（保存先が見えなくても控えること、断られたときに、やり直してよい終了コードで終わること）、R-失敗-1〜3、R-失敗-6、R-通知-1〜3、R-データ-1〜3
- 内容
  - 取得のスクリプトに `fetch-reading` を足す（`scripts/fetch-kindle-library.sh`、`scripts/kindle-fetch/` の
    `main.mjs`・`options.mjs`・`errors.mjs`・`json-file.mjs`・`reading-fetch.mjs`・`reading-page.mjs`・`reading-data.mjs`・`reading-record.mjs`・`reading-log-mirror.mjs`）
  - 控えと、取得の後の記録の形（`js/domain/reading-log.js`）と、取得の結果の記録の形（`js/domain/reading-fetch-status.js`）、
    形の誤りを表す例外（`js/domain/errors.js`）を足す
  - シェルの入口に、取得とサインインのロックを足す（`login`・`fetch`・`fetch-reading` のどれにも効く）。断られたときは、記録を書かずに、
    専用の終了コードで終わり、サーバーが、それを取得の途中の答え（409）に変える（`server/usecases/ports.py`・`kindle_fetch.py`、
    `server/adapters/kindle_fetch_process.py`）。重なったときの動きが変わるので、`docs/specs/kindle-auto-import/` の設計
    （取得が同時に 2 つ動いたとき、ターミナルからの取得や `login` と重なったとき）も直す
  - `.gitignore` に、控えのフォルダ・記録・ロックのファイルを足す。
    `.env.example` と、`scripts/fetch-kindle-library.sh` の先頭の説明に、`KINDLE_READING_BOOK_COUNT` を足す
  - 取得の失敗を Slack へ送る仕組みを足す（`scripts/kindle-fetch/notify-reading-fetch.mjs`・`reading-fetch-notifier.mjs`・`slack-webhook.mjs`、
    `js/domain/reading-fetch-notification.js`、`.env.example` の `KINDLE_READING_SLACK_WEBHOOK_URL`）
  - テスト用に、作り物の「最近の順」の応答、本の画面の HTML（小説、漫画、位置のない本）、読書インサイトの画面を用意する
  - README に、コマンドの使い方、設定（`KINDLE_READING_BOOK_COUNT`）、控えのフォルダ（書いたファイルを、手で書き換えないこと）、取得のたびにウィンドウが出ること、利用規約との関係、
    控えは、この PC の中に書いて、保存先へ写すこと（ほかの個人データと違い、リンクにしないこと）を書く
- 完了の条件
  - `npm test`、`npm run test:server`、`npm run test:e2e` がすべて通る
  - サインインしていないプロファイルで `fetch-reading` を実行すると、失敗が記録され、終了コードが 0 以外になり、控えができない
  - 保存先のフォルダがない状態で `fetch-reading` を実行すると、控えが、この PC の中に書かれ、成功の記録に、写せなかった知らせが出る。
    保存先を見えるようにして、もう 1 度実行すると、前の回の控えも、保存先に写る
  - 保存先にだけあるファイル（ほかの PC の控え）が、この PC の中へ写る。保存先の写しを消して実行すると、写し直される。
    同じ名前で中身が違うファイルは、どちらも書き換わらず、知らせが出る
  - 前の控えから位置が変わっていない本が 3 冊続くと、そこで位置の取得をやめる。前の控えにない本や、位置が変わった本が間にあれば、続ける。
    動いた本が続けば、上限の冊数まで取得して、知らせが出る。控えが 1 つもなければ、20 冊を取得する。
    やめた位置より下に、前に読めなかった本があれば、その本だけを取得する。控えと、取得の後の記録に、上限に関わらず、受け取った並びのすべてが残る
  - Webhook の URL を設定して、サインインしていないプロファイルで続けて実行すると、1 回目に「始まった」が送られ、23 時間たつまでは送られない。
    サインインして成功すると、「直った」が送られる。URL を設定していなければ、何も送られない（送り先は、テスト用の代わりを使う）。
    送れないうちに取得の結果が変わっても、送れるようになったときに、起きた順に送られる。
    成功が続いている間は、何も送られない。失敗の記録だけがあって、知らせの控えに足されていない状態から取得を始めると、その失敗が、控えに足される。
    取得の初めには、何も送られない
  - 位置を取り終えた後の問い合わせ（「最近の順」の取り直し、読んだ日）が応答しなくても、控えが残り、成功の記録に知らせが出る
  - 応答の遅い本が続いて、制限時間までの残りが足りなくなると、残りの本を「読めなかった本」として、控えが残る
  - 取得の途中に、もう 1 つの取得か `login` を始めると、後のほうが断られ、先の取得の控えと記録が、そのまま残る
  - 「利用者と行う確認」の 1 を終え、分かったことを、要件と設計に反映した

## タスク 3: 毎日の取得

- ブランチ: `feature/reading-fetch-schedule`
- 要件: R-毎日-1、R-毎日-3（間をあけたやり直しと、上限）、R-毎日-4
- 内容
  - README に、systemd のタイマーとサービスの設定のしかた、取得を動かす時刻の決め方（日付が変わった直後にする理由）、
    記録の見方（`journalctl --user -u book-logs-reading`）を書く
  - 実際にタイマーから動かして分かったことで、スクリプトの直しが要れば、直す
- 完了の条件
  - この PC で、README のとおりに置いたサービスから取得が動き、控えが足される。タイマーを有効にした
  - ほかの取得の途中で断られたときに、60 秒あけてやり直し、取得できるようになってから取得する。断られ続ければ、上限の回数で止まる

## タスク 4: 履歴の組み立てと、画面の知らせ、今すぐ取得

- ブランチ: `feature/reading-history`
- 要件: R-履歴-1〜12、R-直し-1〜3、R-即時-1〜4、R-失敗-4、R-失敗-5、R-失敗-7、R-失敗-8
- 内容
  - 履歴の組み立て（`js/domain/reading-history.js`、`js/usecases/reading-history.js`）を足す。
    読み終えたとする位置の割合は、「利用者と行う確認」の 6 の結果で決める
  - 手での直しを足す（`js/domain/reading-corrections.js`、`js/domain/user-data.js`・`errors.js`、`js/usecases/library-session.js`）。
    直す画面は、タスク 5 で足す
  - サーバーに `GET /api/reading-log` を足す（`server/usecases/ports.py`・`reading_log.py`、`server/adapters/reading_log_folder.py`、
    `server/web/http_handler.py`、`server/__main__.py`、`scripts/serve.sh`）
  - `js/adapters/reading-log-client.js` を足し、`js/adapters/data-file-source.js` に、記録を読む関数を足す
  - サーバーに `POST /api/reading-fetch` を足す（`server/usecases/ports.py`・`kindle_fetch.py`、
    `server/adapters/kindle_fetch_process.py`、`server/web/http_handler.py`）。断る理由の文を、取得の種類に合わせる。
    排他と間隔が 2 つの取得にまたがるので、`docs/specs/kindle-auto-import/` の設計と要件（R-即時-4）も直す
  - 画面に、ボタンと知らせを足す（`js/ui/reading-fetch-view.js`、`js/adapters/kindle-fetch-client.js`、`index.html`、`css/`、`js/main.js`）
  - README に、ボタンの使い方、日付の数え方（日付が変わってから取得までの分は、前の日に入る）、
    日付が決まらないとき、漫画の読了が推定であること、「開いた。読み進めたかは分からない」履歴があることを書く
- 完了の条件
  - `npm test`、`npm run test:server`、`npm run test:e2e` がすべて通る
  - この PC のサービスを起動し直し、実際のページで、ボタンから取得して、結果が出ることを確かめた
  - 実際の控えから履歴を組み立て、利用者が、読んだ覚えと合うことを確かめた（「利用者と行う確認」の 7 のうち、読んだ本と日付）

## タスク 5: カレンダーと、履歴を直す画面

- ブランチ: `feature/reading-calendar`
- 要件: R-暦-1〜12、R-読書暦-1〜9、R-直し画面-1〜9
- 内容
  - カレンダーの計算の部品（`js/domain/calendar-grid.js`）と、画面の名前の読み方（`js/domain/app-view.js`）を足す。視聴履歴のアプリの部品と、名前と動きをそろえる
  - 履歴を、カレンダーに出す形にまとめる部品（`js/domain/reading-calendar.js`）を足す
  - タブ（`js/ui/view-tabs.js`、`js/ui/url-params.js`）、カレンダー（`js/ui/calendar-grid-html.js`、`js/ui/reading-calendar-view.js`・`reading-calendar-html.js`）、
    横のパネルと履歴を直す操作（`js/ui/reading-panel-view.js`・`reading-panel-html.js`）を足す（`index.html`、`css/reading-calendar.css`、`js/main.js`）
  - README に、カレンダーの見方と、履歴の直し方を書く
- 完了の条件
  - `npm test`、`npm run test:server`、`npm run test:e2e` がすべて通る
  - 共通の部品が、本・本棚・履歴のモジュールを import していないことを、テストで確かめた
  - 実際の控えと蔵書で、カレンダーに履歴が出て、直しを保存できることを確かめた（本物のデータベースは変えず、写しで確かめる）

## タスク 6: サマリー

- ブランチ: `feature/reading-summary`
- 要件: R-集計-1〜9、R-読書集計-1〜9
- 内容
  - 集計（`js/domain/summary-stats.js`）と、グラフの計算の部品（`js/domain/summary-chart.js`・`summary-params.js`・`summary-period.js`）を足す。視聴履歴のアプリの部品と、名前と動きをそろえる
  - 履歴から、集計の入力の記録を作る部品（`js/domain/reading-summary.js`、`js/usecases/reading-summary.js`）を足す
  - サマリーの画面（`js/ui/reading-summary-view.js`・`reading-summary-html.js`、`js/ui/summary-chart-html.js`・`summary-list-html.js`）を足す（`index.html`、`css/summary.css`、`js/main.js`）。
    カレンダーへの入口のために、タブに、画面を開く関数を足す（`js/ui/view-tabs.js`）
  - README に、サマリーの見方と、数え方を書く
- 完了の条件
  - `npm test`、`npm run test:server`、`npm run test:e2e` がすべて通る
  - 集計の関数と、計算の部品が、本・本棚・履歴のモジュールを import していないことを、テストで確かめた
  - 実際の控えと蔵書で、サマリーに数が出ることを確かめた（本物のデータベースは変えず、写しで確かめる）

## タスク 7: 購入の履歴

- ブランチ: `feature/purchase-history`
- 要件: R-購入-1〜4、R-購入暦-1〜5、R-購入集計-1〜6
- 内容
  - 購入の記録を作って、カレンダーに出す形にまとめる部品（`js/domain/purchase-history.js`）と、出す記録の種類の読み方（`js/domain/record-subject.js`）を足す
  - 著者と積読を数える部品（`js/domain/purchase-summary.js`）と、購入の集計（`js/usecases/purchase-summary.js`）を足す。集計そのものは、タスク 6 の `summarizeRecords` を使う
  - 切り替えのボタン（`js/ui/record-subject-toggle.js`）を足し、カレンダー（`js/ui/reading-calendar-view.js`・`reading-calendar-html.js`、`js/ui/reading-panel-view.js`・`reading-panel-html.js`）と、
    サマリー（`js/ui/reading-summary-view.js`、`js/ui/purchase-summary-html.js`）に、買った本の表示を足す（`index.html`、`css/summary.css`）。
    ランキングを 2 つ並べるために、ランキングの部品に、まとまりの名前を渡す（`js/ui/summary-list-html.js`）
  - README に、買った本の見方と、数え方（購入日の日付、手で足した本の購入日、積読）を書く
- 完了の条件
  - `npm test`、`npm run test:server`、`npm run test:e2e` がすべて通る
  - 読書の記録が 1 つもなくても、購入のカレンダーとサマリーが埋まる。購入日を持たない本が、日付のある本として数えられない
  - 日付の境目（時間帯で前の日・次の日になる時刻）を、ユニットテストで確かめた
  - 実際の蔵書で、買った本のカレンダーとサマリーに数が出ることを確かめた（本物のデータベースは変えず、写しで確かめる）

## タスク 8: 過去の分の取り込み

- ブランチ: `feature/reading-session-import`
- 要件: R-過去-1〜13
- 内容
  - 読書のセッションの記録の形（`js/domain/reading-sessions.js`）と、控えのフォルダのファイルを種類ごとに読む部品（`js/domain/reading-log-file.js`）を足す。
    控えのファイルの名前の形に、`sessions` を足す（`js/domain/reading-log.js`、`server/usecases/reading_log.py`）
  - 取り込みのコマンド（`scripts/import-kindle-data.sh`、`scripts/kindle-import/`）を足す
  - セッションから履歴を組み立てる部品（`js/domain/session-history.js`）を足し、履歴の 1 件に、何から組み立てたか・決まりでの分け方・読んだ時間を持たせる（`js/domain/reading-history.js`）。
    控えからの履歴と 1 つの並びにし（`js/usecases/reading-history.js`、`js/adapters/reading-log-client.js`）、直しの ID の形を広げる（`js/domain/reading-corrections.js`）
  - 読書中の本と、取得についての知らせを、控えからの履歴だけで数える（`js/domain/reading-calendar.js`、`js/usecases/reading-fetch-report.js`）
  - 横のパネルの印、蔵書にない本の題名、サマリーの断り書きを足す（`js/ui/reading-calendar-html.js`・`reading-panel-html.js`・`reading-calendar-view.js`・`reading-summary-view.js`・`reading-summary-html.js`、`css/reading-calendar.css`）
  - 位置の取得が、読書のセッションの記録を、控えに数えずに、保存先と写し合う（`scripts/kindle-fetch/reading-record.mjs`・`reading-log-mirror.mjs`）
  - README に、取り込みの手順、数え方、限界を書く
- 完了の条件
  - `npm test`、`npm run test:server`、`npm run test:e2e` がすべて通る
  - 実際のエクスポートを、作業用の写しに取り込み、実際のページで、過去の年のカレンダーとサマリーが埋まることを確かめた（本物の控えのフォルダへの取り込みは、利用者が確かめてから行う）

## 控えがたまってから行う確認

「利用者と行う確認」の 2〜6 と 8、7 のうちの漫画の読了の推定は、毎日の取得が何日か続かないと見られない。タスク 4 を取り込んだ後に、
たまった控えと記録で見る。分かったことは、要件と設計の、その事実を使っている所に書き、[requirements.md](requirements.md) の
「まだ確かめていないこと」の表から、その項目を消す。読み終えたとする位置の割合など、決まりの値を変えるときは、そのための PR を出す。

## 利用者と行う確認

実際の Amazon にサインインした状態での取得と、利用者の読書の前後の比べは、利用者の環境でだけ確かめられる。
本物のプロファイルと控えを汚さないように、プロファイルの写しと、作業用の控えのフォルダ、作業用の保存先を使う（控えは、この PC の中の `data/reading-log/` に書かれるので、保存先だけを変えても、本物の控えに混ざる）。番号は、要件の「まだ確かめていないこと」とは別に振る。

| # | 確かめること | やり方 | タスク |
| --- | --- | --- | --- |
| 1 | `login` のサインインで、Kindle for Web の一覧と、読書インサイトを開けるか | `fetch-reading` を実行して、サインインを求められずに、控えができることを見る | 2 |
| 2 | 漫画と小説のほかの種類の本（雑誌、固定レイアウトの技術書など）の位置 | そういう本を、開かずに「最近の順」の上位に入れることはできないので、上位にあるときに、控えの「読めなかった本」に入るかを見る。入れば、HTML の中の場所を調べる | 取り込んだ後 |
| 3 | 「読んだ日」に当日の分が入る時機と、日付の境目。Kindle for Web で読んだ日が入るか | 読んだ直後、日付が変わった直後、次の日の朝に取得して、読んだ日の並びを比べる | 取り込んだ後 |
| 4 | タイマーの時刻に、取得が動くか。逃した回が、次の起動で動くか | タイマーの次の回と、PC を起動し直した後の回を、systemd の記録で見る | 取り込んだ後 |
| 5 | 端末やスマホで読んでから、位置が届くまでの時間。毎日の取得で「最近の順」が動かないか | 日付が変わる前に端末で読み、次の取得の控えに入るかを見る。数日分の、取得の後の記録の `orderAfterFetch` を見る | 取り込んだ後 |
| 6 | 読み終えた小説の位置と、終わりの位置の差 | たまった控えから、読み終えた小説の、位置と終わりの位置の割合を並べる | 取り込んだ後 |
| 7 | 組み立てた履歴が、読んだ覚えと合うか。漫画の読了の推定が、実態と合うか | 数日分の控えから履歴を組み立てて、利用者が見る | 4（漫画の読了の推定は、取り込んだ後） |
| 8 | 起動した直後で、保存先が見えないときに、控えが、この PC の中に書かれ、後の回で、保存先に写るか | PC を起動し直した後の回の、結果の記録の知らせと、次の回の後の、保存先のフォルダを見る | 取り込んだ後 |
