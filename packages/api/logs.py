"""Logs without query strings: they carry one-time codes and what visitors search."""

import logging


def _path_only(record: logging.LogRecord) -> bool:
    # uvicorn.access passes (caller, method, address, http version, status).
    if isinstance(record.args, tuple) and len(record.args) == 5:
        caller, method, address, *rest = record.args
        record.args = (caller, method, str(address).split("?", 1)[0], *rest)
    return True


def keep_logs_short() -> None:
    logging.getLogger("uvicorn.access").addFilter(_path_only)  # added once, however often called
    # httpx logs every address it calls at INFO, with visitor names in the path.
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)
