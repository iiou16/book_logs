"""画面からの求めで、Amazon から取得するものの種類。"""

from enum import Enum


class KindleFetchKind(Enum):
    """取得の種類。値は、利用者に見せる文の中での呼び名。"""

    LIBRARY = "Kindle の本の一覧"
    READING = "読書の記録"

    @property
    def label(self) -> str:
        """利用者に見せる文の中での呼び名（「Kindle の本の一覧」「読書の記録」）。"""
        return self.value
