#!/bin/sh
# テストで、Kindle の本の一覧を取得するスクリプト（scripts/fetch-kindle-library.sh）の代わりに起動する。Amazon には問い合わせない。
# 環境変数 FAKE_KINDLE_FETCH_DIR のフォルダを使う:
#   calls       呼ばれるたびに、渡された引数を 1 行足す
#   exit-code   このファイルに書かれた終了コードで終わる

set -eu

echo "$*" >> "$FAKE_KINDLE_FETCH_DIR/calls"
exit "$(cat "$FAKE_KINDLE_FETCH_DIR/exit-code")"
