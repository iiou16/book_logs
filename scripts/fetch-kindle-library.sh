#!/bin/bash
# Kindle の購入済みの本の一覧を Amazon から取得し、kindle.json として保存する。
# アプリは起動時に data/kindle.json を読み、新しい本を蔵書に足す。
#
# 使い方:
#   scripts/fetch-kindle-library.sh login            # 初回と、サインインの期限が切れたとき。ブラウザが開くのでサインインする
#   scripts/fetch-kindle-library.sh fetch            # 一覧を取得する。タスクスケジューラや cron から、1 日 1 回ほど呼ぶ
#   scripts/fetch-kindle-library.sh fetch --headed   # ブラウザの画面を出して取得する（うまく取得できないときの確認用）
#
# 保存するもの:
#   kindle.json                     本の一覧。BOOKSHELF_DATA_DIR があればその中、なければ data/ に書く
#   data/kindle-fetch-status.json   取得の結果（成功か失敗か、失敗の理由）。アプリが読んで、失敗を画面に出す
#
# .env の項目（環境変数で指定すれば .env より優先される）:
#   BOOKSHELF_DATA_DIR   個人データの保存先
#   KINDLE_PROFILE_DIR   サインインの情報を持つ、ブラウザのプロファイルのフォルダ（既定 ~/.local/share/book_logs/kindle-profile）。
#                        同期フォルダやリポジトリの中には置かない
#   KINDLE_NODE_BIN      node の場所（既定 node）。定期実行では PATH が通っていないことがあるので、そのときに絶対パスで書く

set -euo pipefail

cd "$(dirname "$0")/.."
source scripts/_env.sh
load_env .env

PROFILE_DIR="${KINDLE_PROFILE_DIR:-$HOME/.local/share/book_logs/kindle-profile}"
if [ -n "${BOOKSHELF_DATA_DIR:-}" ]; then
    BOOKS_FILE="$BOOKSHELF_DATA_DIR/kindle.json"
else
    BOOKS_FILE="data/kindle.json"
fi

STATUS_FILE="data/kindle-fetch-status.json"
NODE_BIN="${KINDLE_NODE_BIN:-node}"

if ! command -v "$NODE_BIN" >/dev/null 2>&1; then
    # 記録には、指定された場所を入れない。引用符などが入っていると、記録が JSON として読めなくなるためである
    MESSAGE="node が見つかりません。.env の KINDLE_NODE_BIN に node の場所を書いてください"
    echo "❌ $MESSAGE（探した場所: $NODE_BIN）" >&2
    # 定期実行の失敗は誰も見ていないので、node を呼べないときも、アプリの画面で気づけるように記録する。
    # 記録の形は js/domain/kindle-fetch-status.js に合わせる
    if [ "${1:-}" = "fetch" ]; then
        printf '{"attemptedAt":"%s","succeeded":false,"bookCount":null,"errorMessage":"%s"}' \
            "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" "$MESSAGE" > "$STATUS_FILE"
    fi
    exit 1
fi

exec "$NODE_BIN" scripts/kindle-fetch/main.mjs "$@" \
    --profile-dir "$PROFILE_DIR" \
    --books-file "$BOOKS_FILE" \
    --status-file "$STATUS_FILE"
