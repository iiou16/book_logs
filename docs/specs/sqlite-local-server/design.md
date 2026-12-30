# 設計: データの保存先を SQLite とローカルサーバーに移す

- 作成日: 2026-12-28
- 状態: レビュー待ち
- 要件: [requirements.md](requirements.md)

## 1. 全体の構成

```text
scripts/serve.sh
  └─ python3 -m server（標準ライブラリだけで動く、1 つのプロセス）
       ├─ ファイルの配信: index.html、js/、css/、data/（config.json・ハイライト・kindle.json・library.json）
       ├─ API: /api/library、/api/import、/api/known-kindle-book-ids、/api/kindle-fetch、/api/reading-fetch、/api/reading-log
       ├─ データベース: ~/.local/share/book_logs/book_log.sqlite3（この PC のディスク）
       └─ バックアップ: 起動時と終了時に、BOOKSHELF_DATA_DIR/db-backups/ へ写す

ブラウザ
  └─ js/usecases/library-session.js（今までどおり、状態を 1 つ持つ）
       ├─ js/adapters/server-library-repository.js   → /api/library、/api/import
       ├─ js/adapters/known-kindle-books-store.js    → /api/known-kindle-book-ids
       └─ js/adapters/legacy-browser-storage.js      → localStorage（移行のときに読むだけ）
```

画面の側は、今までと同じく、蔵書とユーザーデータをまるごと 1 つの状態として持ち、変えるたびに保存する。
変わるのは保存先だけである。保存先は `LibraryRepository` として差し替えられる作りなので、
`LibrarySession` と画面は、ほとんど変えない。

## 2. 決めたこと

| # | 決めること | 決定 | 理由 |
| --- | --- | --- | --- |
| 1 | サーバーの作り方 | Python の標準ライブラリ（`http.server`、`sqlite3`）だけで作る | 今も `python3 -m http.server` で起動しており、追加で入れるものがない（R-サーバー-4） |
| 2 | 保存の単位 | 蔵書・ユーザーデータのうち、変わったほうをまるごと送る | 今の localStorage への保存と同じ単位。画面の側の状態の持ち方を変えずに済む。数千冊でも、1 回の書き込みは数十ミリ秒で終わる |
| 3 | データベースの既定の場所 | `~/.local/share/book_logs/book_log.sqlite3`（`.env` の `BOOK_LOG_DB_PATH` で変えられる） | 同期フォルダに置くと、同期の途中で壊れることがある（R-バックアップ-5）。Kindle のプロファイルの既定の場所と同じフォルダにそろえる |
| 4 | バックアップの時機 | 起動時と終了時。前のバックアップから変わっていなければ写さない | 起動したままの間の失敗は、利用者に知らせる経路がなく、黙って失敗するか、保存そのものを失敗させるかになる。起動時と終了時なら、端末に出して終了コードで伝えられる（R-バックアップ-4）。終了時に写せなくても（PC の電源が落ちたなど）、次の起動時に写る |
| 5 | バックアップの世代 | 既定で 30（`.env` の `BOOK_LOG_BACKUP_KEEP`） | 変わったときだけ写すので、30 回ぶんの変更の履歴が残る |
| 6 | 取り込んだ後の localStorage | 消さずに残し、取り込み済みの印（`bookLog_importedToDatabaseAt`）だけを書く | 移した直後に元のデータを消すと、移行の誤りに気づいたときに戻せない |
| 7 | 取り込んでいないデータを持つブラウザ | 知らせを出し、置き換えるか、取り込まないかを利用者が選ぶ（R-移行-6） | 最初に開いたブラウザが、いちばん新しいデータを持っているとは限らない。黙って捨てると、気づかないまま失う |
| 8 | 「🔄 サーバーデータを適用」 | 残す。`data/library.json` の内容で、データベースを上書きする | エクスポートしたファイルから戻す手段として要る |
| 9 | テスト | サーバーは pytest、画面は今までどおり `node --test` と Playwright | Python のテストの決まりが pytest を前提にしている。サーバーを動かすのに要るものは増えない（pytest はテストのときだけ使う） |

## 3. API

どの応答も JSON で、`Cache-Control: no-store` を付ける。

| 要求 | 本文 | 成功の応答 |
| --- | --- | --- |
| `GET /api/library` | なし | `200`。取り込み前は `{"initialized": false}`。取り込み後は `{"initialized": true, "revision": "...", "library": {...}, "userData": {...}}` |
| `PUT /api/library` | `{"baseRevision": "...", "library": {...}, "userData": {...}}`。`library` と `userData` は、どちらか片方だけでもよい | `200`。`{"revision": "..."}` |
| `POST /api/import` | `{"library": {...}, "userData": {...}, "knownKindleBookIds": [...] または null, "replaceExisting": true または false}` | `200`。`{"revision": "..."}` |
| `GET /api/known-kindle-book-ids` | なし | `200`。`{"bookIds": [...]}`。まだ保存していなければ `{"bookIds": null}` |
| `PUT /api/known-kindle-book-ids` | `{"bookIds": [...]}` | `204` |
| `POST /api/kindle-fetch` | `{}` | `200`。`{"succeeded": true または false, "startedAt": 取得を始めた日時}`。Kindle の本の一覧を取得し終えてから答える（[../kindle-auto-import/design.md](../kindle-auto-import/design.md) の 4） |
| `POST /api/reading-fetch` | `{}` | `POST /api/kindle-fetch` と同じ形。読書の記録（読んだ位置の控え）を取得し終えてから答える（[../reading-log/design.md](../reading-log/design.md) の 6.1） |
| `GET /api/reading-log` | なし | `200`。`{"files": [{"name": "...", "text": "..."}], "otherNames": [...]}`。読んだ位置の控えのフォルダのファイルを、まとめて返す（同じく 6.1） |

- `library` は `{"books": [...], "metadata": {"lastImportDate": ...}}`、`userData` は今 localStorage に保存している形そのままである。
  画面の側は、今までと同じ読み取り（`createBookRecord`、`readStoredUserData`）を通す
- `metadata` の冊数は `books` から数え直せるので、保存しない。`lastImportDate` だけを保存する
- `PUT /api/library` は、1 回の要求を 1 つのトランザクションで書く（R-保存-3）。
  localStorage では 2 つのキーを順に書き、失敗したら手で戻していたが、その処理は要らなくなる
- `revision` は、蔵書とユーザーデータの版である。どちらかを書くたびに、重ならない値に付け替える。
  `PUT /api/library` は、`baseRevision` が今の版と違えば断る（R-保存-9）。画面は、蔵書やユーザーデータをまるごと送るので、
  版を確かめないと、ほかのタブが書いた変更を、古い内容のタブが黙って上書きする。
  応答を受け取れずに保存の成否が分からなくなったタブと、「置き換える」の後で読み込み直す前のタブも、同じ仕組みで止まる。
  確かめ済みの ID の保存では、この版は変えない（変えると、画面の持つ版が古くなり、次の保存が断られる）
- `POST /api/import` は、蔵書・ユーザーデータ・確かめ済みの ID を、1 つのトランザクションで書く（R-移行-2）。
  `replaceExisting` が `false` のとき、取り込み済みなら断る（2 つのタブが同時に取り込もうとしたときに、後のほうが上書きしない）

失敗の応答は `{"error": {"code": "...", "message": "..."}}` の形にする（R-サーバー-5）。

| 状態コード | `code` | 起きるとき |
| --- | --- | --- |
| 400 | `invalid_request` | 本文が JSON として読めない、形が違う、本の ID が重なる、文字として保存できない値（途中で切れた絵文字など）を含む、など |
| 403 | `forbidden_host` | 要求の `Host` が、このサーバーを開くときの名前とポートでない |
| 403 | `forbidden_origin` | `Origin` が、要求の `Host` と違う |
| 404 | `unknown_endpoint` | `/api/` 以下の、知らない場所 |
| 405 | `method_not_allowed` | その場所で受け付けていない方法 |
| 409 | `not_initialized` | 取り込み前に `PUT /api/library` を呼んだ |
| 409 | `conflict` | `PUT /api/library` の `baseRevision` が、今の版と違う（読んだ後に、ほかから書き換えられた） |
| 409 | `already_initialized` | 取り込み済みなのに、`replaceExisting` が `false` の `POST /api/import` を呼んだ |
| 411 / 413 / 415 | `invalid_request` | 本文の長さがない、大きすぎる（64 MiB を超える）、`Content-Type` が `application/json` でない |
| 500 | `database_error` / `internal_error` | データベースを読み書きできない、想定していない失敗 |

ほかのサイトのページからの要求は、`Host` の確かめ、`Origin` の確かめ、`Content-Type` の確かめで断る（R-サーバー-3）。
`Host` は、`localhost`・`127.0.0.1`・`::1`、`--bind` のアドレス、`--allow-host` の名前のどれかで、ポートが待ち受けているポートのときだけ受ける。
ほかのサイトが自分の名前をこの PC のアドレスに向け直すと、ブラウザはそのサイトのページからの要求を同じ出どころとして送るので、
`Origin` だけでは断れないためである。この確かめは、ファイルの配信にも掛ける。
ファイルの配信で断るときは、403 で、理由と直し方を日本語で書いたページを返す。ページには、開こうとした `Host` と、
名前が許されていないなら `.env` の `BOOK_LOG_ALLOWED_HOSTS` に足す名前を、ポートが違うなら待ち受けているポートと
開かれたポートを書く。`Host` がないときと、名前とポートとして読めないときは、理由だけを書く。
このページは、ほかのサイトが自分の名前をこの PC に向けて開かせたときにも出るので、名前を足す案内には、
見覚えのない名前なら足さないように書く。名前に使えない文字の入った名前は、足す案内をしない。
API の `forbidden_host` の文も、名前が許されていないのか、ポートが違うのか、`Host` を読めないのかで分ける。
API でもファイルの配信でも、断ったときは、要求の `Host` をサーバーの記録（標準エラー）に残す。
`Host` は外から送られる値なので、ページと記録に出すときは、英数字と `-` `.` `_` `~` `:` `[` `]` のほかを `%XX` の形に直す
（ページで HTML として解釈されず、記録で改行などの制御文字を使って行を偽れない）。
データベースとバックアップの置き場所が、配るファイルの置き場所の中にあるときは、中身が配られてしまうので、起動しない。
名前が `.` で始まるファイルとフォルダ（`.env`、`.git` など）は、あっても配らず、ないファイルと同じ 404 を返す。
配るファイルの置き場所はリポジトリの最上位で、`.env` には秘密の値（Slack の Webhook の URL）が入るためである。
`application/json` の本文は、ブラウザが先に確かめの要求（preflight）を送る。サーバーはそれに答えないので、本体の要求は送られない。

### ファイルの配信の Cache-Control

ファイルの配信の応答（304 と、ファイルがないときの 404 も）には、`Cache-Control: no-cache` を付ける。何も付けないと、ブラウザは、
長く変わっていないファイルを問い合わせずに使い回し、`js/` や `data/config.json` を更新した後も古い画面のままになる。
`no-cache` なら、使う前に毎回問い合わせ、変わっていなければ中身は送り直さない。`Host` を断ったときの 403 のページは、
ファイルの配信ではなく、`no-store` を付ける。

変わったかどうかは、ファイルの更新日時（秒まで）で決まる。中身を変えても更新日時が進まないとき（更新日時を保ったままの
コピーや復元、同じ 1 秒のうちの書き換え）は、変わっていないと見なす。

## 4. データベース

### 4.1 表

画面の側が形を決めているデータ（本の項目、本棚の項目、メモ、シリーズ設定、設定の値）は、JSON の文字列のまま持つ。
列に分けると、項目のないことと null の違い、数と文字列の違いが失われ、読み直したときに元の形に戻らないためである（R-保存-6）。
ID で引けるまとまり（本、メモ、シリーズ設定、本棚）は 1 件を 1 行にし、並び順を `position` で持つ。

| 表 | 1 行が表すもの | 列 |
| --- | --- | --- |
| `store_state` | データベース全体の状態（いつも 1 行） | `initialized`（取り込み済みか）、`change_count`（書き込んだ回数）、`revision`（最後の書き込みの印）、`snapshot_revision`（蔵書とユーザーデータの版）、`last_import_date_json`、`known_kindle_book_ids_saved`（確かめ済みの ID を保存したことがあるか） |
| `books` | 本 1 冊 | `book_id`（主キー）、`position`、`record_json` |
| `book_notes` | 本 1 冊のメモ | `book_id`（主キー）、`position`、`note_json` |
| `series_overrides` | 本 1 冊の、手動のシリーズ設定 | `book_id`（主キー）、`position`、`override_json` |
| `bookshelves` | 本棚 1 つ | `bookshelf_id`（主キー）、`position`、`bookshelf_json`（中の本の ID の並びを含む） |
| `user_data_fields` | ユーザーデータの、上のどれでもない項目 1 つ（`settings`、`bookOrder`、`exportDate`、`stats`、`version` など） | `name`（主キー）、`position`、`value_json` |
| `known_kindle_book_ids` | 確かめ済みの Kindle の本 1 冊 | `book_id`（主キー）、`position` |

- メモ・シリーズ設定は、蔵書にない本の ID を持つことがある（今のデータでも起こる）ので、`books` への外部キーは張らない
- 「確かめ済みの ID を 1 つも保存していない」と「空の一覧を保存した」は、自動の取り込みで意味が違う
  （前者は「初めての取り込み」になる）。行の数では見分けられないので、`store_state` に印を持つ
- 書き込みのたびに、`change_count` を 1 増やし、`revision` を重ならない値に付け替える。バックアップが要るかどうかは、
  写しの `revision` と比べて決める。回数だけで比べると、写しから戻した後や、作り直した後に、中身の違うデータベースが同じ値になる

### 4.2 版

表の形の版を `PRAGMA user_version` に持つ（今は 1）。起動時に、空のデータベースなら表を作り、
知らない版なら、起動せずに理由を表示する。

### 4.3 読書の記録は、データベースに持たない

読書の履歴は、手で入れる記録（`userData.readingLogs`）ではなく、Kindle の読んだ位置を毎日取得した控えから組み立てる
（[../reading-log/design.md](../reading-log/design.md)）。控えは、取得のスクリプトが、サーバーを通さずにファイル（フォルダ `reading-log/`）へ書くので、
データベースには表を足さない。読書ログの表を足せる作りにする要件（R-保存-8）は、廃止した。
利用者が履歴を手で直した内容だけは、ユーザーデータの項目（`userData.readingCorrections`）として、データベースに保存する。
ユーザーデータの知らない項目を、そのまま保存する今の作りで足り、表は足さない。

## 5. サーバーの部品

層の向きは、`domain` ← `usecases` ← `adapters` ← `web`・`__main__` とする。

| ファイル | 層 | 受け持つこと |
| --- | --- | --- |
| `server/domain/stored_data.py` | Entities | 保存するデータの型（本、蔵書、本棚、ユーザーデータ、取り込むデータ）と、ID が重ならないことの確かめ |
| `server/domain/errors.py` | Entities | 失敗を表す例外 |
| `server/usecases/ports.py` | Use Cases | 保存先のインターフェース（`LibraryStore`）と、Kindle の本の一覧と読書の記録の取得の処理のインターフェース（`KindleFetchCommand`）、読んだ位置の控えのフォルダを読むインターフェース（`ReadingLogFolder`） |
| `server/adapters/json_payload.py` | Interface Adapters | 要求の JSON を型に変える（形の確かめ）、型を応答の JSON に変える |
| `server/adapters/sqlite_library_store.py` | Interface Adapters | SQLite への読み書き（`LibraryStore` の実装）。`sqlite3` の例外を、このアプリの例外に変える |
| `server/adapters/sqlite_backup.py` | Interface Adapters | バックアップ（写す、要るかを決める、古い写しを消す） |
| `server/web/host_check.py` | Frameworks & Drivers | 要求の `Host` を、開くときの名前とポートに照らす。断ったときに見せるページと、記録に残す文字列を作る |
| `server/web/http_handler.py` | Frameworks & Drivers | 要求の受け付け、`Origin`・本文の確かめ、例外を状態コードに変える、ファイルの配信 |
| `server/__main__.py` | Frameworks & Drivers | 入口。引数を読み、部品を作ってつなぎ、起動する。例外を表示と終了コードに変える |

保存については、ユースケースの層に、保存先のインターフェースだけを置く。サーバーがすることは「受け取ったものを、形を確かめて、
1 つのトランザクションで書く」だけで、取り込み済みかの確かめも書き込みと同じトランザクションの中で行う必要があるため、
間に挟む処理がない。Kindle の本の一覧の取得の部品（`server/usecases/kindle_fetch.py`、`server/adapters/kindle_fetch_process.py`）は、
[../kindle-auto-import/design.md](../kindle-auto-import/design.md) の 4 に書く。

既定値は Python の側に書かず、`scripts/serve.sh` が `.env` から決めて、すべて引数で渡す。

| 引数 | 意味 | `scripts/serve.sh` が渡す値 |
| --- | --- | --- |
| `--port` / `--bind` | 待ち受け | `PORT`（既定 8000）、`BIND`（既定 127.0.0.1） |
| `--database` | データベースのファイル | `BOOK_LOG_DB_PATH`（既定 `~/.local/share/book_logs/book_log.sqlite3`） |
| `--static-root` | 配るファイルの置き場所 | リポジトリのフォルダ |
| `--allow-host`（いくつでも） | この PC の中からの名前と `--bind` のアドレスのほかに、開くときに使ってよい名前 | `BOOK_LOG_ALLOWED_HOSTS`（空白で区切る。既定はなし） |
| `--backup-dir` / `--backup-keep` | バックアップの置き場所と、残す数。渡さなければバックアップしない | `BOOKSHELF_DATA_DIR/db-backups`、`BOOK_LOG_BACKUP_KEEP`（既定 30） |
| `--kindle-fetch-command` / `--kindle-fetch-min-interval-seconds` | 画面からの求めで起動する、Kindle の本の一覧を取得するスクリプトと、取得と取得の間に空ける秒数 | `scripts/fetch-kindle-library.sh`、`KINDLE_FETCH_MIN_INTERVAL_SECONDS`（既定 60） |
| `--reading-log-dir` | 読んだ位置の控えのフォルダ。まだなくてもよい | リポジトリの `data/reading-log` |

## 6. バックアップ

- 写しの名前は `book_log-YYYYMMDD-HHMMSS.sqlite3`（その PC の時刻）
- SQLite のバックアップの仕組み（`Connection.backup`）で、別名のファイルに写してから、名前を付け替える（R-バックアップ-2）。
  同期フォルダが、書いている途中のファイルを拾わないようにするためである
- いちばん新しい写しの `revision` が、今のデータベースと同じなら写さない。取り込み前のデータベースも写さない
- 写した後、上の名前の形に合うファイルを数え、残す数を超えた分を古いものから消す（R-バックアップ-3）。
  今作った写しは、名前がいちばん古くても消さない（PC の時計が戻っていることがある）
- 止められ方は、Ctrl+C、`SIGTERM`、端末を閉じたときの `SIGHUP` を同じに扱い、どれでも終了時の写しまで進む。
  合図は続けて届くことがあるので、1 つ目を受けたら、以後の合図は無視する
- いちばん新しい写しを読めないときは、写さずに失敗にする（R-バックアップ-4 の扱いになる）。
  読めない写しを数に入れたまま古い写しを消すと、読める写しのほうが消えるためである

## 7. 画面の側

### 7.1 部品

| ファイル | 変更 | 受け持つこと |
| --- | --- | --- |
| `js/adapters/server-api.js` | 新規 | API への要求。届かない、失敗の応答、JSON でない応答を `ServerRequestError` に変える |
| `js/adapters/server-library-repository.js` | 新規 | 蔵書とユーザーデータの読み込み・保存・取り込み（`LibraryRepository` の実装） |
| `js/adapters/known-kindle-books-store.js` | 書き換え | 確かめ済みの ID を、API で読み書きする |
| `js/adapters/legacy-browser-storage.js` | `local-storage-repository.js` を置き換え | localStorage に残っているデータを読む（書くのは、取り込み済みの印だけ） |
| `js/usecases/legacy-data.js` | 新規 | localStorage と `library.json` から、取り込むデータを組み立てる。localStorage のデータだけで、データベースを置き換える |
| `js/usecases/library-session.js` | 変更 | 起動時に、取り込み前なら取り込んでから、データベースの内容でセッションを始める |
| `js/ui/legacy-data-notice-view.js` | 新規 | 取り込んでいないデータがあることの知らせと、置き換える・取り込まないのボタン |

### 7.2 起動の流れ

```text
1. GET /api/library
2. 取り込み前なら:
   a. localStorage の旧いキーを今のキーへ移す（今までと同じ。両方にあれば止まる）
   b. localStorage と data/library.json から、取り込むデータを組み立てる（今までの起動と同じ決まり）
   c. 取り込むデータの設定（data/config.json を重ねたもの）とシリーズ設定が、起動できる値かを確かめる
   d. localStorage に蔵書かユーザーデータがあったなら、取り込み済みの印を書く
   e. POST /api/import（replaceExisting: false）。失敗したら、d の印を消す
3. 読んだ内容（2 を通ったなら、取り込んだ内容）でセッションを始める（設定は、既定値・保存済み・data/config.json の順に重ねる）
4. 取り込み済みで、localStorage に、印のない蔵書かユーザーデータが残っていれば、知らせを出す
```

2 の途中で失敗したら、起動を止めて理由を出す。データベースは取り込み前のままなので、直してから開き直せば、もう一度取り込む（R-移行-3）。

取り込む前に値を確かめるのは、サーバーが設定やシリーズ設定の中身を見ないためである。起動できない値を取り込むと、
データベースが取り込み済みになった後で起動に失敗し、元のデータを直しても読み直されなくなる。「置き換える」でも同じ確かめをする。

印を取り込みより先に書くのは、取り込めたのに印を書けなかったときに、データベースが変わったことを画面が知らないまま動き続けるのを避けるためである。

知らせの「置き換える」は、localStorage に蔵書とユーザーデータの両方が残っているときだけ受け付け、`library.json` からは補わない。
補うと、「このブラウザのデータ」で置き換えたつもりの利用者のデータベースが、`library.json` の内容や空のデータになる。
確かめ済みの ID だけが残っているブラウザには、知らせを出さない（何も変えていないブラウザにも書かれていたためである）。
置き換えには、画面のセッションとは別の保存先を使う。セッションの保存先は置き換える前の版を持ったままになるので、
読み込み直すまでの間にセッションが古い内容を保存しようとしても、サーバーが断る。

### 7.3 失敗の表し方

| 例外 | 表すこと |
| --- | --- |
| `ServerRequestError` | API への要求の失敗。アダプターの中だけで使い、下の 2 つに変えて外へ出す |
| `StoredDataReadError` | データベースから読めなかった（サーバーに届かない、応答の形が違う） |
| `StoredDataWriteError` | データベースに保存できなかった。今までと同じ例外で、画面の側の受け方は変えない |
| `CorruptStoredDataError` | localStorage に残っているデータが読める形でない（移行のときだけ起きる） |

ファイルを配るだけのサーバーで開いたとき（`python3 -m http.server` など）は、`GET /api/library` が JSON を返さないので、
`StoredDataReadError` になり、`./scripts/serve.sh` で起動するよう画面に出す。

## 8. テスト

| 対象 | 方法 |
| --- | --- |
| サーバー（`tests/server/`） | pytest。JSON の読み取り、SQLite への読み書き、バックアップは、一時フォルダのデータベースで確かめる。API は、空いているポートでサーバーを立てて、実際に要求を送る。入口は、プロセスを起動して止める |
| 画面の側のアダプターとユースケース（`tests/*.test.mjs`） | `node --test`。`fetch` と localStorage は、代わりの関数とオブジェクトを渡す |
| E2E（`tests/e2e/`） | テストごとに、一時フォルダのデータベースを使うサーバーを、空いているポートで起動する（`tests/e2e/app-test.js`）。`data/` 以下の読み込みは、今までどおりテスト用のファイルに差し替える |

E2E テストをテストごとのサーバーにするのは、テストを並べて流すためである。1 つのサーバーを共有すると、
ほかのテストが保存した内容が見えてしまう。

## 9. 分かっている制限

- **待ち受けを外向きにしたときの認証はない**: `BIND` を `127.0.0.1` のほかにすると、接続できる人は誰でも読み書きできる。
  既定はこの PC の中だけで、外向きにしたときは起動時に警告を出す。認証は、外向きに使う要望が出たときに足す
- **データベースのファイルがなくなったとき**: 新しいデータベースを作り、そのことを端末に表示して起動する。
  その後に開いたブラウザは、残っているデータか `library.json` を取り込む。置き場所の指定の誤りは、端末の表示で気付く必要がある
- **自動の取り込みで、蔵書は保存できたが、確かめ済みの ID を保存できなかったとき**: 画面は取り込みの失敗として知らせる。
  本は蔵書に入っていて、次の起動で一覧に出る。確かめ済みの ID は、次の起動でもう一度保存される
- **端末を閉じた後のバックアップの失敗**: 表示する先がないので、利用者に伝わらない。データベースは変わらず、次の起動時に写す
