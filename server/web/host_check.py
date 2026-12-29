"""要求の Host が、このサーバーを開くときの名前とポートかを確かめる。断るときに見せる文も作る。"""

from collections.abc import Set
from dataclasses import dataclass
from html import escape
from urllib.parse import quote, urlsplit

HTTP_DEFAULT_PORT = 80
"""Host にポートが書かれていないときに、ブラウザが使っているポート。"""

ALLOWED_HOSTS_SETTING_NAME = "BOOK_LOG_ALLOWED_HOSTS"
"""開くときに使ってよい名前を足す、.env の設定の名前。"""

HOST_CHARACTERS_SHOWN_AS_IS = ":[]"
"""Host から来た値を見せるときに、そのまま書く記号。「名前:ポート」と、IPv6 のアドレスの角かっこに使われる。"""


@dataclass(frozen=True)
class HostCheck:
    """要求の Host を、このサーバーを開くときの名前とポートに照らした結果。

    Attributes:
        received: 要求の Host ヘッダーの値そのまま。ヘッダーがなければ None。外から送られた値なので、
            ページや記録に出すときは `forbidden_host_page` と `forbidden_host_log_text` を通す。
        name: Host から読んだ名前（小文字。IPv6 は角かっこなし）。「名前:ポート」として読めなければ None。
            これも外から送られた値なので、そのままページや記録に出さない。
        port: Host から読んだポート。書かれていなければ 80。「名前:ポート」として読めなければ None。
        is_name_allowed: 名前が、開くときに使ってよい名前に入っているか。
        expected_port: サーバーが待ち受けているポート。
    """

    received: str | None
    name: str | None
    port: int | None
    is_name_allowed: bool
    expected_port: int

    @property
    def is_port_expected(self) -> bool:
        """ポートが、サーバーが待ち受けているポートと同じか。"""
        return self.port == self.expected_port

    @property
    def is_allowed(self) -> bool:
        """この Host の要求を受け付けてよいか。"""
        return self.is_name_allowed and self.is_port_expected


def check_host(received: str | None, allowed_host_names: Set[str], expected_port: int) -> HostCheck:
    """要求の Host が、このサーバーを開くときの名前とポートかを確かめる。

    ほかのサイトが、自分の名前をこの PC のアドレスに向け直して、ブラウザにこのサーバーを呼ばせることがある。
    そのときブラウザは、そのサイトの名前を Host に入れて送るので、名前を確かめれば断れる。

    Args:
        received: 要求の Host ヘッダーの値。ヘッダーがなければ None。
        allowed_host_names: 開くときに使ってよい名前とアドレス（小文字。IPv6 は角かっこなし）。
        expected_port: サーバーが待ち受けているポート。

    Returns:
        確かめた結果。Host がないときと、「名前:ポート」として読めないときは、受け付けない結果になる。
    """
    unreadable = HostCheck(received, name=None, port=None, is_name_allowed=False, expected_port=expected_port)
    if received is None:
        return unreadable
    try:
        parsed = urlsplit(f"//{received}")
        port = parsed.port
    except ValueError:
        return unreadable
    if parsed.hostname is None:
        return unreadable
    return HostCheck(
        received,
        name=parsed.hostname,
        port=HTTP_DEFAULT_PORT if port is None else port,
        is_name_allowed=parsed.hostname in allowed_host_names,
        expected_port=expected_port,
    )


def forbidden_host_log_text(check: HostCheck) -> str:
    """断った Host を、サーバーの記録に 1 行で残せる文字列にする。

    Args:
        check: 断った Host を確かめた結果。

    Returns:
        英数字と、名前に使う記号のほかを %XX の形に直した Host。改行などの制御文字が残らないので、
        記録の行を偽れない。Host ヘッダーがなければ、そのことを表す文。
    """
    if check.received is None:
        return "（Host ヘッダーなし）"
    return _printable_ascii(check.received)


def forbidden_host_page(check: HostCheck) -> str:
    """Host を断ったときにブラウザに見せる、理由と直し方のページを作る。

    Args:
        check: 断った Host を確かめた結果。

    Returns:
        HTML の文書。Host から来た値は、英数字と、名前に使う記号のほかを %XX の形に直してあるので、
        HTML として解釈されず、制御文字も残らない。
    """
    return f"""<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<title>この名前とポートでは開けません</title>
</head>
<body>
<h1>この名前とポートでは開けません（403）</h1>
<p>このサーバーは、ほかのサイトから呼ばれるのを防ぐために、決まった名前とポートで開いた要求だけを受け付けます。</p>
<p>{_received_host_sentence(check)}</p>
{_reason_paragraphs(check)}
</body>
</html>
"""


def _printable_ascii(text_from_host: str) -> str:
    """Host から来た値を、英数字と、名前に使う記号のほかを %XX の形に直して、見せられる文字列にする。"""
    return quote(text_from_host, safe=HOST_CHARACTERS_SHOWN_AS_IS)


def _code(text: str) -> str:
    return f"<code>{escape(text)}</code>"


def _received_host_sentence(check: HostCheck) -> str:
    if check.received is None:
        return "要求に、開いた名前とポート（Host）が付いていませんでした。"
    return f"開こうとした名前とポート（Host）: {_code(_printable_ascii(check.received))}"


def _reason_paragraphs(check: HostCheck) -> str:
    if check.name is None:
        return "<p>名前とポートとして読めなかったので、断りました。</p>"
    paragraphs = []
    if not check.is_name_allowed:
        name = _code(_printable_ascii(check.name))
        paragraphs.append(
            f"<p>名前 {name} は、開くときに使ってよい名前に入っていません。"
            f"この名前で開くなら、{_code('.env')} の {_code(ALLOWED_HOSTS_SETTING_NAME)} に"
            f" {name} を足して（ほかの名前がすでに書いてあれば、空白で区切って足します）、"
            "サーバーを起動し直してください。</p>"
        )
    if not check.is_port_expected:
        paragraphs.append(
            f"<p>{'名前は合っていますが、' if check.is_name_allowed else 'また、'}ポートが違います。"
            f"サーバーはポート {check.expected_port} で待ち受けていますが、ポート {check.port} で開かれました。"
            "ポートの転送などを通して開くときは、ブラウザで開くポートを、サーバーが待ち受けているポートと"
            "同じにしてください。</p>"
        )
    return "\n".join(paragraphs)
