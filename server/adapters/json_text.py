"""JSON の値と文字列の相互変換。要求の本文と、データベースの列の両方で、同じ決まりを使う。"""

import json
import math
from typing import Any


class JsonTextError(ValueError):
    """文字列を JSON として読めないことを表す。"""


def _reject_constant(name: str) -> None:
    raise JsonTextError(f"JSON にない値です: {name}")


def _parse_finite_float(text: str) -> float:
    # 大きすぎる数（1e999 など）は、読むと無限大になる。JSON に書き戻せない値なので、読む時点で断る
    value = float(text)
    if not math.isfinite(value):
        raise JsonTextError(f"扱える範囲を超える数です: {text}")
    return value


def parse_json_text(text: str) -> Any:
    """文字列を JSON として読む。

    Args:
        text: JSON の文字列。

    Returns:
        JSON の値。

    Raises:
        JsonTextError: JSON として読めないとき。NaN と Infinity と、扱える範囲を超える数は、JSON に書き戻せないので読まない。
    """
    try:
        return json.loads(text, parse_constant=_reject_constant, parse_float=_parse_finite_float)
    except json.JSONDecodeError as error:
        raise JsonTextError(str(error)) from error


def to_json_text(value: Any) -> str:
    """JSON の値を、余白のない文字列にする。オブジェクトのキーの順は、そのまま保つ。

    Args:
        value: JSON の値。

    Returns:
        JSON の文字列。ASCII でない文字は、そのまま書く。

    Raises:
        ValueError: NaN か Infinity を含むとき。
    """
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
