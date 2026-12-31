#!/bin/bash
# Amazon の「データをリクエスト」で届いたファイル（Kindle の分）から、過去の読書のセッションを取り出して、控えのフォルダに足す。
# アプリは、控えのフォルダの記録から、「どの本を、いつ読んだか」の履歴を組み立てて、カレンダーとサマリーに出す。
#
# 使い方:
#   scripts/import-kindle-data.sh <Kindle.zip>          # 届いた ZIP をそのまま渡す（unzip コマンドが要る）
#   scripts/import-kindle-data.sh <広げたフォルダ>      # ZIP を広げたフォルダを渡す
#
# 読むもの（エクスポートの中の、この 2 つだけ）:
#   Kindle.Devices.ReadingSession/Kindle.Devices.ReadingSession.csv   読書のセッション（本、日時、読んだ時間、端末）
#   Digital.Content.Ownership/*.json                                  本の題名（蔵書にない本の題名を出すのに使う）
#
# 書くもの:
#   data/reading-log/<取り込んだ日時>-<ID>.sessions.json
#       取り出したセッション。端末の番号は、元に戻せない名前に置き換えて書く。書いたファイルは、書き換えない。
#       同じ中身の記録がもうあれば、書かない。BOOKSHELF_DATA_DIR があれば、次の読んだ位置の取得（fetch-reading）のときに、
#       その中の reading-log/ へ写る
#
# 読めない行が 1 つでもあれば、何も書かずに、終了コード 1 で終わる。引数の誤りは、終了コード 2 で終わる。
# 元のエクスポートは、読むだけで、書き換えない。ZIP を渡したときは、使う 2 種類だけを一時フォルダに広げ、終わったら消す
#
# .env の項目（環境変数で指定すれば .env より優先される）:
#   KINDLE_NODE_BIN      node の場所（既定 node）

set -euo pipefail

READING_LOG_DIR="data/reading-log"
REQUIRED_NODE_MAJOR=22
EXIT_CODE_INVALID_ARGUMENTS=2
# unzip が、取り出すように指定したもののうち、どれかが ZIP の中にないときに返す終了コード
UNZIP_EXIT_CODE_NO_MATCH=11
UNZIP_MESSAGE_LINES=3

if [ "$#" -ne 1 ]; then
    echo "❌ 引数は、届いた ZIP か、それを広げたフォルダの 1 つです。例: scripts/import-kindle-data.sh ~/Downloads/Kindle.zip" >&2
    exit "$EXIT_CODE_INVALID_ARGUMENTS"
fi
# この後でリポジトリのフォルダへ移るので、その前に、渡された場所を、移っても変わらない形にする
SOURCE="$(realpath -- "$1" 2>/dev/null)" || SOURCE=""
if [ -z "$SOURCE" ] || [ ! -e "$SOURCE" ]; then
    echo "❌ 指定されたファイルかフォルダがありません: $1" >&2
    exit "$EXIT_CODE_INVALID_ARGUMENTS"
fi

cd "$(dirname "$0")/.."
source scripts/_env.sh
load_env .env
NODE_BIN="${KINDLE_NODE_BIN:-node}"

if ! command -v "$NODE_BIN" >/dev/null 2>&1; then
    echo "❌ node が見つかりません。Node.js $REQUIRED_NODE_MAJOR 以上を入れるか、.env の KINDLE_NODE_BIN に node の場所を書いてください" >&2
    exit 1
fi
if ! "$NODE_BIN" -e "process.exit(Number(process.versions.node.split('.')[0]) >= $REQUIRED_NODE_MAJOR ? 0 : 1)"; then
    echo "❌ node が古すぎます。Node.js $REQUIRED_NODE_MAJOR 以上が要ります（使った node: $NODE_BIN）" >&2
    exit 1
fi

EXPORT_DIR="$SOURCE"
if [ -f "$SOURCE" ]; then
    if ! command -v unzip >/dev/null 2>&1; then
        echo "❌ unzip コマンドが見つかりません。unzip を入れるか、ZIP を広げたフォルダを指定してください" >&2
        exit 1
    fi
    # 端末の番号などが入ったファイルを、この PC に広げたまま残さないように、使う 2 つだけを一時フォルダに広げて、終わったら消す
    EXPORT_DIR="$(mktemp -d)"
    trap 'rm -rf -- "$EXPORT_DIR"' EXIT
    UNZIP_STATUS=0
    UNZIP_MESSAGES="$(unzip -q "$SOURCE" 'Kindle.Devices.ReadingSession/*' 'Digital.Content.Ownership/*' -d "$EXPORT_DIR" 2>&1)" || UNZIP_STATUS=$?
    # 使うファイルが ZIP の中にないときは、どのファイルがないかを、node の側が伝える
    if [ "$UNZIP_STATUS" -ne 0 ] && [ "$UNZIP_STATUS" -ne "$UNZIP_EXIT_CODE_NO_MATCH" ]; then
        echo "❌ ZIP を広げられません（unzip の終了コード $UNZIP_STATUS）: $SOURCE" >&2
        # ZIP でないファイルには、unzip が長い説明を出すので、理由の分かる初めの行だけを出す
        printf '%s\n' "$UNZIP_MESSAGES" | head -n "$UNZIP_MESSAGE_LINES" >&2
        exit 1
    fi
fi

"$NODE_BIN" scripts/kindle-import/main.mjs "$EXPORT_DIR" "$READING_LOG_DIR"
