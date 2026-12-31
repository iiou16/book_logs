"""サーバーの失敗を表す例外。"""


class BookLogServerError(Exception):
    """このサーバーが投げる例外の親。メッセージに、何がなぜ失敗したかを含める。"""


class InvalidStoredDataError(BookLogServerError, ValueError):
    """保存しようとしたデータが、保存できる形でないことを表す。"""


class StoreNotInitializedError(BookLogServerError, RuntimeError):
    """まだ何も取り込んでいないデータベースに、変更を保存しようとしたことを表す。"""


class StoreAlreadyInitializedError(BookLogServerError, RuntimeError):
    """取り込み済みのデータベースに、置き換えを指定せずに取り込もうとしたことを表す。"""


class StoreConflictError(BookLogServerError, RuntimeError):
    """保存しようとした変更の元の内容が、保存先の今の内容と違う（読んだ後に、ほかから書き換えられた）ことを表す。"""


class DatabaseAccessError(BookLogServerError, RuntimeError):
    """データベースを開けない、読み書きできない、中身を読めないことを表す。"""


class UnsupportedDatabaseVersionError(BookLogServerError, RuntimeError):
    """データベースの表の形の版が、このサーバーの扱える版でないことを表す。"""


class BackupError(BookLogServerError, RuntimeError):
    """データベースのバックアップを作れなかったことを表す。"""


class ServerStartError(BookLogServerError, RuntimeError):
    """サーバーを起動できなかったことを表す（引数の誤り、待ち受けの失敗など）。"""


class KindleFetchInProgressError(BookLogServerError, RuntimeError):
    """ほかの取得かサインインが動いている途中に、Kindle の本の一覧か読書の記録の取得を始めようとしたことを表す。"""


class KindleFetchTooSoonError(BookLogServerError, RuntimeError):
    """前の取得（Kindle の本の一覧か読書の記録）から、決めた間隔が空かないうちに、次の取得を始めようとしたことを表す。"""


class KindleFetchLaunchError(BookLogServerError, RuntimeError):
    """Kindle の本の一覧か読書の記録を取得するスクリプトを、起動できなかったことを表す。"""


class KindleFetchLockUnavailableError(BookLogServerError, RuntimeError):
    """取得とサインインを同時に 1 つだけにする仕組み（flock コマンド）がないか、使えず、取得を始められなかったことを表す。"""


class ReadingLogFolderNotFoundError(BookLogServerError, FileNotFoundError):
    """読んだ位置の控えのフォルダが、まだないことを表す（取得も、過去の記録の取り込みも、1 度もしていない）。"""


class ReadingLogAccessError(BookLogServerError, RuntimeError):
    """読んだ位置の控えのフォルダか、その中のファイルを、読めないことを表す。"""
