#!/bin/bash
# Kindle の購入済みの本の一覧を Amazon から取得し、kindle.json として保存する。
# アプリは起動時に data/kindle.json を読み、新しい本を蔵書に足す。
# 画面の「Kindle を今すぐ取得」のボタンが押されたときは、ローカルサーバーが fetch --sign-in-if-needed で呼ぶ。
#
# 使い方:
#   scripts/fetch-kindle-library.sh login            # 初回と、サインインの期限が切れたとき。ブラウザが開くのでサインインする
#   scripts/fetch-kindle-library.sh fetch            # 一覧を取得する。
#                                                    # 前に取得した kindle.json があれば、そこにない本だけを問い合わせる
#   scripts/fetch-kindle-library.sh fetch --headed   # ブラウザの画面を出して取得する（うまく取得できないときの確認用）
#   scripts/fetch-kindle-library.sh fetch --sign-in-if-needed
#                                                    # サインインが要るときは、ブラウザの画面を出してサインインを待ち、取得を続ける。
#                                                    # 画面の前に人がいるとき用。ローカルサーバーは、これで呼ぶ
#
# fetch は、全体（ブラウザの起動から終了まで。サインインを待つ時間も含む）が KINDLE_FETCH_TIME_LIMIT_SECONDS 秒のうちに
# 終わらなければ、失敗を記録し、起動したブラウザを止めて、終了コード 1 で終わる。login には、この制限時間はかからない
# （値が正しいかは、設定の誤りに早く気づけるように、login でも確かめる）。
# 取得のプロセスそのものが固まって、自分では終われないとき（同期フォルダの読み書きが返らない、など）は、
# 制限時間の少し後に、このスクリプトが外から止めて、失敗を記録する
#
# 保存するもの:
#   kindle.json                     本の一覧。BOOKSHELF_DATA_DIR があればその中、なければ data/ に書く
#   data/kindle-fetch-status.json   取得の結果（成功か失敗か、失敗の理由）。アプリが読んで、失敗を画面に出す
#
# .env の項目（環境変数で指定すれば .env より優先される）:
#   BOOKSHELF_DATA_DIR   個人データの保存先
#   KINDLE_PROFILE_DIR   サインインの情報を持つ、ブラウザのプロファイルのフォルダ（既定 ~/.local/share/book_logs/kindle-profile）。
#                        同期フォルダやリポジトリの中には置かない
#   KINDLE_NODE_BIN      node の場所（既定 node）。ローカルサーバーを systemd のサービスとして動かしているときなど、
#                        node に PATH が通っていないときに、絶対パスで書く
#   KINDLE_FETCH_TIME_LIMIT_SECONDS
#                        fetch の全体にかけてよい秒数（既定 600）。1 以上 2147483 以下の整数

set -euo pipefail

cd "$(dirname "$0")/.."
source scripts/_env.sh
load_env .env

PROFILE_DIR="${KINDLE_PROFILE_DIR:-$HOME/.local/share/book_logs/kindle-profile}"
BOOKS_FILE="${BOOKSHELF_DATA_DIR:-data}/kindle.json"
STATUS_FILE="data/kindle-fetch-status.json"
NODE_BIN="${KINDLE_NODE_BIN:-node}"
# サインインを待つ時間（最大 4 分）と、本が多いときの初回の取得を合わせても、ふつうは届かない長さにする
TIME_LIMIT_SECONDS="${KINDLE_FETCH_TIME_LIMIT_SECONDS:-600}"
# scripts/kindle-fetch/options.mjs が受け付ける、制限時間の上限（秒）
MAX_TIME_LIMIT_SECONDS=2147483
# 取得のプロセスを外から止めるまでに、制限時間に足す秒数。
# プロセスが自分で時間切れを記録し、起動したブラウザを止めて終わるほうを、先にさせるためである
KILL_MARGIN_SECONDS=5
# timeout が、プロセスを止めたときに返す終了コード。timeout の版によって、時間切れを表す 124 を返すものと、
# 止めるのに使った合図を表す 137（128 + SIGKILL の番号）を返すものがある
EXIT_CODE_TIMED_OUT=124
EXIT_CODE_KILLED=137
REQUIRED_NODE_MAJOR=22
# scripts/kindle-fetch/main.mjs が、引数の誤りのときに返す終了コード
EXIT_CODE_INVALID_ARGUMENTS=2

# login のほかは、失敗を記録する対象にする。引数を書き間違えた呼び出しも、取得のつもりかもしれないので、対象に入る
IS_LOGIN=false
for ARGUMENT in "$@"; do
    if [ "$ARGUMENT" = "login" ]; then
        IS_LOGIN=true
    fi
done

# ローカルサーバーから呼ばれたときは、ここの表示を利用者が見ていないので、node に任せられない失敗も、アプリの画面で気づけるように記録する。
# 記録の形は js/domain/kindle-fetch-status.js に合わせる。
# 理由の文には、引用符や環境ごとの値を入れない。記録が JSON として読めなくなるためである
record_failure() {
    if [ "$IS_LOGIN" = false ]; then
        printf '{"attemptedAt":"%s","succeeded":false,"bookCount":null,"errorMessage":"%s"}' \
            "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" "$1" > "$STATUS_FILE"
    fi
}

# 桁の多い値は、数として比べるとあふれるので、先に桁数を絞る
if ! [[ "$TIME_LIMIT_SECONDS" =~ ^[1-9][0-9]{0,6}$ ]] || [ "$TIME_LIMIT_SECONDS" -gt "$MAX_TIME_LIMIT_SECONDS" ]; then
    MESSAGE="取得の制限時間が正しくありません。.env の KINDLE_FETCH_TIME_LIMIT_SECONDS を、1 以上 $MAX_TIME_LIMIT_SECONDS 以下の整数にしてください"
    echo "❌ $MESSAGE（書かれていた値: $TIME_LIMIT_SECONDS）" >&2
    record_failure "$MESSAGE"
    exit 1
fi

if ! command -v timeout >/dev/null 2>&1; then
    MESSAGE="timeout コマンドが見つかりません。GNU coreutils を入れてください"
    echo "❌ $MESSAGE" >&2
    record_failure "$MESSAGE"
    exit 1
fi

if ! command -v "$NODE_BIN" >/dev/null 2>&1; then
    MESSAGE="node が見つかりません。.env の KINDLE_NODE_BIN に node の場所を書いてください"
    echo "❌ $MESSAGE（探した場所: $NODE_BIN）" >&2
    record_failure "$MESSAGE"
    exit 1
fi

# 古い node は、スクリプトを読み込む途中で止まり、失敗を記録できないので、呼ぶ前に確かめる
if ! "$NODE_BIN" -e "process.exit(Number(process.versions.node.split('.')[0]) >= $REQUIRED_NODE_MAJOR ? 0 : 1)"; then
    MESSAGE="node が古すぎます。Node.js $REQUIRED_NODE_MAJOR 以上が要ります。.env の KINDLE_NODE_BIN に、新しい node の場所を書いてください"
    echo "❌ $MESSAGE（使った node: $NODE_BIN）" >&2
    record_failure "$MESSAGE"
    exit 1
fi

NODE_ARGUMENTS=(scripts/kindle-fetch/main.mjs "$@"
    --profile-dir "$PROFILE_DIR"
    --books-file "$BOOKS_FILE"
    --status-file "$STATUS_FILE"
    --time-limit-seconds "$TIME_LIMIT_SECONDS")

EXIT_CODE=0
if [ "$IS_LOGIN" = true ]; then
    "$NODE_BIN" "${NODE_ARGUMENTS[@]}" || EXIT_CODE=$?
else
    # node の中の制限時間は、プロセスそのものが固まると（同期フォルダの読み書きが返らない、など）働かないので、外からも止める。
    # --foreground は、ターミナルで Ctrl+C を押したときに、取得のプロセスにも合図が届くようにするためである
    KILL_AFTER_SECONDS=$((TIME_LIMIT_SECONDS + KILL_MARGIN_SECONDS))
    STARTED_AT_SECONDS=$SECONDS
    timeout --foreground --signal=KILL "$KILL_AFTER_SECONDS" "$NODE_BIN" "${NODE_ARGUMENTS[@]}" || EXIT_CODE=$?
    # 同じ終了コードは、ほかから止められたときにも返るので、かかった時間で、ここから止めたことを見分ける
    if { [ "$EXIT_CODE" -eq "$EXIT_CODE_TIMED_OUT" ] || [ "$EXIT_CODE" -eq "$EXIT_CODE_KILLED" ]; } \
        && [ $((SECONDS - STARTED_AT_SECONDS)) -ge "$KILL_AFTER_SECONDS" ]; then
        MESSAGE="一覧の取得が、制限時間を過ぎても終わらず、自分でも終われなかったので、外から止めました。個人データの保存先（同期フォルダなど）を読み書きできるかを確かめてください。取得のブラウザが残っていると、次の取得がブラウザを起動できないので、そのときは残ったブラウザを止めてください"
        echo "❌ $MESSAGE（制限時間: $TIME_LIMIT_SECONDS 秒）" >&2
        record_failure "$MESSAGE"
        exit 1
    fi
fi

# 引数の誤りは、node の側では記録の場所が分からないことがあるので、ここで記録する
if [ "$EXIT_CODE" -eq "$EXIT_CODE_INVALID_ARGUMENTS" ]; then
    record_failure "スクリプトの引数が正しくありません。login か fetch を指定しているかを確かめてください"
fi
exit "$EXIT_CODE"
