# 📖 book_log Template

あなたの個人読書ライブラリを美しく展示するWebアプリケーションテンプレートです。

## 🎯 概要

このテンプレートは、iPadのKindleアプリや他の電子書籍リーダーで読書をしている方向けの、個人蔵書管理・展示システムです。読んだ本を見つけやすくし、5星評価システムで本を評価・管理できます。

### 主な機能

- 📖 **2つの表示モード**: 表紙表示・リスト表示
- 📱 **Kindle for Webで読む**: Kindleインポートした本は、表紙か「📖 読む」ボタンを押すと Kindle for Web（read.amazon.co.jp）が別タブで開く。Amazonの商品ページは詳細画面から開ける。手動追加・Google Play Booksの本は今までどおりストアのページを開く
- 📚 **シリーズ詳細**: シリーズにまとめて表示している本は、表紙を押すとシリーズ詳細が開く。巻は TOP ページと同じカードで並び、表紙と「📖 読む」の動きも TOP ページの本と同じ。「詳細」を押すとシリーズ詳細を閉じて本の詳細が開く。表紙表示・リスト表示は TOP ページのモードで開き、シリーズ詳細の中で切り替えられる
- ✏️ **シリーズの手動設定**: タイトルから自動でシリーズにまとまらない本は、「📚 シリーズにまとめる」画面で検索して選び、まとめて 1 つのシリーズにできる。誤ってシリーズにまとまった本を外すこともできる
- 📚 **複数本棚管理**: テーマ別本棚の作成・キュレーション
- ⭐ **5星評価システム**: 1-5星による本の評価管理・フィルタリング
- 🎯 **ハイライト表示**: bookIdベースでKindleのマーカー情報を自動読み込み
- 📝 **個人メモ**: 本ごとのレビューとおすすめ文

- 🔍 **検索・フィルター**: タイトル・著者・星評価での絞り込み
- 📊 **読書統計**: 総蔵書数の表示
- 🔗 **Amazon Associates**: アフィリエイトIDを設定すると、Amazonへのリンクにアフィリエイトタグを付ける
- 🌐 **公開・共有**: 本棚ごとの公開設定と静的ページ生成
- 💾 **データエクスポート**: 設定・星評価・メモの永続化
- 📥 **蔵書管理**: Kindleインポート、手動追加、Google Books追加、削除機能
- 🔄 **ハイライトファイル管理**: スクリプトベースでのハイライトインデックス生成
- 🔀 **並び替え機能**: ドラッグ&ドロップによる本の順序変更・保存
- 📗 **複数ストア対応**: Amazon/KindleとGoogle Play Booksの両方に対応

## 🚀 使い始めるには

### 1. このテンプレートを使用してリポジトリを作成

1. GitHub上でこのリポジトリの「Use this template」ボタンをクリック
2. 新しいリポジトリ名を入力（例: `my-bookshelf`）
3. 「Create repository from template」をクリック

### 2. リポジトリをGitHubに公開

1. 作成したリポジトリをPublic（公開）に設定
2. ファイルがすべてアップロードされていることを確認

### 3. GitHub Pagesを有効化

1. 作成したリポジトリで Settings > Pages を開く
2. Source を「Deploy from a branch」に設定
3. Branch を「main」に設定
4. Saveボタンをクリック
5. 数分待つとサイトが公開される（URLが表示されます）

### 4. あなたの本を追加する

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

### 5. カスタマイズ

#### デフォルト設定 (data/config.json)

アプリケーションのデフォルト設定を`data/config.json`で指定できます。サイドバーの「⚙️ 設定エクスポート」ボタンで現在の設定をエクスポートすることもできます。

| 設定項目 | 説明 | 値 |
| --------- | ------ | ----- |
| `affiliateId` | Amazon AssociatesのアフィリエイトID | 文字列（例: `"your-id-22"`）。空文字`""`ならアフィリエイトタグを付けない（既定） |
| `defaultView` | デフォルトの表示モード | `"covers"`: 表紙表示、`"list"`: リスト表示 |
| `coverSize` | 表紙サイズ | `"small"`: 小、`"medium"`: 中、`"large"`: 大 |
| `booksPerPage` | 1ページあたりの表示数 | `25`, `50`, `100`, `200`, `"all"` |
| `enableSeriesGrouping` | シリーズグループ化 | `true`: 有効、`false`: 無効 |
| `showImagesInOverview` | 概要での画像表示 | `true`: 表示、`false`: 非表示 |
| `sortOrder` | 並び順 | `"custom"`: カスタム順、`"acquiredTime"`: 購入日、`"title"`: タイトル、`"authors"`: 著者 |
| `sortDirection` | 並び方向 | `"asc"`: 昇順、`"desc"`: 降順 |

書かなかった項目には、既定値（表紙表示、表紙サイズ中、50冊、シリーズグループ化あり、画像表示あり、カスタム順、降順）が使われます。表にない値を書くと、起動時にどの項目が不正かを表示して止まります。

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

- **アフィリエイトID**: `data/config.json`の`affiliateId`を変更（使わない場合は`""`のままにする。キーごと消すと、ブラウザに保存済みの以前のIDが使われ続ける）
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
virtual-bookshelf/
├── index.html              # メインページ
├── css/
│   └── bookshelf.css      # スタイルシート
├── js/
│   ├── main.js            # 起動（ES モジュールの入口。index.html はこれだけを読み込む）
│   ├── package.json       # js/ 以下を ES モジュールとして扱う指定（Node.js でのテスト用）
│   ├── domain/            # ドメイン層（DOM・保存先・通信に触れない）
│   │   ├── book.js        # 本 1 冊のデータの形
│   │   ├── library.js     # 蔵書の形と、本を足す・書き換える・消す操作
│   │   ├── user-data.js   # ユーザーデータ（本棚・メモ・星評価・並び順）の形と、それを変える操作
│   │   ├── settings.js    # 表示の設定のスキーマ（項目、取りうる値、既定値）
│   │   ├── book-list.js   # 一覧に出す本の絞り込み、並び替え、シリーズでのまとめ、ページの切り出し
│   │   ├── library-file.js # 蔵書ファイル（library.json）の読み込みと書き出し
│   │   ├── highlights.js  # ハイライトのファイルからの、本文と位置の取り出し
│   │   ├── errors.js      # ドメインの例外
│   │   └── series.js      # 漫画シリーズ検出・グループ化
│   ├── usecases/          # ユースケース層（操作の流れ）
│   │   ├── library-session.js # 蔵書とユーザーデータの状態を持ち、操作を受けて保存し、変更を知らせる
│   │   ├── highlights-loader.js # 本のハイライトの読み込み
│   │   ├── series-catalog.js # 蔵書から判定した今のシリーズ（蔵書やシリーズ設定が変わるたびに判定し直す）
│   │   ├── import-books.js # Kindle のファイルから読んだ本のうち、蔵書にない本の取り込み
│   │   └── transfer-library.js # 蔵書と設定のエクスポート、蔵書ファイルの適用、蔵書のクリア
│   ├── adapters/          # アダプター層（保存先や外部とのやり取り）
│   │   ├── local-storage-repository.js # 蔵書とユーザーデータの、ブラウザ（localStorage）への保存と読み込み
│   │   ├── data-file-source.js # data/ 以下のファイル（library.json・config.json・ハイライト）と、共有ページのテンプレートの読み込み
│   │   ├── file-download.js # ファイルとしてのダウンロード
│   │   ├── errors.js      # 保存先・ファイル・Google Books とのやり取りの失敗を表す例外
│   │   ├── google-books-client.js # Google Books への問い合わせ（タイトル・著者・表紙）
│   │   ├── kindle-file-parser.js # Kindle のファイルの読み込みと解析
│   │   └── storage-keys.js # ブラウザ（localStorage）に保存するときのキー名と、旧いキー名からの引き継ぎ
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
│   │   ├── pagination-view.js # 一覧のページ送り
│   │   ├── book-drag-reorder.js # 一覧の本の、ドラッグでの並べ替え
│   │   ├── book-detail-view.js # 本の詳細（表示、編集、メモ、星評価、削除）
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
│   │   ├── import-view.js # Kindle の取り込みの画面（ファイルを選ぶ、取り込む本を選ぶ）
│   │   ├── add-book-view.js # 本を手で足す画面
│   │   ├── product-code-book-form.js # 本を手で足す画面の、商品コードの欄
│   │   ├── google-book-form.js # 本を手で足す画面の、Google Play Books の欄
│   │   ├── share-view.js  # 共有ページを作る画面と、作った共有ページを開く操作
│   │   ├── static-page-html.js # 共有ページの HTML の組み立て
│   │   └── data-transfer-view.js # エクスポート、サーバーデータの適用、蔵書のクリアのボタン
├── templates/
│   └── bookshelf-template.html # 静的ページテンプレート
├── static/                 # 静的ページファイル（手動配置・Git管理外）
│   └── bookshelf_*.html   # 生成された静的本棚ページ
├── data/
│   ├── library.json    # メイン蔵書データ（Git管理外）
│   ├── config.json     # ユーザー設定
│   ├── highlights-index.json # ハイライトファイルのASINマッピング（Git管理外・再生成可）
│   ├── KindleHighlights/  # ハイライトMarkdownファイル（元ファイル・Git管理外）
│   └── HighlightsASCII/   # ASCIIファイル名のハイライト（Web表示用・Git管理外・再生成可）
├── scripts/
│   ├── generate-highlights-index.sh # ハイライトインデックス生成スクリプト
│   ├── serve.sh           # .env の設定でローカルサーバーを起動
│   ├── link-data-dir.sh   # 個人データを外部フォルダに置くためのリンク作成スクリプト
│   └── _env.sh            # .env 読み込みの共通処理
├── sample/
│   └── sample_books.json  # サンプル蔵書データ（参考用）
├── tests/                  # ユニットテスト（node --test）と E2E テスト（tests/e2e/、Playwright）
├── package.json           # テスト実行用のスクリプトと E2E テスト用の依存パッケージ
├── playwright.config.js   # E2E テストの設定
├── .github/workflows/      # PR ごとにテストを流す CI（GitHub Actions）
├── .env.example           # ローカル設定の見本（コピーして .env を作る）
└── .gitignore             # Git除外設定
```

## 🛠️ ローカル開発

```bash
# 初回のみ: ローカル設定ファイルを作成して編集（.env は Git 管理外）
cp .env.example .env

# HTTPサーバーを起動（CORS制約回避のため）
./scripts/serve.sh
```

ブラウザで `http://localhost:8000` を開く（ポートは `.env` の `PORT` で変更可）

`scripts/serve.sh`は`.env`を読み、次のことを行います。

| `.env` の項目 | 既定値 | 内容 |
| --- | --- | --- |
| `BOOKSHELF_DATA_DIR` | なし | 個人データの保存先。設定すると起動前に`data/`のリンクをこの保存先に合わせる（後述「同期フォルダにバックアップする」） |
| `PORT` | `8000` | 待ち受けるポート |
| `BIND` | `127.0.0.1` | 待ち受けアドレス。`127.0.0.1`ならこのPCからのみ接続できる |

各項目は環境変数でも指定でき、環境変数が`.env`より優先されます（例: `PORT=9000 ./scripts/serve.sh`）。

また、起動前に毎回`scripts/generate-highlights-index.sh`を実行し、ハイライトのインデックス（`data/highlights-index.json`と`data/HighlightsASCII/`）を作り直します。インデックスの作成に失敗した場合はサーバーを起動しません。

`scripts/serve.sh`を使わずに起動する場合:

```bash
python -m http.server 8000 --bind 127.0.0.1
# または（データをシンボリックリンクで置く場合は --symlinks が必要）
npx serve . --symlinks
# または
php -S localhost:8000
```

`scripts/serve.sh`を使わない場合はハイライトのインデックスが自動では作られないため、起動前に次を実行してください。

```bash
./scripts/generate-highlights-index.sh
```

### テスト

ユニットテストは Node.js（22 以上）の組み込みテストランナーで実行します。依存パッケージのインストールは不要です。

```bash
npm test
```

E2E テスト（`tests/e2e/`）は Playwright で、ブラウザを実際に操作して画面を確かめます。
初回だけ依存パッケージとブラウザを入れてから実行します。ページの配信に Python 3 を使います。

```bash
npm install
npx playwright install chromium-headless-shell
npm run test:e2e
```

E2E テストは `data/` の蔵書を読まず、`tests/e2e/fixtures/` のテスト用データを使います。

develop と main に向けた PR では、GitHub Actions（`.github/workflows/test.yml`）がユニットテストと E2E テストを自動で流します。
どちらのジョブ（`unit-test`、`e2e-test`）も保護ルールの必須チェックにしているので、どちらかが失敗している PR はマージできません。

E2E テストが失敗したときは、実行結果のページから、原因を調べるためのトレース（`playwright-test-results`、7 日間保持）をダウンロードできます。

## 💾 データフォーマット

### ブラウザに保存されるデータ

画面で変えた内容は、ブラウザの localStorage に次のキーで保存されます。

| キー | 内容 |
| --- | --- |
| `bookLog_library` | 蔵書 |
| `bookLog_userData` | 本棚・メモ・星評価・並び順・手動のシリーズ設定・表示設定 |

アプリ名が Virtual Bookshelf だったころのキー（`virtualBookshelf_library`、`virtualBookshelf_userData`）で保存されたデータは、初めて開いたときに新しいキーへ自動で引き継ぎ、旧いキーは消します。
旧いキーと新しいキーの両方にデータがある場合は、どちらかのデータを失わないように引き継ぎを止め、画面にエラーを出します。どちらを残すか決めて、もう片方をブラウザの開発者ツール（Application → Local Storage）で消してから開き直してください。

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
      "memo": "素晴らしい本でした！詳細は[こちら](https://example.com)をご覧ください",
      "rating": 5
    },
    "-DFzEAAAQBAJ": {
      "title": "Google Books書籍タイトル",
      "authors": "著者名",
      "acquiredTime": 1756899555435,
      "readStatus": "UNKNOWN",
      "productImage": "https://books.google.com/...",
      "source": "google_books",
      "addedDate": 1756899555435,
      "memo": "",
      "rating": 0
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
  - `rating`: 星評価`1`〜`5`。未評価なら`0`
  - `updatedBookId`: 変更後商品コード（ASIN/ISBN-10）。詳細画面の編集で入れた本にだけ付く。Amazonで商品コードが変わった本のリンクと表紙画像は、元の商品コードの代わりにこちらを使う。以前の形式の`updatedAsin`で書かれたファイルも読み込める
- `bookshelves`の各本棚
  - `lastUpdated`: 本棚を編集したことがある場合だけ付く
  - `staticPageInfo`: 静的ページを生成したことがある場合だけ付く（`filename`、`lastGenerated`、`url`）
- `settings`: 画面で変更した表示設定。`affiliateId`は書き出されない（`data/config.json`で管理する）
- `seriesOverrides`: 手動で設定したシリーズ。キーは bookId で、ここにある本はタイトルからの自動判定を使わない。このキーが無いファイルは手動の設定が無いものとして読み込む
  - シリーズに入れる本: シリーズ名（`seriesName`）と巻数（`volumeNumber`、0 以上の整数）
  - シリーズから外した本: `{ "excluded": true }`。どのシリーズにも入らない
- `stats`: 書き出した時点の冊数（`totalBooks`）とメモ・評価のある本の数（`notesCount`）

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
4. **フィルター**: サイドバーで読書状況や星評価で絞り込み
5. **詳細表示**: 本の「詳細」ボタンで詳細モーダルを表示（TOP ページ・シリーズ詳細とも）
6. **星評価**: モーダル内で1-5星の評価を設定・変更・リセット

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
- 手動の設定は「💾 データエクスポート」の`library.json`に含まれる（`seriesOverrides`）

### 本棚管理

1. **本棚の作成**: 新しいテーマの本棚を作成
2. **本の追加**: 詳細モーダルで本を複数の本棚に追加
3. **公開設定**: 本棚ごとに公開・非公開を設定
4. **並び替え**: ドラッグハンドル（⋮⋮）で本の順序を変更
5. **静的ページ生成**: 公開本棚を静的HTMLページとして書き出し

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

### 星評価システム

1. **評価設定**: 詳細モーダルで本に1-5星の評価を設定
2. **評価リセット**: 「評価をリセット」ボタンで未評価に戻す
3. **フィルタリング**: チェックボックスで特定の星評価の本のみ表示
4. **複数選択**: 星2,3,4や星4,5など複数の評価を組み合わせ表示

### データの永続化とバックアップ

ブラウザで付けた評価・メモ・本棚は、まずブラウザのローカルストレージに保存されます。ファイルとして残すには次の手順を行います。

1. 「💾 データエクスポート」でlibrary.jsonをダウンロード
2. ダウンロードしたファイルを`data/library.json`として保存

ローカルストレージが空のとき（別のブラウザ、データ消去後など）は`data/library.json`から読み込まれるため、このファイルがバックアップ兼復元元になります。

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

- 対象は`data/library.json`と`data/KindleHighlights/`です（`HighlightsASCII/`と`highlights-index.json`は`generate-highlights-index.sh`で再生成できるため対象外）
- `data/`に実ファイルがあり、指定先に同名のものがなければ指定先へ移動します。両方にある場合は上書きせずに中断します
- 以後は「💾 データエクスポート」したファイルを、指定したフォルダの`library.json`に上書き保存します

## 📱 対応環境

- **ブラウザ**: Chrome, Firefox, Safari, Edge (最新版)
- **デバイス**: デスクトップ、タブレット、スマートフォン
- **要件**: JavaScript有効、LocalStorage利用可能

## 🔒 プライバシー

- 個人データはブラウザのローカルストレージに保存
- 蔵書データ（`data/library.json`など）は既定でGit管理外（公開リポジトリにも含まれない）
- 公開設定しない限り個人メモは非公開
- サーバーサイド処理なし（完全クライアントサイド）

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
- [GitHub Pages Documentation](https://pages.github.com/)
- [Amazon Associates Program](https://affiliate.amazon.com/)

🎉 **Happy Reading!** あなただけの素敵な本棚を作成してください！
