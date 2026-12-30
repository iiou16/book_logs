#!/bin/bash
# .env の設定でローカルサーバー（ファイルの配信と、データベースへの保存の API）を起動する。
# - BOOKSHELF_DATA_DIR があれば、起動前に data/ のリンクをその保存先に合わせる
# - 起動前にハイライトのインデックスを作り直す（KindleHighlights/ に足したファイルが再起動だけで反映される）
# - PORT（既定 8000）と BIND（既定 127.0.0.1）で待ち受ける
# - この PC の中からの名前（localhost など）と BIND のアドレスのほかの名前で開くなら、
#   その名前を BOOK_LOG_ALLOWED_HOSTS に空白で区切って書く
# - 蔵書・メモ・本棚などは BOOK_LOG_DB_PATH（既定 ~/.local/share/book_logs/book_log.sqlite3）のデータベースに保存する
# - BOOKSHELF_DATA_DIR があれば、起動時と終了時に、データベースが前の写しから変わっていれば、写しを db-backups/ に残す
#   （残す数は BOOK_LOG_BACKUP_KEEP、既定 30）
# - 画面の「今すぐ取得」のボタンが押されたら、scripts/fetch-kindle-library.sh の fetch（本の一覧）か fetch-reading（読書の記録）を動かす。
#   前の取得（どちらでも）が終わってから KINDLE_FETCH_MIN_INTERVAL_SECONDS 秒（既定 60）が空くまでは、次の取得を断る
# - 読んだ位置の控え（data/reading-log/）を、画面に渡す
# 各値は環境変数で指定すれば .env より優先される（例: PORT=9000 scripts/serve.sh）

set -euo pipefail

cd "$(dirname "$0")/.."
source scripts/_env.sh
load_env .env

PORT="${PORT:-8000}"
BIND="${BIND:-127.0.0.1}"
# 同期フォルダに置くと、同期の途中でデータベースが壊れることがあるため、既定はこの PC のディスクにする
DB_PATH="${BOOK_LOG_DB_PATH:-$HOME/.local/share/book_logs/book_log.sqlite3}"
BACKUP_KEEP="${BOOK_LOG_BACKUP_KEEP:-30}"
# ボタンを続けて押しても Amazon へ続けて問い合わせないように、取得と取得の間を空ける
KINDLE_FETCH_MIN_INTERVAL="${KINDLE_FETCH_MIN_INTERVAL_SECONDS:-60}"

SERVER_ARGS=(--port "$PORT" --bind "$BIND" --database "$DB_PATH" --static-root "$PWD")
SERVER_ARGS+=(--kindle-fetch-command "$PWD/scripts/fetch-kindle-library.sh")
SERVER_ARGS+=(--kindle-fetch-min-interval-seconds "$KINDLE_FETCH_MIN_INTERVAL")
# 取得のスクリプト（scripts/fetch-kindle-library.sh）が控えを足すフォルダと、同じ場所にする
SERVER_ARGS+=(--reading-log-dir "$PWD/data/reading-log")

# 名前に空白は入らないので、空白で区切って 1 つずつ渡す
for ALLOWED_HOST in ${BOOK_LOG_ALLOWED_HOSTS:-}; do
    SERVER_ARGS+=(--allow-host "$ALLOWED_HOST")
done

if [ -n "${BOOKSHELF_DATA_DIR:-}" ]; then
    scripts/link-data-dir.sh "$BOOKSHELF_DATA_DIR"
    SERVER_ARGS+=(--backup-dir "$BOOKSHELF_DATA_DIR/db-backups" --backup-keep "$BACKUP_KEEP")
else
    echo "ℹ️ BOOKSHELF_DATA_DIR が未設定のため、data/ 内のファイルをそのまま使います"
fi

# data/KindleHighlights のリンクが保存先に向いてから読む必要があるため、リンク作成のあとに実行する
scripts/generate-highlights-index.sh

if command -v python3 >/dev/null 2>&1; then
    PYTHON=python3
else
    PYTHON=python
fi

exec "$PYTHON" -m server "${SERVER_ARGS[@]}"
