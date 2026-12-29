"""要求の Host の確かめと、断るときに見せる文のテスト。"""

import pytest

from server.web.host_check import (
    HostCheck,
    check_host,
    forbidden_host_api_message,
    forbidden_host_log_text,
    forbidden_host_page,
)

ALLOWED_HOST_NAMES = frozenset({"127.0.0.1", "localhost", "::1"})
SERVER_PORT = 8000
OTHER_PORT = 9000
ALLOWED_HOSTS_SETTING_NAME = "BOOK_LOG_ALLOWED_HOSTS"
"""開くときに使ってよい名前を足す設定の名前。断ったときのページで、利用者に知らせる。"""
ESCAPE_CHARACTER = "\x1b"
"""端末の表示を変える指示の始まりに使われる制御文字。"""


def _check(received: str | None) -> HostCheck:
    return check_host(received, ALLOWED_HOST_NAMES, SERVER_PORT)


class TestCheckHost:
    """Host を、開くときの名前とポートに照らすこと。"""

    @pytest.mark.parametrize(
        "received",
        ["127.0.0.1:8000", "localhost:8000", "[::1]:8000", "LOCALHOST:8000"],
        ids=["ipv4_address", "name", "ipv6_address", "upper_case_name"],
    )
    def test_allowed_name_and_expected_port_is_allowed(self, received: str) -> None:
        """許した名前と、待ち受けているポートなら、受け付ける。"""
        assert _check(received).is_allowed

    def test_other_name_is_not_allowed_and_keeps_name(self) -> None:
        """許していない名前は受け付けず、足せばよい名前が分かるように、読んだ名前を持つ。"""
        check = _check("MyShelf.localhost:8000")

        assert not check.is_allowed
        assert not check.is_name_allowed
        assert check.is_port_expected
        assert check.name == "myshelf.localhost"

    def test_other_port_is_not_allowed_and_keeps_port(self) -> None:
        """名前が合っていてもポートが違えば受け付けず、開かれたポートを持つ。"""
        check = _check(f"localhost:{OTHER_PORT}")

        assert not check.is_allowed
        assert check.is_name_allowed
        assert not check.is_port_expected
        assert check.port == OTHER_PORT

    def test_host_without_port_is_read_as_default_port(self) -> None:
        """ポートのない Host は、ブラウザが使う 80 番として読むので、受け付けない。"""
        check = _check("localhost")

        assert not check.is_allowed
        assert check.port == 80

    @pytest.mark.parametrize(
        "received",
        [None, "", "127.0.0.1:abc", "[::1:8000"],
        ids=["missing", "empty", "broken_port", "broken_ipv6_address"],
    )
    def test_unreadable_host_is_not_allowed(self, received: str | None) -> None:
        """Host がないとき、名前とポートとして読めないときは、受け付けない。"""
        check = _check(received)

        assert not check.is_allowed
        assert check.name is None
        assert check.port is None


class TestForbiddenHostLogText:
    """断った Host を、記録に残せる文字列にすること。"""

    def test_ordinary_host_is_kept_as_is(self) -> None:
        """名前とポートだけの Host は、そのまま読める。"""
        assert forbidden_host_log_text(_check("myshelf.localhost:8000")) == "myshelf.localhost:8000"

    def test_ipv6_host_is_kept_as_is(self) -> None:
        """IPv6 のアドレスの Host は、角かっこごと、そのまま読める。"""
        assert forbidden_host_log_text(_check("[::1]:9000")) == "[::1]:9000"

    @pytest.mark.parametrize(
        "received",
        [
            "evil.example\r\n127.0.0.1 forged line",
            "evil.example\nforged",
            f"evil.example{ESCAPE_CHARACTER}[2J",
            "evil.example\x00",
            "evil.example\x7f",
            "evil.example\x85forged",
            "evil.example\u2028forged",
        ],
        ids=[
            "carriage_return_and_line_feed",
            "line_feed",
            "terminal_escape",
            "null",
            "delete",
            "next_line",
            "line_separator",
        ],
    )
    def test_control_characters_do_not_remain(self, received: str) -> None:
        """改行や端末への指示が入った Host は、1 行の、印字できる ASCII の文字だけになる。"""
        text = forbidden_host_log_text(_check(received))

        assert text.isascii()
        assert text.isprintable()
        assert text.startswith("evil.example%")

    def test_escaped_text_is_distinguished_from_literal_percent(self) -> None:
        """もとから % の入った Host は、直した結果の %XX と取り違えない形になる。"""
        assert forbidden_host_log_text(_check("evil.example%0A")) == "evil.example%250A"

    def test_missing_host_is_described(self) -> None:
        """Host ヘッダーがなければ、そのことが分かる文になる。"""
        assert "なし" in forbidden_host_log_text(_check(None))


class TestForbiddenHostPage:
    """Host を断ったときに見せるページ。"""

    def test_other_name_page_tells_name_and_how_to_allow_it(self) -> None:
        """許していない名前のページは、開こうとした名前とポート、足す名前、設定の名前を含む。"""
        page = forbidden_host_page(_check("myshelf.localhost:8000"))

        assert "<code>myshelf.localhost:8000</code>" in page
        assert "<code>myshelf.localhost</code>" in page
        assert ALLOWED_HOSTS_SETTING_NAME in page
        assert "起動し直して" in page

    def test_other_name_page_warns_not_to_allow_unfamiliar_name(self) -> None:
        """許していない名前のページは、見覚えのない名前なら足さないように伝える。"""
        page = forbidden_host_page(_check("evil.example:8000"))

        assert "見覚えのない名前なら、足さないでください" in page

    def test_name_with_unusable_characters_is_not_suggested_for_setting(self) -> None:
        """名前に使えない文字の入った名前は、%XX の形で見せるだけで、設定に足すようには言わない。"""
        page = forbidden_host_page(_check("evil!example:8000"))

        assert "<code>evil%21example</code>" in page
        assert "名前にできません" in page
        assert ALLOWED_HOSTS_SETTING_NAME not in page

    def test_ipv6_address_is_suggested_without_brackets(self) -> None:
        """許していない IPv6 のアドレスは、設定に書く形（角かっこなし）で、足す名前として見せる。"""
        page = forbidden_host_page(_check("[fe80::1]:8000"))

        assert "<code>fe80::1</code> を足して" in page

    def test_other_name_page_does_not_mention_port_when_port_is_expected(self) -> None:
        """名前だけが違うページは、ポートが違うとは言わない。"""
        page = forbidden_host_page(_check("myshelf.localhost:8000"))

        assert "ポートが違います" not in page

    def test_other_port_page_tells_both_ports_and_not_the_setting(self) -> None:
        """名前が合っていてポートが違うページは、両方のポートを伝え、名前を足すようには言わない。"""
        page = forbidden_host_page(_check(f"localhost:{OTHER_PORT}"))

        assert "名前は合っていますが、ポートが違います" in page
        assert f"ポート {SERVER_PORT} で待ち受けて" in page
        assert f"ポート {OTHER_PORT} で開かれました" in page
        assert ALLOWED_HOSTS_SETTING_NAME not in page

    def test_other_name_and_port_page_tells_both(self) -> None:
        """名前もポートも違うページは、名前の直し方と、ポートが違うことの両方を伝える。"""
        page = forbidden_host_page(_check(f"myshelf.localhost:{OTHER_PORT}"))

        assert ALLOWED_HOSTS_SETTING_NAME in page
        assert "ポートが違います" in page

    def test_html_in_host_is_not_interpreted(self) -> None:
        """Host に入った HTML は、タグや文字の参照としてではなく、%XX の形の文字として出る。"""
        page = forbidden_host_page(_check('<script>alert("x")</script>&amp;:8000'))

        assert "<script>" not in page
        assert "&amp;" not in page
        assert "<code>%3Cscript%3Ealert%28%22x%22%29%3C%2Fscript%3E%26amp%3B:8000</code>" in page

    def test_control_characters_in_host_do_not_remain_in_page(self) -> None:
        """Host に入った制御文字は、ページには %XX の形で出て、そのままは残らない。"""
        page = forbidden_host_page(_check(f"evil.example{ESCAPE_CHARACTER}\x00:8000"))

        assert ESCAPE_CHARACTER not in page
        assert "\x00" not in page
        assert "<code>evil.example%1B%00:8000</code>" in page

    def test_unreadable_host_page_shows_received_value(self) -> None:
        """名前とポートとして読めない Host のページは、受け取った値を見せ、読めなかったと伝える。"""
        page = forbidden_host_page(_check("127.0.0.1:abc"))

        assert "<code>127.0.0.1:abc</code>" in page
        assert "読めなかった" in page

    def test_missing_host_page_tells_host_is_missing(self) -> None:
        """Host ヘッダーのない要求のページは、Host が付いていなかったと伝え、読めなかったとは言わない。"""
        page = forbidden_host_page(_check(None))

        assert "付いていませんでした" in page
        assert "読めなかった" not in page

    def test_page_declares_japanese_and_utf8(self) -> None:
        """ページは、日本語の文書で、文字コードが UTF-8 だと宣言する。"""
        page = forbidden_host_page(_check("myshelf.localhost:8000"))

        assert '<html lang="ja">' in page
        assert '<meta charset="utf-8">' in page


class TestForbiddenHostApiMessage:
    """API が Host を断るときの文。"""

    def test_other_name_message_tells_setting_and_warns_about_unfamiliar_name(self) -> None:
        """許していない名前のときの文は、設定の名前を伝え、見覚えのない名前は書かないように伝える。"""
        message = forbidden_host_api_message(_check("myshelf.localhost:8000"))

        assert ALLOWED_HOSTS_SETTING_NAME in message
        assert "見覚えのない名前は書かないでください" in message

    def test_other_port_message_tells_both_ports_and_not_the_setting(self) -> None:
        """名前が合っていてポートが違うときの文は、両方のポートを伝え、名前を書くようには言わない。"""
        message = forbidden_host_api_message(_check(f"localhost:{OTHER_PORT}"))

        assert str(SERVER_PORT) in message
        assert str(OTHER_PORT) in message
        assert ALLOWED_HOSTS_SETTING_NAME not in message

    def test_other_name_and_port_message_tells_both(self) -> None:
        """名前もポートも違うときの文は、設定の名前と、待ち受けているポートの両方を伝える。"""
        message = forbidden_host_api_message(_check(f"myshelf.localhost:{OTHER_PORT}"))

        assert ALLOWED_HOSTS_SETTING_NAME in message
        assert str(SERVER_PORT) in message

    @pytest.mark.parametrize("received", [None, "127.0.0.1:abc"], ids=["missing", "broken_port"])
    def test_unreadable_host_message_does_not_tell_to_change_setting(self, received: str | None) -> None:
        """Host がないときと読めないときの文は、読めないことを伝え、名前を書くようには言わない。"""
        message = forbidden_host_api_message(_check(received))

        assert "読めない" in message
        assert ALLOWED_HOSTS_SETTING_NAME not in message

    def test_message_does_not_contain_text_from_host(self) -> None:
        """文には、Host から来た文字列を入れない。"""
        message = forbidden_host_api_message(_check("<script>evil</script>.example:8000"))

        assert "script" not in message
