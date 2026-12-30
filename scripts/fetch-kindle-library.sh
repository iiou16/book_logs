#!/bin/bash
# Kindle の購入済みの本の一覧を Amazon から取得し、kindle.json として保存する。
# アプリは起動時に data/kindle.json を読み、新しい本を蔵書に足す。
# fetch-reading は、Kindle の読んだ位置を取得し、控えを data/reading-log/ に足す。毎日 1 回動かすことを想定していて、控えが、読書の履歴の元になる。
# 画面の「Kindle を今すぐ取得」「読書の記録を今すぐ取得」のボタンが押されたときは、ローカルサーバーが fetch か fetch-reading を、--sign-in-if-needed を付けて呼ぶ。
#
# 使い方:
#   scripts/fetch-kindle-library.sh login            # 初回と、サインインの期限が切れたとき。ブラウザが開くのでサインインする
#   scripts/fetch-kindle-library.sh fetch            # 一覧を取得する。
#                                                    # 前に取得した kindle.json があれば、そこにない本だけを問い合わせる。
#                                                    # Amazon が漫画としているかの値のない本があれば、Kindle for Web の本の一覧にも問い合わせる
#   scripts/fetch-kindle-library.sh fetch --headed   # ブラウザの画面を出して取得する（うまく取得できないときの確認用）
#   scripts/fetch-kindle-library.sh fetch --sign-in-if-needed
#                                                    # サインインが要るときは、ブラウザの画面を出してサインインを待ち、取得を続ける。
#                                                    # 画面の前に人がいるとき用。ローカルサーバーは、これで呼ぶ
#   scripts/fetch-kindle-library.sh fetch-reading    # 読んだ位置を取得して、控えを足す。ブラウザのウィンドウが、取得が終わるまで出る
#   scripts/fetch-kindle-library.sh fetch-reading --sign-in-if-needed
#                                                    # サインインが要るときは、サインインを待ってから、取得を続ける
#
# login・fetch・fetch-reading は、同時に 1 つだけ動く（同じプロファイルを、2 つのブラウザで同時には使えない）。
# ほかが動いている間に始めると、何も記録せずに、終了コード 75 で終わる。flock コマンドがないか、ロックを使えなければ、終了コード 69 で終わる
#
# fetch は、全体（ブラウザの起動から終了まで。サインインを待つ時間も含む）が KINDLE_FETCH_TIME_LIMIT_SECONDS 秒のうちに
# 終わらなければ、失敗を記録し、起動したブラウザを止めて、終了コード 1 で終わる。fetch-reading にも、同じ制限時間がかかる
# （位置の控えを書いた後に時間が足りなくなったときは、失敗にしない。ただし、下の、外から止めたときは、控えを保存できていても、失敗を記録する）。
# fetch-reading は、70 秒より短いと、1 冊も問い合わせずに時間切れになる。login には、この制限時間はかからない
# （値が正しいかは、設定の誤りに早く気づけるように、login でも確かめる）。
# 取得のプロセスそのものが固まって、自分では終われないとき（同期フォルダの読み書きが返らない、など）は、
# 制限時間の少し後に、このスクリプトが外から止めて、失敗を記録する。
# 取得のプロセスが、結果を記録せずに失敗で終わったとき（途中で落ちた、など）も、このスクリプトが失敗を記録する
#
# 保存するもの:
#   kindle.json                     本の一覧。BOOKSHELF_DATA_DIR があればその中、なければ data/ に書く
#   data/kindle-fetch-status.json   取得の結果（成功か失敗か、失敗の理由、成功した取得の中でできなかったことの知らせ）。
#                                   アプリが読んで、失敗と知らせを画面に出す
#   data/reading-log/               読んだ位置の控え。取得 1 回につき、ファイルを 2 つ足す。書いたファイルは、書き換えない。
#                                   BOOKSHELF_DATA_DIR があれば、その中の reading-log/ にも、同じファイルを写す
#   data/reading-fetch-status.json  読んだ位置の取得の結果
#   data/reading-fetch-notify-state.json
#                                   失敗と、直ったことを、Slack へ知らせるための控え。まだ送れていない知らせも持つ（KINDLE_READING_SLACK_WEBHOOK_URL が正しいときだけ）
#
# .env の項目（環境変数で指定すれば .env より優先される）:
#   BOOKSHELF_DATA_DIR   個人データの保存先
#   KINDLE_PROFILE_DIR   サインインの情報を持つ、ブラウザのプロファイルのフォルダ（既定 ~/.local/share/book_logs/kindle-profile）。
#                        同期フォルダやリポジトリの中には置かない
#   KINDLE_NODE_BIN      node の場所（既定 node）。ローカルサーバーを systemd のサービスとして動かしているときなど、
#                        node に PATH が通っていないときに、絶対パスで書く
#   KINDLE_FETCH_TIME_LIMIT_SECONDS
#                        fetch と fetch-reading の全体にかけてよい秒数（既定 600）。1 以上 2147483 以下の整数
#   KINDLE_READING_BOOK_COUNT
#                        fetch-reading で、位置を取得する冊数の上限（既定 50）。1 以上 50 以下の整数。
#                        ふだんは、位置が変わっていない本が続いたところでやめるので、上限までは取得しない
#   KINDLE_READING_SLACK_WEBHOOK_URL
#                        fetch-reading の失敗を知らせる、Slack の Incoming Webhook の URL。空なら、送らない。
#                        失敗が始まったとき、続いている間（23 時間に 1 回まで）、直ったときに送る

set -euo pipefail

cd "$(dirname "$0")/.."
source scripts/_env.sh
load_env .env

PROFILE_DIR="${KINDLE_PROFILE_DIR:-$HOME/.local/share/book_logs/kindle-profile}"
BOOKS_FILE="${BOOKSHELF_DATA_DIR:-data}/kindle.json"
LOCK_FILE="data/kindle-fetch.lock"
READING_LOG_DIR="data/reading-log"
NOTIFY_STATE_FILE="data/reading-fetch-notify-state.json"
READING_BOOK_COUNT="${KINDLE_READING_BOOK_COUNT:-50}"
MAX_READING_BOOK_COUNT=50
SLACK_WEBHOOK_URL="${KINDLE_READING_SLACK_WEBHOOK_URL:-}"
SLACK_WEBHOOK_URL_PATTERN='^https://hooks\.slack\.com/services/[A-Za-z0-9]+/[A-Za-z0-9]+/[A-Za-z0-9]+$'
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
# ほかの取得かサインインの途中で、断られたときの終了コード（sysexits.h の EX_TEMPFAIL）。間をあければ、やり直せる
EXIT_CODE_BUSY=75
# ロックを取る仕組み（flock コマンド）がないか、使えないときの終了コード（sysexits.h の EX_UNAVAILABLE）
EXIT_CODE_LOCK_UNAVAILABLE=69

# login のほかは、失敗を記録する対象にする。引数を書き間違えた呼び出しも、取得のつもりかもしれないので、対象に入る
IS_LOGIN=false
IS_READING=false
for ARGUMENT in "$@"; do
    if [ "$ARGUMENT" = "login" ]; then
        IS_LOGIN=true
    fi
    if [ "$ARGUMENT" = "fetch-reading" ]; then
        IS_READING=true
    fi
done
if [ "$IS_READING" = true ]; then
    STATUS_FILE="data/reading-fetch-status.json"
    FETCH_LABEL="読んだ位置の取得"
else
    STATUS_FILE="data/kindle-fetch-status.json"
    FETCH_LABEL="一覧の取得"
fi

# ロックを持たずに記録を書くと、動いているほうの取得の記録や、まだ知らせに回していない結果を消すことがあるので、
# ロックを取れないときは、何も記録せずに終わる
if ! command -v flock >/dev/null 2>&1; then
    echo "❌ flock コマンドが見つかりません。util-linux を入れてください" >&2
    exit "$EXIT_CODE_LOCK_UNAVAILABLE"
fi
# ロックのファイルは、開いたまま、この後に起動する node に引き継ぐ。このシェルだけが止められて、node が残ったときに、
# 次の取得が始まって、残ったほうと記録を書き合わないようにするためである。node が起動するブラウザには、引き継がれない。
# 開けないときも、ロックを持たないので、何も記録せずに終わる
if ! mkdir -p data || ! { exec 9>"$LOCK_FILE"; } 2>/dev/null; then
    echo "❌ $LOCK_FILE を開けません。data フォルダに書き込めるかと、同じ名前のフォルダがないかを確かめてください" >&2
    exit "$EXIT_CODE_LOCK_UNAVAILABLE"
fi
LOCK_STATUS=0
flock --nonblock --conflict-exit-code "$EXIT_CODE_BUSY" 9 || LOCK_STATUS=$?
if [ "$LOCK_STATUS" -eq "$EXIT_CODE_BUSY" ]; then
    echo "❌ ほかの取得かサインインの途中です。終わってから、もう一度実行してください" >&2
    exit "$EXIT_CODE_BUSY"
elif [ "$LOCK_STATUS" -ne 0 ]; then
    # ほかの取得の途中ではないのに「途中」と答えると、いつまでも取得できない理由が分からなくなるので、分けて知らせる
    echo "❌ $LOCK_FILE をロックできません（flock の終了コード $LOCK_STATUS）。data フォルダが、ロックを使えない場所にないかを確かめてください" >&2
    exit "$EXIT_CODE_LOCK_UNAVAILABLE"
fi

# 読んだ位置の取得の結果を、知らせの控えに足す。--deliver を付けると、Slack へ送る。
# 送り先の URL は、引数ではなく、環境変数で渡す（引数は、ほかの利用者にも見える）。
# 知らせの失敗は、表示だけにして、取得の終了コードを変えない。位置は、その日にしか取れないので、知らせのために取得を止めない
NOTIFY_ENABLED=false
notify_reading_fetch() {
    if [ "$NOTIFY_ENABLED" = true ] && command -v "$NODE_BIN" >/dev/null 2>&1; then
        KINDLE_READING_SLACK_WEBHOOK_URL="$SLACK_WEBHOOK_URL" "$NODE_BIN" scripts/kindle-fetch/notify-reading-fetch.mjs \
            --status-file "$STATUS_FILE" --state-file "$NOTIFY_STATE_FILE" "$@" || true
    else
        echo "⚠️ node が見つからないので、Slack へ知らせられません" >&2
    fi
}
if [ "$IS_READING" = true ] && [[ "$SLACK_WEBHOOK_URL" =~ $SLACK_WEBHOOK_URL_PATTERN ]]; then
    NOTIFY_ENABLED=true
    # 前の取得が、結果を記録した後、知らせの控えに足す前に止まっていたら、今回の取得が記録を書き換える前に、ここで足す。
    # ここでは送らない。今回の結果が出る前に送ると、今回で直っているかもしれない、前の失敗を知らせることになる
    notify_reading_fetch
    trap 'EXIT_STATUS=$?; notify_reading_fetch --deliver; exit "$EXIT_STATUS"' EXIT
fi

# ローカルサーバーから呼ばれたときは、ここの表示を利用者が見ていないので、node に任せられない失敗も、アプリの画面で気づけるように記録する。
# 記録の形は、一覧の取得は js/domain/kindle-fetch-status.js に、読んだ位置の取得は js/domain/reading-fetch-status.js に合わせる。
# 理由の文には、引用符や環境ごとの値を入れない。記録が JSON として読めなくなるためである
record_failure() {
    if [ "$IS_READING" = true ]; then
        printf '{"attemptedAt":"%s","captureId":null,"succeeded":false,"bookCount":null,"errorMessage":"%s","notices":[]}' \
            "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" "$1" > "$STATUS_FILE"
    elif [ "$IS_LOGIN" = false ]; then
        printf '{"attemptedAt":"%s","succeeded":false,"bookCount":null,"errorMessage":"%s","notices":[]}' \
            "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" "$1" > "$STATUS_FILE"
    fi
}

if [ "$IS_READING" = true ] && [ -n "$SLACK_WEBHOOK_URL" ] && [ "$NOTIFY_ENABLED" = false ]; then
    # 書かれていた値は、送り先の秘密かもしれないので、表示にも記録にも出さない
    MESSAGE="Slack の送り先が正しくありません。.env の KINDLE_READING_SLACK_WEBHOOK_URL を、https://hooks.slack.com/services/ で始まる Incoming Webhook の URL にしてください"
    echo "❌ $MESSAGE" >&2
    record_failure "$MESSAGE"
    exit 1
fi

if [ "$IS_READING" = true ] && { ! [[ "$READING_BOOK_COUNT" =~ ^[1-9][0-9]?$ ]] || [ "$READING_BOOK_COUNT" -gt "$MAX_READING_BOOK_COUNT" ]; }; then
    MESSAGE="位置を取得する冊数の上限が正しくありません。.env の KINDLE_READING_BOOK_COUNT を、1 以上 $MAX_READING_BOOK_COUNT 以下の整数にしてください"
    echo "❌ $MESSAGE（書かれていた値: $READING_BOOK_COUNT）" >&2
    record_failure "$MESSAGE"
    exit 1
fi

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
if [ "$IS_READING" = true ]; then
    NODE_ARGUMENTS+=(--reading-log-dir "$READING_LOG_DIR" --reading-book-count "$READING_BOOK_COUNT")
    # 控えは、ほかの個人データと違って、保存先へのリンクにしない。保存先は見えないことがあるので、いつも書ける場所に先に書き、後から写す
    if [ -n "${BOOKSHELF_DATA_DIR:-}" ]; then
        NODE_ARGUMENTS+=(--reading-log-mirror-dir "$BOOKSHELF_DATA_DIR/reading-log")
    fi
fi

# 結果の記録の中身の目印。node が記録を書いたかを、起動の前後で比べるのに使う（記録は、取得を始めた日時を持つので、書けば変わる）
status_fingerprint() {
    if [ -f "$STATUS_FILE" ]; then
        cksum < "$STATUS_FILE"
    fi
}
STATUS_FINGERPRINT_BEFORE="$(status_fingerprint)"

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
        MESSAGE="${FETCH_LABEL}が、制限時間を過ぎても終わらず、自分でも終われなかったので、外から止めました。個人データの保存先（同期フォルダなど）を読み書きできるかを確かめてください。取得のブラウザが残っていると、次の取得がブラウザを起動できないので、そのときは残ったブラウザを止めてください"
        if [ "$IS_READING" = true ]; then
            MESSAGE="$MESSAGE。位置の控えは、止める前に保存できていることがあります"
        fi
        echo "❌ $MESSAGE（制限時間: $TIME_LIMIT_SECONDS 秒）" >&2
        record_failure "$MESSAGE"
        exit 1
    fi
fi

# 引数の誤りは、node の側では記録の場所が分からないことがあるので、ここで記録する
if [ "$EXIT_CODE" -eq "$EXIT_CODE_INVALID_ARGUMENTS" ]; then
    record_failure "スクリプトの引数が正しくありません。login・fetch・fetch-reading のどれかを指定しているかを確かめてください"
elif [ "$EXIT_CODE" -ne 0 ] && [ "$(status_fingerprint)" = "$STATUS_FINGERPRINT_BEFORE" ]; then
    # node が、結果を記録せずに終わった（途中で落ちた、モジュールを読み込めない、記録を書けない、など）。
    # 前の取得の成功の記録が残ったままだと、失敗に気づけず、知らせも送られないので、ここで記録する
    record_failure "${FETCH_LABEL}のスクリプトが、結果を記録せずに、失敗で終わりました。サーバーかタイマーの表示（journalctl など）で、理由を確かめてください"
fi
exit "$EXIT_CODE"
