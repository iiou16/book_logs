"""JSON の文字列の読み取りのテスト。読んでも保存できない値を、読む時点で断ることを確かめる。"""

import json
from collections.abc import Callable

import pytest

from server.adapters.json_text import JsonTextError, parse_json_text, to_json_text

EMOJI = "\U0001f600"
DIGITS_PYTHON_REFUSES_TO_READ = 4301
"""Python が、文字列から整数に読むのを断る桁数（既定の上限の 4300 桁を 1 つ超える）。"""
DIGITS_PYTHON_READS = 4300
"""Python が、文字列から整数に読める、いちばん多い桁数（既定の上限）。"""


class TestReadableText:
    """読める JSON。"""

    def test_nested_value_is_read(self) -> None:
        """入れ子の値を、型とキーの並び順を変えずに読む。"""
        value = parse_json_text('{"b": [1, 1.5, null, true], "a": {"題名": "吾輩は猫である"}}')

        assert value == {"b": [1, 1.5, None, True], "a": {"題名": "吾輩は猫である"}}
        assert list(value) == ["b", "a"]

    @pytest.mark.parametrize(
        "text",
        ['"\\ud83d\\ude00"', f'"{EMOJI}"'],
        ids=["escaped_surrogate_pair", "literal_character"],
    )
    def test_emoji_is_read_as_one_character(self, text: str) -> None:
        """対になっているサロゲートで書いた絵文字も、そのままの文字で書いた絵文字も、1 つの文字として読む。"""
        assert parse_json_text(text) == EMOJI

    def test_read_emoji_can_be_written_back(self) -> None:
        """対になっているサロゲートで書いた絵文字は、読んだ後、UTF-8 にできる JSON に書き戻せる。"""
        value = parse_json_text('{"title": "\\ud83d\\ude00"}')

        assert to_json_text(value).encode("utf-8") == f'{{"title":"{EMOJI}"}}'.encode()

    def test_integer_with_most_digits_python_reads_is_read(self) -> None:
        """Python が読める上限の桁数の整数は、読める。"""
        digits = "1" * DIGITS_PYTHON_READS

        assert parse_json_text(digits) == int(digits)


class TestUnpairedSurrogate:
    """対になっていないサロゲートを含む文字列。JSON としては読めるが、UTF-8 にできず、データベースに書けない。"""

    @pytest.mark.parametrize(
        "text",
        [
            '"x\\ud83d"',
            '"\\ude00x"',
            '"\\ude00\\ud83d"',
            '["ok", "x\\ud83d"]',
            '{"title": "x\\ud83d"}',
            '{"x\\ud83d": 1}',
            '{"outer": [{"inner": {"deep": "x\\ud83d"}}]}',
        ],
        ids=[
            "high_surrogate_at_end",
            "low_surrogate_at_start",
            "pair_in_reverse_order",
            "array_element",
            "object_value",
            "object_key",
            "deeply_nested",
        ],
    )
    def test_is_rejected(self, text: str) -> None:
        """文字列のどこにあっても、値でもキーでも、読まずに断る。"""
        with pytest.raises(JsonTextError):
            parse_json_text(text)

    def test_error_is_caused_by_encoding_failure(self) -> None:
        """UTF-8 にできないことを、原因として持つ。"""
        with pytest.raises(JsonTextError) as error_info:
            parse_json_text('"x\\ud83d"')

        assert isinstance(error_info.value.__cause__, UnicodeEncodeError)


class TestUnreadableNumber:
    """JSON に書き戻せない数と、読めない数。"""

    @pytest.mark.parametrize(
        "text",
        ["NaN", "Infinity", "-Infinity", "1e999", "-1e999", '{"rating": NaN}', "[1e999]"],
        ids=[
            "nan",
            "infinity",
            "negative_infinity",
            "float_out_of_range",
            "negative_float_out_of_range",
            "nan_in_object",
            "float_out_of_range_in_array",
        ],
    )
    def test_non_finite_number_is_rejected(self, text: str) -> None:
        """NaN と Infinity と、読むと無限大になる数は、読まずに断る。"""
        with pytest.raises(JsonTextError):
            parse_json_text(text)

    @pytest.mark.parametrize(
        "make_text",
        [
            lambda digits: digits,
            lambda digits: f"-{digits}",
            lambda digits: f'{{"pages": {digits}}}',
            lambda digits: f"[1, {digits}]",
        ],
        ids=["top_level", "negative", "object_value", "array_element"],
    )
    def test_integer_with_too_many_digits_is_rejected(self, make_text: Callable[[str], str]) -> None:
        """Python が読むのを断る桁数の整数は、ValueError をそのまま外へ出さずに、読めない JSON として断る。"""
        text = make_text("1" * DIGITS_PYTHON_REFUSES_TO_READ)

        with pytest.raises(JsonTextError) as error_info:
            parse_json_text(text)

        assert isinstance(error_info.value.__cause__, ValueError)


class TestBrokenText:
    """JSON の形になっていない文字列。"""

    @pytest.mark.parametrize(
        "text",
        ["", "{", '{"a": 1,}', "[1 2]", "'single'", '{"a": 1} extra'],
        ids=["empty", "unclosed_object", "trailing_comma", "missing_comma", "single_quotes", "extra_text"],
    )
    def test_is_rejected_with_decode_error_as_cause(self, text: str) -> None:
        """JSON として読めない文字列は、json の例外を原因に持つ、読めない JSON として断る。"""
        with pytest.raises(JsonTextError) as error_info:
            parse_json_text(text)

        assert isinstance(error_info.value.__cause__, json.JSONDecodeError)
