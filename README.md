# 📖 book_logs Template

あなたの個人読書ライブラリを美しく展示するWebアプリケーションテンプレートです。

## 🎯 概要

このテンプレートは、iPadのKindleアプリや他の電子書籍リーダーで読書をしている方向けの、個人蔵書管理・展示システムです。読んだ本を見つけやすくし、メモを付けて管理できます。

### 主な機能

- 📖 **2つの表示モード**: 表紙表示・リスト表示
- 📅 **購入日の表示**: 一覧のカードに、タイトルと著者に続けて購入日を出す。シリーズのカードには、最新刊（巻数のいちばん大きい巻）の購入日を出す。購入日を持たない本は「不明」と出す
- 📱 **Kindle for Webで読む**: Kindleインポートした本は、表紙か「📖 読む」ボタンを押すと Kindle for Web（read.amazon.co.jp）が別タブで開く。Amazonの商品ページは詳細画面から開ける。手動追加・Google Play Booksの本は今までどおりストアのページを開く
- 📚 **シリーズ詳細**: シリーズにまとめて表示している本は、表紙を押すとシリーズ詳細が開く。巻は TOP ページと同じカードで並び、表紙と「📖 読む」の動きも TOP ページの本と同じ。「詳細」を押すとシリーズ詳細を閉じて本の詳細が開く。表紙表示・リスト表示は TOP ページのモードで開き、シリーズ詳細の中で切り替えられる
- ✏️ **シリーズの手動設定**: タイトルから自動でシリーズにまとまらない本は、「📚 シリーズにまとめる」画面で検索して選び、まとめて 1 つのシリーズにできる。誤ってシリーズにまとまった本を外すこともできる
- 📚 **複数本棚管理**: テーマ別本棚の作成・キュレーション
- 🧹 **本棚への自動の振り分け**: 「レーベルに『コミック』を含む本は『漫画』の本棚へ」のような決まりを作ると、新しく足した本が本棚に入る。いまある本も、まとめて振り分けられる
- 🎯 **ハイライト表示**: bookIdベースでKindleのマーカー情報を自動読み込み
- 📝 **個人メモ**: 本ごとのレビューとおすすめ文

- 🔍 **検索・フィルター**: タイトル・著者での絞り込み
- 📊 **読書統計**: 総蔵書数の表示
- 🔗 **Amazon Associates**: アフィリエイトIDを設定すると、Amazonへのリンクにアフィリエイトタグを付ける
- 🌐 **公開・共有**: 本棚ごとの公開設定と静的ページ生成
- 💾 **データエクスポート**: 設定・メモの永続化
- 📥 **蔵書管理**: Kindleインポート、手動追加、Google Books追加、削除機能
- 🔄 **ハイライトファイル管理**: スクリプトベースでのハイライトインデックス生成
- 🔀 **並び替え機能**: ドラッグ&ドロップによる本の順序変更・保存
- 📗 **複数ストア対応**: Amazon/KindleとGoogle Play Booksの両方に対応

## 🚀 使い始めるには

### 1. このテンプレートを使用してリポジトリを作成

1. GitHub上でこのリポジトリの「Use this template」ボタンをクリック
2. 新しいリポジトリ名を入力（例: `my-bookshelf`）
3. 「Create repository from template」をクリック

### 2. この PC で起動する

蔵書・メモ・本棚などは、この PC の中のデータベース（SQLite）に保存します。保存にはローカルサーバーが要るため、
ファイルを配るだけの場所（GitHub Pages など）では動きません。

1. リポジトリを手元に clone する
2. `./scripts/serve.sh`でサーバーを起動する（Python 3.10 以上が要ります。追加のパッケージは要りません。後述「ローカル開発」）
3. ブラウザで `http://localhost:8000` を開く

### 3. あなたの本を追加する

#### 初回セットアップ（サンプルデータで確認）

蔵書データ（`data/library.json`）は個人データのためリポジトリに含めていません。初回は空の本棚で起動します。

1. ローカルサーバーを起動（後述）
2. ブラウザでアクセスし、空の本棚が表示されることを確認
3. 動作を試す場合は「📥 Kindleインポート」で `sample/sample_books.json` を読み込む（試したあとは「🗑️ 蔵書をクリア」で消せます）

#### 本格運用：あなたのデータに置き換え

**方法1: Kindleデータのインポート（推奨）**

1. [Kindle Bookshelf Exporter](https://chromewebstore.google.com/detail/kindle-bookshelf-exporter/olimpmeljimffgjonlpmiaebaonnegdp)をChromeにインストール
2. Kindle Cloud Readerで蔵書データをJSONファイルとしてエクスポート
3. ブラウザで「📥 Kindleインポート」ボタンをクリックしてインポート

買った本を毎回ファイルで取り込む代わりに、ページのボタンで Amazon から取得して取り込むこともできます（後述「Kindle の購入済みの本を自動で取り込む」）。

**方法2: 手動で本を追加（Amazon/Kindle）**

1. 「➕ 手動追加」ボタンをクリック
2. 「Amazon/Kindle」タブを選択
3. ASIN、タイトル、著者を入力
4. 購入日と読書状況を設定

**方法3: Google Play Booksの本を追加**

1. 「➕ 手動追加」ボタンをクリック
2. 「Google Play Books」タブを選択
3. ボリュームIDを入力（Google BooksのURLの`?id=`以降の文字列、例: `-DFzEAAAQBAJ`）
4. 「自動取得」ボタンで書籍情報を取得、または手動でタイトル・著者を入力

**方法4: データファイルを直接編集**

1. `data/library.json` を編集（後述のデータフォーマット参照）
2. 「🔄 サーバーデータを適用」を押す（データベースの内容を、`data/library.json`の内容で上書きします。一度起動した後は、ファイルを編集しただけでは画面に出ません）

### 4. カスタマイズ

#### デフォルト設定 (data/config.json)

アプリケーションのデフォルト設定を`data/config.json`で指定できます。サイドバーの「⚙️ 設定エクスポート」ボタンで現在の設定をエクスポートすることもできます。

| 設定項目 | 説明 | 値 |
| --------- | ------ | ----- |
| `affiliateId` | Amazon AssociatesのアフィリエイトID | 文字列（例: `"your-id-22"`）。空文字`""`ならアフィリエイトタグを付けない（既定） |
| `defaultView` | デフォルトの表示モード | `"covers"`: 表紙表示、`"list"`: リスト表示 |
| `coverSize` | 表紙サイズ | `"small"`: 小、`"medium"`: 中、`"large"`: 大 |
| `booksPerPage` | 1ページあたりの表示数 | `25`, `50`, `100`, `200`, `"all"` |
| `enableSeriesGrouping` | シリーズグループ化 | `true`: 有効、`false`: 無効 |
| `seriesCoverVolume` | シリーズのカードに表紙を出す巻 | `"first"`: いちばん古い巻（巻数のいちばん小さい巻）、`"latest"`: いちばん新しい巻（巻数のいちばん大きい巻） |
| `showImagesInOverview` | 概要での画像表示 | `true`: 表示、`false`: 非表示 |
| `sortOrder` | 並び順 | `"custom"`: カスタム順、`"acquiredTime"`: 購入日、`"title"`: タイトル、`"authors"`: 著者 |
| `sortDirection` | 並び方向 | `"asc"`: 昇順、`"desc"`: 降順 |

書かなかった項目には、既定値（表紙表示、表紙サイズ中、50冊、シリーズグループ化あり、シリーズの表紙はいちばん古い巻、画像表示あり、購入日、降順）が使われます。購入日の降順は、新しく買った本が先に並ぶ順です。表にない値を書くと、起動時にどの項目が不正かを表示して止まります。

**設定例:**

```json
{
  "affiliateId": "your-affiliate-id",
  "defaultView": "covers",
  "coverSize": "medium",
  "booksPerPage": 50,
  "enableSeriesGrouping": true,
  "showImagesInOverview": true,
  "sortOrder": "acquiredTime",
  "sortDirection": "desc"
}
```

#### 基本設定

- **アフィリエイトID**: `data/config.json`の`affiliateId`を変更（使わない場合は`""`のままにする。キーごと消すと、データベースに保存済みの以前のIDが使われ続ける）
- **本棚の作成**: デフォルトの本棚を編集、新しい本棚を追加
- **カラーテーマ**: CSS変数でカスタマイズ

#### ハイライト機能（オプション）

[Obsidian Kindle Plugin](https://github.com/hadynz/obsidian-kindle-plugin)の出力先を個人データの保存先（`.env`の`BOOKSHELF_DATA_DIR`）の`KindleHighlights`フォルダにすると、同期したハイライトがそのまま本棚に表示されます。

1. Obsidianで、`BOOKSHELF_DATA_DIR`のフォルダを保管庫（vault）として開く（例: WSLで`/mnt/c/Users/<ユーザー名>/My Drive/virtual-bookshelf`を指定しているなら、Windows側の`C:\Users\<ユーザー名>\My Drive\virtual-bookshelf`を開く）
2. Obsidian Kindle Pluginをインストールし、設定の「Highlights folder」に`KindleHighlights`を選ぶ（フォルダがなければ、`BOOKSHELF_DATA_DIR`を設定した状態で`./scripts/serve.sh`を一度起動すると作られます）
3. プラグインで、同期方法に「Amazon Cloud」を選んでKindleのハイライトを同期する。「Upload "My Clippings" file」で取り込んだハイライトにはASINが付かないため、本棚には表示されません
4. `./scripts/serve.sh`を起動し直す（起動のたびに`scripts/generate-highlights-index.sh`が実行され、ハイライトのインデックスが作り直されます）

- 本との対応付けにはハイライトファイル内のASIN（フロントマターの`asin:`、または本文の`ASIN: B0XXXXXXXX`の行）を使います。ASINが見つからないファイルは起動時に`⚠️ ASINが見つかりません`、英大文字と数字の10桁でないASINのファイルは`⚠️ ASINの形式が正しくないため飛ばします`と表示され、本棚には表示されません
- `BOOKSHELF_DATA_DIR`を使わない場合は、プラグインの出力ファイルを`data/KindleHighlights/`に置いてください

## 📁 プロジェクト構造

```
book_logs/
├── index.html              # メインページ
├── css/
│   └── bookshelf.css      # スタイルシート
├── js/
│   ├── main.js            # 起動（ES モジュールの入口。index.html はこれだけを読み込む）
│   ├── package.json       # js/ 以下を ES モジュールとして扱う指定（Node.js でのテスト用）
│   ├── domain/            # ドメイン層（DOM・保存先・通信に触れない）
│   │   ├── book.js        # 本 1 冊のデータの形
│   │   ├── library.js     # 蔵書の形と、本を足す・書き換える・消す操作
│   │   ├── user-data.js   # ユーザーデータ（本棚・メモ・並び順）の形と、それを変える操作
│   │   ├── bookshelf-rules.js # 本を本棚へ振り分ける決まりの形と、本が決まりに当たるかの判定（レーベルの取り出しを含む）
│   │   ├── bookshelf-auto-assign.js # 振り分けのためにユーザーデータに持つもの（決まり、自動で入れた覚え、手で外した覚え）と、それを変える操作
│   │   ├── bookshelf-assignment-plan.js # 決まりに従って、どの本をどの本棚に入れ、どの本を外すかの計画
│   │   ├── settings.js    # 表示の設定のスキーマ（項目、取りうる値、既定値）
│   │   ├── book-list.js   # 一覧に出す本の絞り込み、並び替え、シリーズでのまとめ、ページの切り出し
│   │   ├── kindle-auto-import.js # Amazon から取得した Kindle の本の一覧から、蔵書に自動で足す本の選び方
│   │   ├── kindle-fetch-status.js # Kindle の本の一覧を取得した結果の記録の形
│   │   ├── library-file.js # 蔵書ファイル（library.json）の読み込みと書き出し
│   │   ├── highlights.js  # ハイライトのファイルからの、本文と位置の取り出し
│   │   ├── errors.js      # ドメインの例外
│   │   └── series.js      # 漫画シリーズ検出・グループ化
│   ├── usecases/          # ユースケース層（操作の流れ）
│   │   ├── library-session.js # 蔵書とユーザーデータの状態を持ち、操作を受けて保存し、変更を知らせる
│   │   ├── highlights-loader.js # 本のハイライトの読み込み
│   │   ├── series-catalog.js # 蔵書から判定した今のシリーズ（蔵書やシリーズ設定が変わるたびに判定し直す）
│   │   ├── import-books.js # Kindle のファイルから読んだ本の取り込み（選んだ本の取り込みと、自動の取り込み）
│   │   ├── bookshelf-auto-assign.js # 本を足すときの本棚への振り分けと、いまある本をまとめての振り分け
│   │   ├── legacy-data.js # ブラウザに残っているデータと蔵書ファイルの、データベースへの取り込み
│   │   └── transfer-library.js # 蔵書と設定のエクスポート、蔵書ファイルの適用、蔵書のクリア
│   ├── adapters/          # アダプター層（保存先や外部とのやり取り）
│   │   ├── server-api.js  # サーバーの API への要求
│   │   ├── server-library-repository.js # 蔵書とユーザーデータの、サーバーのデータベースへの保存と読み込み
│   │   ├── legacy-browser-storage.js # データをブラウザ（localStorage）に保存していたころのデータの読み込み
│   │   ├── data-file-source.js # data/ 以下のファイル（library.json・config.json・ハイライト・Kindle の本の一覧とその取得の記録）と、共有ページのテンプレートの読み込み
│   │   ├── file-download.js # ファイルとしてのダウンロード
│   │   ├── errors.js      # 保存先・ファイル・Google Books とのやり取りと、Kindle の本の一覧を取得させる要求の失敗を表す例外
│   │   ├── google-books-client.js # Google Books への問い合わせ（タイトル・著者・表紙）
│   │   ├── kindle-file-parser.js # Kindle のファイルの読み込みと解析
│   │   ├── kindle-fetch-client.js # サーバーに Kindle の本の一覧を取得させる要求
│   │   ├── known-kindle-books-store.js # 自動の取り込みで確かめ済みの Kindle の本の ID の、サーバーのデータベースへの保存と読み込み
│   │   └── storage-keys.js # データをブラウザ（localStorage）に保存していたころのキー名と、さらに旧いキー名からの引き継ぎ
│   ├── ui/                # 画面の層
│   │   ├── html.js        # 値をエスケープして HTML を組み立てる。要素に HTML を入れる、ただ 1 つの口
│   │   ├── memo-html.js   # メモの表示（リンクと改行）
│   │   ├── dialogs.js     # 利用者への通知と確認の窓口
│   │   ├── startup-view.js # 起動中の表示と、起動に失敗したときの表示
│   │   ├── operation-failure-notice.js # 画面のどこにも受けられなかった、操作の失敗の知らせ
│   │   ├── book-links.js  # 本の表紙の URL と、ストアや Kindle for Web へのリンクの組み立て
│   │   ├── lazy-image-loader.js # 表紙画像の遅延読み込み
│   │   ├── book-count-view.js # 蔵書の冊数の表示
│   │   ├── book-list-view.js # 本の一覧（検索、絞り込み、並び順、ページ、表示の設定）
│   │   ├── book-card.js   # 一覧とシリーズ詳細に並べる、本とシリーズのカード
│   │   ├── date-text.js   # 本の購入日を、画面に出す文字にする
│   │   ├── pagination-view.js # 一覧のページ送り
│   │   ├── book-drag-reorder.js # 一覧の本の、ドラッグでの並べ替え
│   │   ├── book-detail-view.js # 本の詳細（表示、編集、メモ、削除）
│   │   ├── book-detail-html.js # 本の詳細の HTML
│   │   ├── book-edit-form.js # 本の詳細の、編集欄の読み取りと確かめ
│   │   ├── highlights-view.js # 本の詳細の、ハイライトの欄
│   │   ├── series-detail-view.js # シリーズ詳細（全巻の一覧、本棚への追加と削除の入口）
│   │   ├── series-editor-view.js # 「シリーズにまとめる」画面
│   │   ├── series-editor-selection.js # 「シリーズにまとめる」画面の、本の選択の状態
│   │   ├── bookshelf-manager-view.js # 本棚の管理画面（作成、編集、削除、並べ替え）
│   │   ├── bookshelf-drag-reorder.js # 本棚の管理画面の、ドラッグでの並べ替え
│   │   ├── bookshelf-overview-view.js # 本棚の一覧（プレビュー、本棚の切り替え）
│   │   ├── bookshelf-selector-view.js # 一覧に出す本棚を選ぶ欄
│   │   ├── bookshelf-membership.js # 本やシリーズを、本棚に足す・本棚から外す操作
│   │   ├── bookshelf-label.js # 本棚の、絵文字つきの名前の出し方
│   │   ├── bookshelf-rules-view.js # 本棚への自動の振り分けの画面（決まりの設定、まとめての振り分けの確かめと実行）
│   │   ├── bookshelf-rules-html.js # 本棚への自動の振り分けの画面の HTML
│   │   ├── bookshelf-rule-text.js # 振り分けの決まりと、自動で入れた理由を、画面に出す文にする
│   │   ├── import-view.js # Kindle の取り込みの画面（ファイルを選ぶ、取り込む本を選ぶ）
│   │   ├── kindle-auto-import-view.js # Kindle の本の自動の取り込み（起動時と、ボタンでの取得の後）と、その結果の知らせ
│   │   ├── kindle-fetch-now-view.js # 「Kindle を今すぐ取得」のボタン
│   │   ├── legacy-data-notice-view.js # データベースに取り込んでいないデータがブラウザに残っていることの知らせ
│   │   ├── add-book-view.js # 本を手で足す画面
│   │   ├── product-code-book-form.js # 本を手で足す画面の、商品コードの欄
│   │   ├── google-book-form.js # 本を手で足す画面の、Google Play Books の欄
│   │   ├── share-view.js  # 共有ページを作る画面と、作った共有ページを開く操作
│   │   ├── static-page-html.js # 共有ページの HTML の組み立て
│   │   └── data-transfer-view.js # エクスポート、サーバーデータの適用、蔵書のクリアのボタン
├── templates/
│   └── bookshelf-template.html # 静的ページテンプレート
├── server/                 # ローカルサーバー（Python の標準ライブラリだけで動く）
│   ├── __main__.py        # 入口（引数を読み、起動し、起動時と終了時にバックアップする）
│   ├── domain/            # 保存するデータの型と、失敗を表す例外
│   ├── usecases/          # 保存先のインターフェース、Kindle の本の一覧の取得（1 度に 1 つだけ、間隔を空けて動かす）
│   ├── adapters/          # JSON の読み取り、SQLite への読み書き、バックアップ、Kindle の本の一覧を取得するスクリプトの起動
│   └── web/               # 要求の受け付け（API とファイルの配信）
├── static/                 # 静的ページファイル（手動配置・Git管理外）
│   └── bookshelf_*.html   # 生成された静的本棚ページ
├── data/
│   ├── library.json    # エクスポートした蔵書データ（データベースへ取り込む元・復元元。Git管理外）
│   ├── kindle.json     # Amazon から取得した、Kindle の購入済みの本の一覧（Git管理外）
│   ├── kindle-fetch-status.json # Kindle の本の一覧を取得した結果の記録（Git管理外・取得のたびに書き換わる）
│   ├── reading-log/    # 読んだ位置の控え（取得 1 回につき 2 ファイル。Git管理外・手で書き換えない）
│   ├── reading-fetch-status.json # 読んだ位置を取得した結果の記録（Git管理外・取得のたびに書き換わる）
│   ├── reading-fetch-notify-state.json # 読んだ位置の取得の失敗を、Slack へ知らせたかどうかの控え（Git管理外）
│   ├── kindle-fetch.lock # 取得とサインインを、同時に 1 つだけにするためのファイル（Git管理外）
│   ├── config.json     # ユーザー設定
│   ├── highlights-index.json # ハイライトファイルのASINマッピング（Git管理外・再生成可）
│   ├── KindleHighlights/  # ハイライトMarkdownファイル（元ファイル・Git管理外）
│   └── HighlightsASCII/   # ASCIIファイル名のハイライト（Web表示用・Git管理外・再生成可）
├── scripts/
│   ├── generate-highlights-index.sh # ハイライトインデックス生成スクリプト
│   ├── fetch-kindle-library.sh # Kindle の購入済みの本の一覧（fetch）と、読んだ位置（fetch-reading）を取得して保存
│   ├── kindle-fetch/      # fetch-kindle-library.sh が呼ぶ、取得の処理（Node.js と Playwright）
│   ├── serve.sh           # .env の設定でローカルサーバー（server/）を起動
│   ├── link-data-dir.sh   # 個人データを外部フォルダに置くためのリンク作成スクリプト
│   └── _env.sh            # .env 読み込みの共通処理
├── sample/
│   └── sample_books.json  # サンプル蔵書データ（参考用）
├── tests/                  # ユニットテスト（node --test）、サーバーのテスト（tests/server/、pytest）、E2E テスト（tests/e2e/、Playwright）
├── requirements-dev.txt   # サーバーのテストに使う Python のパッケージ（pytest）
├── package.json           # テスト実行用のスクリプトと、E2E テスト・Kindle の本の一覧の取得に使う依存パッケージ
├── playwright.config.js   # E2E テストの設定
├── .github/workflows/      # PR ごとにテストを流す CI（GitHub Actions）
├── .env.example           # ローカル設定の見本（コピーして .env を作る）
└── .gitignore             # Git除外設定
```

## 🛠️ ローカル開発

```bash
# 初回のみ: ローカル設定ファイルを作成して編集（.env は Git 管理外）
cp .env.example .env

# ローカルサーバー（ファイルの配信と、データベースへの保存）を起動
./scripts/serve.sh
```

ブラウザで `http://localhost:8000` を開く（ポートは `.env` の `PORT` で変更可）

`scripts/serve.sh`は`.env`を読み、次のことを行います。

| `.env` の項目 | 既定値 | 内容 |
| --- | --- | --- |
| `BOOKSHELF_DATA_DIR` | なし | 個人データの保存先。設定すると起動前に`data/`のリンクをこの保存先に合わせる（後述「同期フォルダにバックアップする」） |
| `PORT` | `8000` | 待ち受けるポート |
| `BIND` | `127.0.0.1` | 待ち受けアドレス。`127.0.0.1`ならこのPCからのみ接続できる。ほかのアドレスにすると、接続できる人は誰でも、蔵書とメモを読み、書き換えられる（認証はない）。信頼できるネットワークの中だけで使う。名前が`.`で始まるファイル（`.env`など）は、どのアドレスでも配らない |
| `BOOK_LOG_ALLOWED_HOSTS` | なし | `localhost`・`127.0.0.1`と`BIND`のアドレスのほかの名前で開くときに、その名前を空白で区切って書く。書いていない名前で開いた要求は断る（ほかのサイトが、このサーバーを呼ぶのを防ぐため） |
| `BOOK_LOG_DB_PATH` | `~/.local/share/book_logs/book_log.sqlite3` | 蔵書・メモ・本棚などを保存するデータベース（SQLite）のファイル。同期の途中で壊れることがあるので、同期フォルダの中には置かない。中身がそのまま配られてしまうので、リポジトリの中にも置けない |
| `BOOK_LOG_BACKUP_KEEP` | `30` | 残すデータベースのバックアップの数（後述「データの永続化とバックアップ」） |
| `KINDLE_FETCH_MIN_INTERVAL_SECONDS` | `60` | 画面の「🔄 Kindle を今すぐ取得」で取得した後、次の取得を始められるまでの秒数（後述「ページのボタンから、今すぐ取得する」） |
| `KINDLE_FETCH_TIME_LIMIT_SECONDS` | `600` | Kindle の本の一覧の取得（`fetch`）の全体にかけてよい秒数。サインインを待つ時間も含む。過ぎたら、取得を失敗として打ち切り、起動したブラウザも止める。ターミナルからの取得にも効く。1 以上 2147483 以下の整数。サインインを待つ時間（最大 4 分）より短くすると、サインインの途中で打ち切られる。読んだ位置の取得（`fetch-reading`）にも同じ秒数がかかり、位置の控えを書いた後に過ぎたときは、失敗にせず、できなかったことを知らせに残す。70 秒より短いと、読んだ位置の取得は、1 冊も問い合わせずに時間切れになる |
| `KINDLE_READING_BOOK_COUNT` | `50` | 読んだ位置の取得（`fetch-reading`）が、1 回で位置を取得する本の数の上限。1 以上 50 以下の整数（後述「読んだ位置を控える」） |
| `KINDLE_READING_SLACK_WEBHOOK_URL` | なし | 読んだ位置の取得の失敗を知らせる、Slack の Incoming Webhook の URL（`https://hooks.slack.com/services/…`）。空なら、何も送らない。知っていれば誰でも投稿できる値なので、ほかの人に見せない |

各項目は環境変数でも指定でき、環境変数が`.env`より優先されます（例: `PORT=9000 ./scripts/serve.sh`）。

開くときに使えない名前（`localhost`・`127.0.0.1`・`::1`、`BIND`のアドレス、`BOOK_LOG_ALLOWED_HOSTS`に書いた名前のどれでもないもの。例: `http://myshelf.localhost:8000/`）や、サーバーが待ち受けているのと違うポートで開くと、ブラウザに「この名前とポートでは開けません（403）」というページが出ます。ページには、開こうとした名前とポートと、直し方が書いてあります。

- **名前が許されていないとき**: その名前が、自分で付けた名前か、このPCの名前やアドレスなら、`.env`の`BOOK_LOG_ALLOWED_HOSTS`に足して（例: `BOOK_LOG_ALLOWED_HOSTS=myshelf.localhost`。ほかの名前がすでにあれば、空白で区切って足す）、サーバーを起動し直す。**見覚えのない名前は足さない**（ほかのサイトが、自分の名前をこのPCに向けて、このサーバーを呼ばせようとしていることがある。足すと、そのサイトから蔵書とメモを読み書きできるようになる）。そのときは、いつも使っている名前（`http://localhost:8000`など）で開き直す
- **名前は合っていて、ポートが違うとき**（ポートの転送を通して開いたときなど）: ブラウザで開くポートを、サーバーが待ち受けているポート（`PORT`）と同じにする

断った名前とポートは、サーバーの記録（端末。systemd で起動しているなら`journalctl --user -u book-logs`）にも、次のように残ります。

```text
127.0.0.1 - - [29/Dec/2026 09:03:16] 許していない名前かポートで開かれたので、断りました: Host=myshelf.localhost:8000
```

また、起動前に毎回`scripts/generate-highlights-index.sh`を実行し、ハイライトのインデックス（`data/highlights-index.json`と`data/HighlightsASCII/`）を作り直します。インデックスの作成に失敗した場合はサーバーを起動しません。

サーバーは Python 3.10 以上の標準ライブラリだけで動きます。止めるときは Ctrl+C を押します（止めるときにもバックアップを作ります）。

`scripts/serve.sh`を使わずに起動する場合は、サーバーを直接起動します（どの引数も省けません。バックアップしない場合は`--backup-dir`と`--backup-keep`を両方省きます）。

```bash
./scripts/generate-highlights-index.sh   # ハイライトのインデックスは自動では作られない
python3 -m server --port 8000 --bind 127.0.0.1 \
    --database ~/.local/share/book_logs/book_log.sqlite3 --static-root . \
    --kindle-fetch-command scripts/fetch-kindle-library.sh --kindle-fetch-min-interval-seconds 60 \
    --backup-dir <バックアップを置くフォルダ> --backup-keep 30
# ほかの名前で開くなら、--allow-host <名前> を名前の数だけ足す
```

`python -m http.server`のような、ファイルを配るだけのサーバーでは、保存先がないため起動に失敗します。

データベースのファイルがない場所を指定して起動すると、新しい空のデータベースを作り、そのことを端末に表示します。前から使っているデータベースがあるはずなのにこの表示が出たら、`BOOK_LOG_DB_PATH`の指定を確かめてください（そのまま開くと、ブラウザに残っている古いデータか`data/library.json`を取り込みます）。

### PC の起動時に自動で起動する（オプション）

毎回`./scripts/serve.sh`を実行する代わりに、systemd のユーザーサービスとして登録しておくと、起動時に自動で立ち上がります（Linux、または systemd を有効にした WSL）。

`~/.config/systemd/user/book-logs.service`を、次の内容で作ります（パスは環境に合わせて書き換える。`%h`はホームディレクトリ）。

```ini
[Unit]
Description=book_logs local server (scripts/serve.sh)

[Service]
Type=simple
WorkingDirectory=%h/book_logs
ExecStart=%h/book_logs/scripts/serve.sh
# 起動直後は、同期フォルダ（BOOKSHELF_DATA_DIR）がまだ見えないことがあるため、落ちても間隔をあけて起動し直す
Restart=always
RestartSec=10

[Install]
WantedBy=default.target
```

```bash
systemctl --user daemon-reload
systemctl --user enable --now book-logs   # 登録して、すぐに起動する
loginctl enable-linger "$USER"            # ログインしていなくても起動するようにする
```

| したいこと | コマンド |
| --- | --- |
| 動いているかを見る | `systemctl --user status book-logs` |
| 起動時の表示や、失敗の理由を読む | `journalctl --user -u book-logs -e` |
| 起動し直す | `systemctl --user restart book-logs` |
| 止める | `systemctl --user stop book-logs` |

- サービスは、そのときリポジトリのフォルダにある`scripts/serve.sh`と`.env`を使います。**リポジトリを更新した後や`.env`を変えた後は、起動し直すまで、前の内容のまま動き続けます**。`systemctl --user restart book-logs`で起動し直してください。
- 止めるときと起動し直すときも、Ctrl+C で止めたときと同じく、データベースのバックアップを作ります。
- サーバーが起動に失敗する（バックアップを作れない、ポートが使われている、など）と、10 秒おきに起動し直しを繰り返します。同期フォルダが見えるようになれば自動で起動しますが、ブラウザで開けない状態が続くときは、`journalctl`で理由を確かめてください。
- WSL では、`/etc/wsl.conf`の`[boot]`に`systemd=true`が要ります。WSL 自体は、Windows の起動だけでは立ち上がりません（端末を開くなど、最初に WSL を使ったときに立ち上がります）。Windows の起動時から動かしたい場合は、タスクスケジューラで、ログオン時に`wsl.exe`を実行するように登録します。

### テスト

ユニットテストは Node.js（22 以上）の組み込みテストランナーで実行します。依存パッケージのインストールは不要です。

```bash
npm test
```

サーバー（`server/`）のテストは pytest で実行します。初回だけ pytest を入れます。

```bash
pip install -r requirements-dev.txt
npm run test:server
```

E2E テスト（`tests/e2e/`）は Playwright で、ブラウザを実際に操作して画面を確かめます。
初回だけ依存パッケージとブラウザを入れてから実行します。テストごとに、一時フォルダのデータベースを使うサーバー（`python3 -m server`）を起動するので、普段使いのデータベースには触れません。

```bash
npm install
npx playwright install chromium-headless-shell
npm run test:e2e
```

E2E テストは `data/` の蔵書を読まず、`tests/e2e/fixtures/` のテスト用データを使います。

develop と main に向けた PR では、GitHub Actions（`.github/workflows/test.yml`）がユニットテスト（サーバーのテストを含む）と E2E テストを自動で流します。
どちらのジョブ（`unit-test`、`e2e-test`）も保護ルールの必須チェックにしているので、どちらかが失敗している PR はマージできません。

E2E テストが失敗したときは、実行結果のページから、原因を調べるためのトレース（`playwright-test-results`、7 日間保持）をダウンロードできます。

## 💾 データフォーマット

### データベースに保存されるデータ

画面で変えた内容は、サーバーを通して、この PC のデータベース（SQLite。既定`~/.local/share/book_logs/book_log.sqlite3`）に保存されます。
どのブラウザ・どのポートで開いても、同じデータが見えます。

2 つのタブやブラウザで同時に開いているときは、片方で変えた後、もう片方は読み込み直してから操作してください。
読み込み直す前の古い内容から保存しようとすると、先の変更を上書きしないように保存を断り、「ほかのタブやブラウザで、データが書き換えられています」と知らせます。

| 表 | 内容 |
| --- | --- |
| `books` | 蔵書（1 冊が 1 行） |
| `book_notes` | 本のメモ |
| `bookshelves` | 本棚（中の本の並びを含む） |
| `series_overrides` | 手動のシリーズ設定 |
| `user_data_fields` | 表示設定、並び順、本棚への自動の振り分けの決まりと覚えなど、ユーザーデータのそのほかの項目 |
| `known_kindle_book_ids` | 自動の取り込みで確かめ済みの Kindle の本の ID（`library.json`には書き出されません） |
| `store_state` | データベース全体の状態（取り込み済みか、書き込んだ回数と最後の書き込みの印、最後に取り込んだ日時） |

本や本棚の中の項目は、JSON の文字列のまま持ちます。「💾 データエクスポート」で、データベースの中身を下の形式の`library.json`として書き出せます。

### ブラウザに保存していたデータの引き継ぎ

以前の版は、画面で変えた内容をブラウザの localStorage（`bookLog_library`、`bookLog_userData`、`bookLog_knownKindleBookIds`）に保存していました。
データベースにまだ何も取り込んでいない状態で開くと、開いたブラウザの localStorage と`data/library.json`から、データベースへ自動で取り込みます。

- 蔵書とユーザーデータは、localStorage にあるものを使い、ないものだけを`data/library.json`から補います（以前の起動と同じ決まりです）。**いつも使っていたブラウザとアドレス（ポート）で最初に開いてください**。localStorage はブラウザとアドレスの組ごとに別々なので、別のブラウザで先に開くと、`library.json`の内容だけが取り込まれます
- 取り込みに失敗したら、データベースは空のまま、localStorage と`library.json`も変えずに、理由を画面に出します。原因を直して開き直せば、もう一度取り込みます
- 取り込んだ後も、localStorage のデータは消しません。取り込み済みの印（`bookLog_importedToDatabaseAt`）だけを書き、以後は読み書きしません
- データベースに取り込み済みの状態で、取り込んでいないデータが残っているブラウザから開くと、画面の上に知らせが出ます。「このブラウザのデータで置き換える」を押すと、データベースの中身を、そのブラウザのデータで上書きします。上書きの前の内容は戻せません（`BOOKSHELF_DATA_DIR`を設定していて、サーバーの起動時にデータベースが取り込み済みだったなら、起動した時点の内容だけがバックアップに残っています）。置き換えられるのは、そのブラウザに蔵書とユーザーデータ（メモ・本棚など）の両方が残っているときだけです。片方しか残っていなければ、足りないほうを失わないように、置き換えを断ります「取り込まない」を押すと、以後は知らせを出しません
- アプリ名が Virtual Bookshelf だったころのキー（`virtualBookshelf_library`、`virtualBookshelf_userData`）のデータも取り込めます。旧いキーと新しいキーの両方にデータがある場合は、どちらかのデータを失わないように取り込みを止め、画面にエラーを出します。どちらを残すか決めて、もう片方をブラウザの開発者ツール（Application → Local Storage）で消してから開き直してください

移す前に、念のため、以前の版で「💾 データエクスポート」をして`library.json`を手元に残しておくことを勧めます。

### 蔵書データ (data/library.json)

「💾 データエクスポート」で書き出されるファイルの形式です。`books`のキーが書籍の識別子（bookId）で、Amazon/Kindleの場合はASIN、Google Booksの場合はボリュームIDです。

```json
{
  "exportDate": "2025-11-16T16:03:19.724Z",
  "books": {
    "B0XXXXXXXXX": {
      "title": "Kindle書籍タイトル",
      "authors": "著者名",
      "acquiredTime": 1756899555435,
      "readStatus": "READ",
      "productImage": "https://m.media-amazon.com/images/I/...",
      "source": "kindle_import",
      "addedDate": 1756899555435,
      "memo": "素晴らしい本でした！詳細は[こちら](https://example.com)をご覧ください"
    },
    "-DFzEAAAQBAJ": {
      "title": "Google Books書籍タイトル",
      "authors": "著者名",
      "acquiredTime": 1756899555435,
      "readStatus": "UNKNOWN",
      "productImage": "https://books.google.com/...",
      "source": "google_books",
      "addedDate": 1756899555435,
      "memo": ""
    }
  },
  "bookshelves": [
    {
      "id": "bookshelf_1756899555435",
      "name": "技術書",
      "emoji": "💻",
      "description": "プログラミング・技術関連の本",
      "isPublic": true,
      "books": ["B0XXXXXXXXX", "-DFzEAAAQBAJ"],
      "createdAt": "2025-11-16T16:03:19.724Z"
    }
  ],
  "settings": {
    "defaultView": "covers",
    "showHighlights": true,
    "currentBookshelf": "all",
    "theme": "light",
    "booksPerPage": 100,
    "showImagesInOverview": true,
    "enableSeriesGrouping": true,
    "coverSize": "medium",
    "sortOrder": "custom",
    "sortDirection": "desc"
  },
  "bookOrder": {
    "all": ["B0XXXXXXXXX", "-DFzEAAAQBAJ"],
    "bookshelf_1756899555435": ["B0XXXXXXXXX"]
  },
  "seriesOverrides": {
    "B0XXXXXXXXX": { "seriesName": "シリーズ名", "volumeNumber": 3 },
    "B0YYYYYYYYY": { "excluded": true }
  },
  "bookshelfAutoAssign": {
    "rules": [
      { "id": "rule_1767000000000", "bookshelfId": "bookshelf_1756899555435", "clue": "no-label" }
    ],
    "assignments": {
      "B0XXXXXXXXX": { "bookshelfId": "bookshelf_1756899555435", "reason": "rule", "ruleId": "rule_1767000000000" }
    },
    "exclusions": {
      "bookshelf_1756899555435": ["B0YYYYYYYYY"]
    }
  },
  "stats": {
    "totalBooks": 2,
    "notesCount": 1
  },
  "version": "2.0"
}
```

- `books`の各本
  - `readStatus`: `"READ"`（読了）または`"UNKNOWN"`（未読・不明）
  - `memo`: 個人メモ（Markdown可）。未入力なら`""`
  - `mangaOrComic`: Amazon が、漫画としている本か（`true`・`false`）。Kindle の本の一覧の取得で、値を受け取れた本にだけ付く
  - `updatedBookId`: 変更後商品コード（ASIN/ISBN-10）。詳細画面の編集で入れた本にだけ付く。Amazonで商品コードが変わった本のリンクと表紙画像は、元の商品コードの代わりにこちらを使う。以前の形式の`updatedAsin`で書かれたファイルも読み込める
- `bookshelves`の各本棚
  - `lastUpdated`: 本棚を編集したことがある場合だけ付く
  - `staticPageInfo`: 静的ページを生成したことがある場合だけ付く（`filename`、`lastGenerated`、`url`）
- `settings`: 画面で変更した表示設定。`affiliateId`は書き出されない（`data/config.json`で管理する）
- `seriesOverrides`: 手動で設定したシリーズ。キーは bookId で、ここにある本はタイトルからの自動判定を使わない。このキーが無いファイルは手動の設定が無いものとして読み込む
  - シリーズに入れる本: シリーズ名（`seriesName`）と巻数（`volumeNumber`、0 以上の整数）
  - シリーズから外した本: `{ "excluded": true }`。どのシリーズにも入らない
- `bookshelfAutoAssign`: 本棚への自動の振り分けの、決まりと覚え。このキーが無いファイルは、決まりも覚えも無いものとして読み込む
  - `rules`: 決まり。試す順。`clue`は、どこを見るか（`label`: レーベル、`title`: タイトル、`authors`: 著者、`no-label`: レーベルがない、`amazon-manga`: Amazon が漫画とした本）。`keyword`は探す言葉で、`no-label`と`amazon-manga`の決まりは持たない
  - `assignments`: 自動で本棚に入れた本の覚え。キーは bookId。`reason`は、決まりに当たった（`rule`。当たった決まりを`ruleId`に持つ）か、同じシリーズの本に合わせた（`series`）か
  - `exclusions`: 本棚から手で外した本の覚え。キーは本棚の ID。ここにある本は、振り分けで、その本棚に戻らない
- `stats`: 書き出した時点の冊数（`totalBooks`）とメモのある本の数（`notesCount`）

### sourceの値

| source | 説明 | bookIdの形式 | リンク先 |
| -------- | ------ | ------------- | ---------- |
| `kindle_import` | Kindleからインポート | ASIN（例: `B00XXXXX`） | Amazon |
| `manual_add` | 手動追加（Amazon） | ASIN | Amazon |
| `google_books` | Google Books追加 | ボリュームID（例: `-DFzEAAAQBAJ`） | Google Books |

## 🎨 使い方

### 基本操作

1. **表示切り替え**: ヘッダーのボタンで表紙・リスト表示を切り替え
2. **本棚選択**: ドロップダウンで表示する本棚を選択
3. **検索**: 検索ボックスでタイトル・著者を検索
4. **詳細表示**: 本の「詳細」ボタンで詳細モーダルを表示（TOP ページ・シリーズ詳細とも）

### シリーズの手動設定

シリーズは、タイトルの巻数（「1巻」「(2)」「Vol.3」など）を除いた名前が同じ本が 2 冊以上あるとまとまります。タイトルの形が違うなどで自動でまとまらない本は、「シリーズにまとめる」画面でまとめられます。

#### シリーズにまとめる

1. サイドバーの「📚 シリーズにまとめる」を押す
2. 「本を探す」にタイトルや著者の一部を入れる。当てはまる本が一覧に出る（シリーズ名を自分で入れるか本にチェックを入れるまでは、検索語がそのままシリーズ名の案になる）
3. まとめたい本にチェックを入れる。チェックした本は、検索し直しても一覧の先頭に残る。題名の違う本は、検索し直して探す
4. 「シリーズ名」を確かめる。今あるシリーズ名が候補に出る。今あるシリーズと同じ名前にすると、そのシリーズに加わる（全角・半角、大文字・小文字、空白や記号の違いは無視して比べる）
5. 各本の巻数を確かめる。タイトルから読み取れた巻数は最初から入っているので、空の本（「外伝」など）だけ入れる。保存すると、シリーズの中では巻数の順に並ぶ
6. 「保存」を押す。同じシリーズの本が 1 冊だけになる場合は、まとめて表示されない旨の確認が出る

#### シリーズの巻を足す・外す・名前を変える

1. シリーズの表紙を押してシリーズ詳細を開き、「✏️ シリーズを編集（巻の追加・除外）」を押す
2. そのシリーズの巻にチェックが付いた状態で開く
   - 巻を足す: 「本を探す」で本を探してチェックを入れる
   - 巻を外す: チェックを外す。外した本はどのシリーズにも入らなくなる（タイトルからの自動判定でも入らない）
   - 名前を変える: 「シリーズ名」を書き換える
3. 「保存」を押す

- 外した本も、あとで検索してチェックを入れればシリーズに入れ直せる
- 手動で設定しても、シリーズにまとまるのは同じシリーズの本が 2 冊以上あるとき
- シリーズにまとめて表示するには、サイドバーの「シリーズをまとめて表示」を ON にする
- シリーズのカードに出す表紙は、サイドバーの「シリーズの表紙」で、「いちばん古い巻」（巻数のいちばん小さい巻）と「いちばん新しい巻」（巻数のいちばん大きい巻）から選べる
- 手動の設定は「💾 データエクスポート」の`library.json`に含まれる（`seriesOverrides`）

### 本棚管理

1. **本棚の作成**: 新しいテーマの本棚を作成
2. **本の追加**: 詳細モーダルで本を複数の本棚に追加
3. **公開設定**: 本棚ごとに公開・非公開を設定
4. **並び替え**: ドラッグハンドル（⋮⋮）で本の順序を変更
5. **静的ページ生成**: 公開本棚を静的HTMLページとして書き出し

### 本棚への自動の振り分け

「漫画」「小説」「技術書」のように本棚を分けておき、決まりを作ると、本が本棚に入ります。入れる先の本棚は、先に「本棚管理」で作っておきます。

#### 決まりを作る

「📝 本棚管理」→「🧹 自動の振り分け」を開き、手がかり・探す言葉・入れる本棚を選んで「追加」を押します。

| 手がかり | 当たる本 |
| --- | --- |
| レーベルに言葉を含む | タイトルの終わりの括弧（レーベル）に、言葉を含む本。`ある漫画 3 (〇〇コミックス)`は、「コミック」に当たる。数字だけの括弧（巻数）は、レーベルとしない |
| タイトルに言葉を含む | タイトルのどこかに、言葉を含む本 |
| 著者に言葉を含む | 著者に、言葉を含む本 |
| Amazon が漫画とした本 | Amazon が、漫画としている本。言葉は要りません。レーベルの付いていない漫画も拾えます。値は、Kindle の本の一覧の取得（`fetch`）が受け取るので、取得していない本と、Kindle for Web の一覧にない本には、当たりません |
| レーベルがない | タイトルの終わりに、レーベルがない本。この決まりは、並びのどこに置いても、ほかの決まりと、同じシリーズの本に合わせる扱いで行き先が決まらなかった本に、最後に試します |

- 言葉は、英字の大文字と小文字、全角と半角を区別せずに比べます
- 決まりは上から順に試し、**最初に当たった決まり**の本棚に入れます。決まりで入る本棚は、1 冊につき 1 つです。「↑」「↓」で順を変えられます。細かい決まりを上に置くと、例外を書けます
- 決まりの例

  | 順 | 決まり | 入れる本棚 |
  | --- | --- | --- |
  | 1 | Amazon が漫画とした本 | 漫画 |
  | 2 | レーベルに「文庫」を含む | 小説 |
  | 3 | レーベルがない | 技術書 |

  Kindle の本の一覧を自動で取得していないときは、1 つ目を「レーベルに「コミック」を含む」にします。

  3 つ目は、「上の決まりに当たらず、同じシリーズの本にも合わせられず、レーベルもない本」を拾います。技術書でない本も入るので、入った本を確かめて、違う本は本棚から外してください
- 同じシリーズの本は、同じ本棚にそろえます。シリーズの中で、決まりに当たった巻の行き先が 1 つの本棚にそろっていれば、決まりに当たらなかった巻（レーベルの付いていない巻など）も、その本棚に入れます。本棚から手で外した巻は、ほかの巻をその本棚に入れる根拠にしません
- どの決まりにも当たらない本は、どの本棚にも入れません

#### いつ振り分けるか

- **Amazon が漫画としているかの値**: Kindle の本の一覧を取得すると、起動時か、「🔄 Kindle を今すぐ取得」の後に、値が蔵書の本に写り、写した冊数が画面の上の知らせに出ます。値が写っただけでは、本棚は変わりません。いまある本は、「📋 いまある本を振り分ける」で入れます
- **新しく足した本**: Kindle の自動の取り込み、「📥 Kindleインポート」、「➕ 手動追加」で蔵書に足したときに、その本を振り分けます。入れた冊数は、取り込みの結果に出ます
- **いまある本**: 「📋 いまある本を振り分ける」を押すと、入れる本・外す本・どの決まりにも当たらない本の冊数とタイトルと、手で外したので入れない本の冊数が出ます。確かめてから「実行する」を押すと、確かめたとおりに本棚が変わります。確かめた後に蔵書や決まりが変わっていたら、本棚を変えずに、確かめを出し直します
- 決まりを足す・直す・消すだけでは、いまある本は動きません。「📋 いまある本を振り分ける」を実行したときに、自動で入れた本のうち、いまの決まりでは行き先が変わった本・なくなった本を、前の本棚から外します

#### 手で直した結果は、そのまま残る

- 本棚から手で外した本は、次の振り分けでも、その本棚に戻りません。同じ本棚に手で入れ直すと、また振り分けの対象になります
- 決まりをすべて消した後も、「📋 いまある本を振り分ける」で、振り分けが入れた本を本棚から外せます
- 手で入れた本は、振り分けで外れません。外れるのは、振り分けが入れた本だけです
- 振り分けが入れた本は、本の詳細の「✏️ 編集」の「現在の本棚」に、決まりで入ったことと、その決まりのいまの中身が出ます
- 本棚を消すと、その本棚に入れる決まりも消えます
- 決まりと、手で直した覚えは、「💾 データエクスポート」の`library.json`に含まれます（`bookshelfAutoAssign`）

### 静的ページ生成

1. **公開設定**: 本棚編集時に「📤 この本棚を公開する」をチェック
2. **静的ページ生成**: 本棚管理で「📄 静的ページ生成」ボタンをクリック
3. **HTMLファイルダウンロード**: `{本棚ID}.html`（例: `bookshelf_1756899555435.html`）が自動ダウンロード
4. **ファイル配置**: ダウンロードしたファイルを`static/`フォルダに配置
5. **URLコピー**: 生成後の画面の「📋 URLをコピー」で公開URLをコピー
6. **アクセス方法**:
   - 本棚セレクターで公開本棚選択→「🌐 静的ページ」ボタン
   - 本棚一覧カードの「🌐 静的ページ」ボタン

#### 静的ページファイルの配置方法

```bash
# 1. ダウンロードされたHTMLファイルを確認
ls ~/Downloads/bookshelf_*.html

# 2. staticフォルダを作成（まだない場合）
mkdir -p static

# 3. HTMLファイルを配置
cp ~/Downloads/bookshelf_*.html static/

# 4. Gitにコミット・プッシュ
#    static/ は既定で .gitignore に入っているため、公開する場合は .gitignore から static/ の行を外す
git add static/
git commit -m "Add static bookshelf pages"
git push origin main
```

**注意**: GitHubページにファイルをプッシュ後、URLが有効になります（例: `https://yourusername.github.io/your-repo/static/bookshelf_1756899555435.html`）

生成時に表示される公開URLは、いま本棚を開いているURLをもとに作られます。ローカルで生成した場合は`http://localhost:8000/static/...`になるため、共有するときは`http://localhost:8000/`の部分をGitHub PagesのURLに置き換えてください。

### Kindle の購入済みの本を自動で取り込む（オプション）

買った本を、ファイルを書き出して選ぶ手間なしに、蔵書へ足す仕組みです。次の 2 つを組み合わせます。

- `scripts/fetch-kindle-library.sh`が、Amazon の「コンテンツと端末の管理」から購入済みの本の一覧を取得し、`kindle.json`に保存する。ページのボタン（後述「ページのボタンから、今すぐ取得する」）か、ターミナルから動かす
- アプリが、起動（ページの読み込み）のたびに`data/kindle.json`を読み、新しい本を蔵書に足す

決まった時刻に自動で取得する仕組み（定期実行）は、ありません。取得は、ボタンを押すか、コマンドを実行したときにだけ動きます。

#### 使う前に知っておくこと

- Amazon の利用規約は、ロボットなどによる自動のデータ取得を禁じています。自分の購入履歴の取得でも、アカウントが制限される可能性があります。使うかどうかは自分で判断し、取得は 1 日 1 回ほどに抑えてください
- 対象は日本の Amazon（amazon.co.jp）で購入した Kindle 本です
- サインインの情報（Cookie）は、専用のブラウザのプロファイル（既定`~/.local/share/book_logs/kindle-profile`、`.env`の`KINDLE_PROFILE_DIR`で変更可）に保存されます。このフォルダを、同期フォルダやリポジトリの中に置かないでください

#### 初回の設定

Node.js（22 以上）が必要です。

```bash
# 依存パッケージと、取得に使うブラウザ（Chromium）を入れる
npm install
npx playwright install chromium

# ブラウザが開くので、Amazon にサインインする（2 段階認証もここで行う）。本の一覧の画面が出ると自動で閉じる
./scripts/fetch-kindle-library.sh login

# 一覧を取得する
./scripts/fetch-kindle-library.sh fetch
```

初めての`fetch`は、購入済みの本をすべて問い合わせます（100 冊ごとに 1 回）。2 回目からは、前に取得した`kindle.json`にない本だけを問い合わせるので、ふだんは 1 回の問い合わせで終わります。前の一覧と冊数が合わないとき（Amazon の側で本が消えた、など）は、すべてを問い合わせ直します。前からある本の読書の状態は、取得し直しません。すべてを取得し直したいときは、`kindle.json`を消してから`fetch`を実行します。

`fetch`は、本ごとに、Amazon が漫画としているかの値も受け取ります（[本棚への自動の振り分け](#決まりを作る)の手がかりに使います）。この値は、Kindle for Web の本の一覧（`read.amazon.co.jp`）にあるので、値のない本があるときだけ、そちらにも問い合わせます（50 冊ごとに 1 回）。初めての回は、すべての本の分を問い合わせるので、1000 冊で 20 回ほど増えます。2 回目からは、新しく買った本が見つかるまでの、ふつうは 1 回です。新しい本がなければ、問い合わせません。Kindle for Web の一覧にない本は、値なしとして覚え、次から探しません。

`login`は画面のあるブラウザを開くので、画面を出せる環境（WSL なら WSLg）で実行します。
`fetch`は画面を出さずに動きます。うまく取得できないときは、`fetch --headed`で画面を出して様子を確かめられます。

`kindle.json`は、`.env`の`BOOKSHELF_DATA_DIR`があればその中に、なければ`data/`に保存されます。`BOOKSHELF_DATA_DIR`を使っている場合は、`./scripts/serve.sh`で起動すると`data/kindle.json`からのリンクが作られます。

`data/kindle.json`を実ファイルで置いたまま`BOOKSHELF_DATA_DIR`へ取得すると、両方にファイルができ、`./scripts/serve.sh`が「両方が存在します」で止まります。そのときは`data/kindle.json`を消してください（保存先のほうが新しい一覧です）。

#### ページのボタンから、今すぐ取得する

「蔵書管理」の「🔄 Kindle を今すぐ取得」を押すと、サーバーが`./scripts/fetch-kindle-library.sh fetch --sign-in-if-needed`を動かし、終わると、ページを開き直さなくても、新しい本を蔵書に足します。取得の途中であることと結果（取り込んだ冊数、新しい本がなかったこと、失敗した理由）は、画面の上に出ます。取り込む本の決まりと、失敗したときの対処は、定期実行のときと同じです（後述）。

- 先に「初回の設定」（`npm install`、`npx playwright install chromium`、`login`）を済ませておきます。サインインの期限が切れていたら、サーバーを動かしている PC の画面に、サインインのためのブラウザのウィンドウが開きます。そこでサインインすると（2 段階認証もここで行います）、ウィンドウが自動で閉じ、押し直さなくても取得が続きます。4 分たってもサインインが終わらないときと、ウィンドウを閉じたときは、取得は失敗で終わります。いつものブラウザでのサインインは、取得には使えません（取得は、専用のブラウザで行うためです）
- 取得の途中は、ボタンを押せません。取得が終わった後も、`.env`の`KINDLE_FETCH_MIN_INTERVAL_SECONDS`秒（既定 60 秒）が過ぎるまでは、押しても取得を始めず、あと何秒かを知らせます。ボタンを続けて押しても、Amazon へ続けて問い合わせないようにするためです。この間隔は、サーバーを起動し直すと数え直します。ターミナルからの取得は数えません
- 取得を始められるのは、サーバーを動かしている PC で開いたページからだけです（`localhost`で開いても、その PC の LAN のアドレスで開いても始められます）。`BIND`を変えてほかの端末から開いているときは、ボタンを押しても始まらず、その理由が出ます
- ターミナルからの取得や`login`と重なると、後から動いたほうが、ブラウザを起動できずに失敗します（同じプロファイルを使っているため）。その理由が画面に出るので、少し待ってから押し直します
- ブラウザの起動や終了が固まって取得が終わらないときは、`.env`の`KINDLE_FETCH_TIME_LIMIT_SECONDS`秒（既定 600 秒）で打ち切り、起動したブラウザも止めます。時間切れで打ち切ったことが、失敗の理由として画面に出ます（答えのない通信を先に切るブラウザでは、サーバーに届かなかったと出て、時間切れの理由は、打ち切りの後にページを開くと出ます）。その後は、ほかの失敗と同じく、間隔が過ぎれば押し直せます。`.env`の値を変えたときは、サーバーを起動し直すと、ボタンからの取得に効きます
- 取得の途中でページを閉じても、取得は最後まで動きます。取得した本は、次にページを開いたときに取り込まれます
- systemd のサービスとして起動しているときは、取得もサービスの環境で動きます。`node`が見つからないと出たら、`.env`の`KINDLE_NODE_BIN`に`node`の場所を書いて、サービスを起動し直します
- 取得のスクリプトの表示（問い合わせの回数や、失敗の詳しい内容）は、サーバーを起動した端末に出ます（systemd のサービスとして起動しているときは`journalctl --user -u book-logs -e`）
- 取得の途中に、サーバーを`kill`で止めると、取得のプロセスだけが残って最後まで動きます（Ctrl+C、端末を閉じる、`systemctl --user stop`では、取得も止まります）。残っている間は、次の取得がブラウザを起動できずに失敗します

#### アプリが取り込む本

- 2 回目からは、前に読んだ一覧になかった本を蔵書に足します。一度一覧で確かめた本は、蔵書から消しても、次の起動や次の取得で戻りません
- 初めて自動で取り込むときは、蔵書にある、Kindle から取り込んだ本（「手動で本を追加」で入れた本は含みません）のどれよりも後に買った本だけを足します。それより前に買った本で蔵書にないものは、取り込まなかったか消した本とみなして足しません（足したい本は「📥 Kindleインポート」で`kindle.json`を選べば取り込めます）。Kindle から取り込んだ本が蔵書に 1 冊もなければ、一覧の本をすべて足します
- 一覧で確かめた本の記録は、データベースに持ち、`library.json`には含まれません。どのブラウザで開いても、同じ記録を使います
- 足すのは本だけです。前からある本のメモ・本棚・並び順・シリーズ設定は変えません
- 取り込んだ本があると、画面の上に冊数が出ます。「💾 データエクスポート」で`library.json`に残すのは、これまでと同じです

#### 取得に失敗したとき

取得の結果は`data/kindle-fetch-status.json`に記録されます。最後の取得が失敗していると、アプリの画面の上に、失敗した日時と理由が出ます（次に取得が成功するまで出続けます）。

| 理由 | 対処 |
| --- | --- |
| サインインしていない、サインインの期限が切れた | `./scripts/fetch-kindle-library.sh login`でサインインし直す。ページのボタンから取得したときは、開いたブラウザのウィンドウでサインインする |
| サインインが終わらなかった、サインインの途中でウィンドウが閉じられた | ページのボタンを、もう一度押して、開いたウィンドウでサインインを終える |
| `node`が見つからない、`node`が古すぎる | `.env`の`KINDLE_NODE_BIN`に、Node.js 22 以上の`node`の場所を書く |
| スクリプトの引数が正しくない | `login`・`fetch`・`fetch-reading`のどれか 1 つを指定しているかを確かめる |
| Amazon が応答しなかった | 時間を置いて、ボタンを押し直す。続くときは`fetch --headed`で画面を確かめる |
| 取得が制限時間のうちに終わらなかった | 時間を置いて、ボタンを押し直す。続くときは`fetch --headed`で画面を出して、どこで止まるかを確かめる。本が多くて初回の取得に時間がかかるときは、`.env`の`KINDLE_FETCH_TIME_LIMIT_SECONDS`を大きくする（ページのボタンから取得しているときは、サーバーを起動し直す） |
| 取得が制限時間を過ぎても終わらず、外から止めた | 個人データの保存先（同期フォルダなど）を読み書きできるかを確かめる。次の取得がブラウザを起動できないと出たら、残っている取得のブラウザを止める |
| 取得の制限時間が正しくない | `.env`の`KINDLE_FETCH_TIME_LIMIT_SECONDS`を、1 以上 2147483 以下の整数にする（空なら 600 秒）。ページのボタンから取得しているときは、サーバーを起動し直す。この誤りがあると、`login`も始まらない |
| Amazon が 0 冊の一覧を返した | 前の一覧を残しています。本が本当に 1 冊もなくなったのなら、`kindle.json`を消してから取得し直す |
| 依存パッケージを読み込めない（`Cannot find package`） | `npm install`を実行する |
| ブラウザの画面を出せない（`login`、`fetch --headed`、ページのボタンからのサインイン） | 画面を出す仕組みが動いていません。WSL なら、Windows の PowerShell で`wsl --shutdown`を実行して WSL を起動し直す。直らなければ`wsl --update`を試す。サーバーを systemd のサービスとして動かしていて、端末からの`login`では開けるのにボタンからは開けないときは、`.env`に`DISPLAY`（端末で`echo $DISPLAY`を実行して出る値）を書いて、サービスを起動し直す |
| ブラウザを起動できない | `npx playwright install chromium`を実行する。プロファイルのフォルダを、ほかのブラウザで開いていないか確かめる |
| ほかの取得かサインインの途中です | `login`・`fetch`・`fetch-reading`は、同時に 1 つだけ動きます。先に動いているものが終わるまで待って、やり直す。このときは、取得の記録は書き換わらない |
| `flock`コマンドが見つからない、ロックできない | 取得とサインインを同時に 1 つだけにするのに使う。`util-linux`を入れる（多くの Linux には初めから入っている）。入っているのにロックできないときは、`data`フォルダが、ロックを使えない場所（ネットワークや同期のフォルダなど）にないかを確かめる |
| 一覧の応答や画面を読めない | `login`でサインインし直す。直らなければ、Amazon の画面の作りが変わった可能性があるので、`fetch --headed`で画面を確かめる |

取得に失敗しても、前に取得した`kindle.json`はそのまま残ります。

ページのボタンから取得したときは、上のほかに、サーバーが取得を始めなかった理由（取得の途中、ターミナルからの取得やサインインの途中、前の取得から間隔が空いていない、ほかの端末から開いている、取得のスクリプトを起動できない、`flock`コマンドがない）が出ることがあります。「今回の失敗の理由が記録されていない」と出たときは、取得のスクリプトが失敗を記録できずに終わっています。サーバーの表示（起動した端末。systemd のサービスなら`journalctl --user -u book-logs -e`）を確かめてください。

Amazon が漫画としているかの値を受け取れなかったとき（Kindle for Web がサインインを求めた、応答がない、画面の作りが変わった）は、本の一覧の取得は成功のままで、受け取れなかった冊数と理由が、画面の上の知らせに出ます。新しい本の取り込みは、いつもどおり行います。値は、次の取得で受け取り直します。続くときは、`login`でサインインし直してください。

取得は成功しているのに、アプリが`data/kindle.json`を読めないとき（リンクがない、`BOOKSHELF_DATA_DIR`の指定が違う）と、取得した冊数とアプリが読んだ一覧の冊数が違うとき（古いファイルを読んでいる）も、画面の上に知らせが出ます。`./scripts/serve.sh`で起動しているか、`.env`の`BOOKSHELF_DATA_DIR`が正しいかを確かめてください。

取得の途中でプロセスが止められたときは、画面に何も出ません。`data/kindle-fetch-status.json`の日時が進んでいるかで確かめられます。

### 読んだ位置を控える（オプション）

Kindle for Web（read.amazon.co.jp）が持つ、本ごとの「読んだ位置」を取得して、控えを残す仕組みです。控えを毎日ためておくと、前の控えより位置が進んだ本から、いつ、どの本を読んだかを組み立てられます。今あるのは、控えを取るコマンドと、それを毎日動かす設定（下の「毎日、自動で控える」）までです（履歴の画面は、これから足します）。

```bash
# 初回だけ: Amazon にサインインする（本の一覧の取得と同じ。済んでいれば要らない）
./scripts/fetch-kindle-library.sh login

# 読んだ位置を取得して、控えを書く
./scripts/fetch-kindle-library.sh fetch-reading
```

- **取得するもの**: 「最近の順」の並び（50 冊まで）、上から順の本の位置、読書インサイトの「読んだ日」。位置は、前の控えから変わっていない本が 3 冊続いたところでやめます（前の控えにない本や、位置が変わった本があれば、続けます）。控えが 1 つもない初回は、20 冊を取得します。上限は`.env`の`KINDLE_READING_BOOK_COUNT`（既定 50）です
- **ウィンドウが出ます**: 画面を出さないブラウザでは、Kindle for Web が一部の求めを断るので、取得のたびに、ブラウザのウィンドウが開いて、終わると閉じます。本を開く操作はしないので、Amazon の側の「読んだ位置」や「最近の順」は変わりません
- **かかる時間**: Amazon へ続けて問い合わせないよう、求めの間を 1.5 秒空けます。全体は`KINDLE_FETCH_TIME_LIMIT_SECONDS`（既定 600 秒）で打ち切ります。残りの時間が足りなくなったら、そこまでの分を控えに書いて終わります
- **利用規約**: 本の一覧の取得と同じく、Amazon の利用規約は自動のデータ取得を禁じています。使うかどうかは自分で判断し、取得は 1 日 1 回ほどに抑えてください

#### 控えの置き場所

控えは、取得 1 回につき、`data/reading-log/`に 2 つのファイル（位置の控え`…snapshot.json`と、取得の後の記録`…followup.json`）として書きます。

- **書いたファイルは、手で書き換えたり、名前を変えたりしないでください**。履歴は、控えを比べて組み立てるので、書き換えると、読んでいない本が読んだことになったり、その逆になったりします
- `.env`の`BOOKSHELF_DATA_DIR`があれば、取得の初めと終わりに、その中の`reading-log/`と写し合います（片方にしかないファイルを、もう片方へ写す。上書きはしない）。**ほかの個人データと違い、リンクにはしません**。同期フォルダが見えないとき（起動直後など）でも、この PC の中に控えを書けるようにするためです。見えなかった回の控えは、次に見えたときに写ります
- 保存先にだけあるファイル（ほかの PC で取った控え）は、この PC の中へ写ります。同じ名前で中身が違うファイルは、どちらも書き換えずに、知らせを出します

#### 取得に失敗したとき

結果は`data/reading-fetch-status.json`に記録されます（本の一覧の取得の記録とは別です）。失敗の理由と対処は、上の「取得に失敗したとき」の表と同じです。サインインが切れたときは、`./scripts/fetch-kindle-library.sh login`でサインインし直します。

一部の本の位置を読めなかった、保存先へ写せなかった、読んだ日を取得できなかった、などは、控えを書けていれば成功として記録し、`notices`に知らせを残します。どの本の位置も読めなかったときは、失敗です。

#### 失敗を Slack で知る

`.env`の`KINDLE_READING_SLACK_WEBHOOK_URL`に、Slack の Incoming Webhook の URL を書くと、読んだ位置の取得の失敗を、Slack で知らせます。

- 送るのは、**失敗が始まったとき**、**失敗が続いているとき**（前に送ってから 23 時間たつごとに 1 度）、**直ったとき**だけです。成功が続いている間は、何も送りません
- 送る文には、日時と失敗の理由だけが入ります。本の題名や ID は入りません
- Slack へ送れなかったときは、次の取得の終わりに、起きた順に送り直します（同じ知らせが 2 度届くことがあります）
- URL が`https://hooks.slack.com/services/`で始まっていなければ、取得を始めずに失敗にします

#### 毎日、自動で控える

systemd のユーザータイマーで、1 日 1 回、読んだ位置の取得を動かせます。

`~/.config/systemd/user/`に、次の 2 つのファイルを作ります（パスは環境に合わせて書き換える。`%h`はホームディレクトリ）。

```ini
# ~/.config/systemd/user/book-logs-reading.service
[Unit]
Description=book_logs: Kindle の読んだ位置を控える
# 断られ続けたときに、起動を 10 回で止める（初めの 1 回と、やり直しの 9 回。60 秒おきなので、9 分ほど）
StartLimitIntervalSec=3600
StartLimitBurst=10

[Service]
# oneshot にはしない。systemd は、oneshot のサービスに RestartForceExitStatus= を書くと、読み込みを断る
Type=exec
WorkingDirectory=%h/book_logs
ExecStart=%h/book_logs/scripts/fetch-kindle-library.sh fetch-reading
# ほかの取得かサインインの途中で、断られたときだけ、間をあけてやり直す
RestartForceExitStatus=75
RestartSec=60
```

```ini
# ~/.config/systemd/user/book-logs-reading.timer
[Unit]
Description=book_logs: Kindle の読んだ位置を、毎日控える

[Timer]
OnCalendar=*-*-* 00:30
Persistent=true

[Install]
WantedBy=timers.target
```

タイマーを登録する前に、サービスとして 1 度動かして、控えができることを確かめます。systemd から動かすと、端末とは環境が違うので、端末からは取得できても、`node`が見つからなかったり、ブラウザの画面を出せなかったりすることがあります。

```bash
systemctl --user daemon-reload
systemctl --user start book-logs-reading        # 1 度動かす（ブラウザのウィンドウが開き、1 分ほどで終わる）
journalctl --user -u book-logs-reading -e       # 「✅ … 冊の読んだ位置を … に控えました」と出ていれば、取得できている
systemctl --user enable --now book-logs-reading.timer   # タイマーを登録する（取得は、次の時刻に動く）
```

`node`が見つからないと出たら、`.env`の`KINDLE_NODE_BIN`に、`node`の場所を絶対パスで書きます。ブラウザを起動できないと出たら、上の「取得に失敗したとき」の表の、ブラウザの画面を出せないときの対処を見てください。

| したいこと | コマンド |
| --- | --- |
| 次に動く時刻と、前に動いた時刻を見る | `systemctl --user list-timers book-logs-reading.timer` |
| 取得の表示や、失敗の理由を読む | `journalctl --user -u book-logs-reading -e` |
| 時刻を待たずに、今すぐ動かす | `systemctl --user start book-logs-reading` |
| 毎日の取得をやめる | `systemctl --user disable --now book-logs-reading.timer` |

- **動かす時刻は、日付が変わってから 1 時間のうちにします**（例は 0 時 30 分）。前の控えから位置が進んだ本を「その間に読んだ本」とし、この 1 時間のうちの取得は、前の日の分として数えます（日付が変わってから取得までに読んだ分も、前の日に入ります）。それより後の時刻に動かすと、前の控えからの間が 2 日にかかり、読んだ日を 1 日に決められないことが増えます
- **PC が止まっていて逃した回は、次に起動したときに動きます**（`Persistent=true`）。逃した回が何日分あっても、動くのは 1 回です。この回は、時刻がずれ、前の控えからの間もあくので、読んだ日を 1 日に決められないことがあります。起動した直後で、画面を出す仕組みがまだ動いていなければ、ブラウザを起動できない失敗として記録され、その回はやり直しません
- **ほかの取得かサインインの途中だったとき**は、60 秒あけてやり直します。10 回続けて断られると（9 分ほど）、その回は諦めます（このときは、結果の記録も書かれません）。諦めた後は、上の「今すぐ動かす」も、1 時間たつまで断られます。すぐに動かすには、先に`systemctl --user reset-failed book-logs-reading`を実行します。ほかの理由の失敗では、やり直しません。次の日の回を待つか、理由を直してから、「今すぐ動かす」で動かします
- **サインインが切れていたら**、サインインの画面を開いて待たずに、失敗を記録して終わります。`./scripts/fetch-kindle-library.sh login`でサインインし直してください。気づけるように、上の「失敗を Slack で知る」を設定しておくことを勧めます
- **取得のたびに、ブラウザのウィンドウが 1 分ほど開きます**。画面を出す仕組み（WSL なら WSLg）が動いていないと、ブラウザを起動できない失敗になります
- 起動した直後で、保存先（同期フォルダ）がまだ見えないときも、控えは`data/reading-log/`に書かれます。保存先へは、次の取得で写ります
- ログインしていない間も動かすには、サーバーのサービスと同じく、`loginctl enable-linger "$USER"`が要ります。WSL では、WSL 自体が動いている間だけ、タイマーが動きます
- タイマーは、そのときリポジトリのフォルダにあるスクリプトと`.env`を使います。リポジトリを更新しても、登録し直す必要はありません

### データの永続化とバックアップ

画面で付けたメモ・本棚は、この PC のデータベース（既定`~/.local/share/book_logs/book_log.sqlite3`）に、変えるたびに保存されます。

#### データベースのバックアップ

`.env`の`BOOKSHELF_DATA_DIR`を設定していれば、`./scripts/serve.sh`の起動時と終了時に、データベースの写しを`BOOKSHELF_DATA_DIR/db-backups/`に残します。

- 写しの名前は`book_log-<年月日>-<時分秒>.sqlite3`です。前の写しから何も書き込んでいなければ、写しを増やしません
- 残す写しは新しいものから`BOOK_LOG_BACKUP_KEEP`個（既定 30）で、超えた分は古いものから消します
- バックアップを作れないとき（保存先のフォルダに書けない、いちばん新しい写しが壊れていて読めない、など）は、起動時はサーバーを起動せず、終了時は終了コードを 0 以外にして、理由を表示します
- サーバーを起動したままの間は、バックアップを作りません。長く起動したままにするときは、ときどき起動し直してください
- `BOOKSHELF_DATA_DIR`を設定していなければ、バックアップしません

バックアップから戻すには、サーバーを止め、写しを`BOOK_LOG_DB_PATH`の場所（既定`~/.local/share/book_logs/book_log.sqlite3`）へコピーしてから起動します。

データベースそのものは、同期フォルダに置かないでください。同期の途中でファイルが壊れることがあります。

#### library.json にエクスポートして残す

データベースとは別に、読める形のファイルとして残すこともできます。

1. 「💾 データエクスポート」でlibrary.jsonをダウンロード
2. ダウンロードしたファイルを`data/library.json`として保存

「🔄 サーバーデータを適用」を押すと、`data/library.json`の内容でデータベースを上書きします。エクスポートした時点の内容に戻したいときに使います。

#### 個人データはGitで管理しない

購入した本の一覧は個人データのため、`data/library.json`・`data/KindleHighlights/`などは既定で`.gitignore`に入っています。公開リポジトリにpushしても蔵書データは含まれません。

#### 同期フォルダ（Google Drive / Dropbox / OneDrive など）にバックアップする

個人データの実体を任意のフォルダに置き、`data/`からシンボリックリンクで参照できます。同期フォルダを指定すれば、保存した時点でバックアップされます。保存先は`.env`に書くため、リポジトリには含まれません。

1. `.env`の`BOOKSHELF_DATA_DIR`に保存先を書く（空白を含むパスもそのまま書けます）

   ```bash
   # 例: WSL から Windows の Google Drive フォルダを指定
   BOOKSHELF_DATA_DIR=/mnt/c/Users/<ユーザー名>/My Drive/virtual-bookshelf
   ```

2. `./scripts/serve.sh`で起動する（起動のたびに`data/`のリンクが`.env`の保存先に合わせられます）

保存先を変えるときは、`.env`を書き換えて`./scripts/serve.sh`を起動し直します（元の保存先のファイルは移動されないため、必要なら手動でコピーしてください）。

リンクだけを作り直したい場合は`./scripts/link-data-dir.sh`を実行します。保存先は「引数 → 環境変数`BOOKSHELF_DATA_DIR` → `.env`」の順で決まります。

- 対象は`data/library.json`・`data/KindleHighlights/`・`data/kindle.json`です（`HighlightsASCII/`と`highlights-index.json`は`generate-highlights-index.sh`で再生成でき、`kindle-fetch-status.json`は取得のたびに書き換わるため対象外。読んだ位置の控え`data/reading-log/`は、リンクにせず、取得のたびに保存先の`reading-log/`と写し合う）
- `data/`に実ファイルがあり、指定先に同名のものがなければ指定先へ移動します。両方にある場合は上書きせずに中断します
- 「💾 データエクスポート」したファイルを残すときは、指定したフォルダの`library.json`に上書き保存します
- データベースのバックアップは、指定したフォルダの`db-backups/`にできます（リンクは作りません）

## 📱 対応環境

- **ブラウザ**: Chrome, Firefox, Safari, Edge (最新版)
- **デバイス**: デスクトップ、タブレット、スマートフォン
- **要件**: JavaScript有効。サーバーを動かすPCに Python 3.10 以上

## 🔒 プライバシー

- 個人データは、この PC の中のデータベース（SQLite）に保存
- 蔵書データ（`data/library.json`など）は既定でGit管理外（公開リポジトリにも含まれない）
- 公開設定しない限り個人メモは非公開
- サーバーは、この PC の中で動くローカルサーバーだけ。既定では、この PC からしか接続できない（`BIND=127.0.0.1`）。ほかのサイトのページからは、読むことも書くこともできない
- Kindle の本の自動取得を使う場合、Amazon のサインインの情報はリポジトリの外のフォルダ（既定`~/.local/share/book_logs/kindle-profile`）にだけ保存

## 🤝 カスタマイズのヒント

### スタイルのカスタマイズ

- `css/bookshelf.css`でカラーテーマや表示サイズを調整
- CSS変数`--book-width`, `--book-height`で本のサイズ調整

### 機能の追加

- 新機能は、層に合うフォルダ（`js/domain` `js/usecases` `js/adapters` `js/ui`）に部品として足し、`js/main.js` でつなぐ
- スタイリングは`css/bookshelf.css`に追加

### Amazon Associatesの設定

- `data/config.json`の`affiliateId`を変更
- アフィリエイトプログラムの利用規約を確認

## 📄 ライセンス

MIT License

---

## 💡 参考リソース

### 必須ツール

- [Kindle Bookshelf Exporter](https://chromewebstore.google.com/detail/kindle-bookshelf-exporter/olimpmeljimffgjonlpmiaebaonnegdp) - Kindleデータエクスポート用Chrome拡張機能
- [Obsidian Kindle Plugin](https://github.com/hadynz/obsidian-kindle-plugin) - Kindleハイライト抽出用Obsidianプラグイン

### 関連リソース

- [元のVirtual Bookshelf](https://github.com/karaage0703/virtual-bookshelf)
- [Amazon Associates Program](https://affiliate.amazon.com/)

🎉 **Happy Reading!** あなただけの素敵な本棚を作成してください！
