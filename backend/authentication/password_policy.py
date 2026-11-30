"""Shared password rules. The frontend mirrors these checks for immediate UX,
but the backend remains authoritative."""
import re

MIN_PASSWORD_LENGTH = 12

_RULES = (
    (lambda value: len(value) >= MIN_PASSWORD_LENGTH, f"at least {MIN_PASSWORD_LENGTH} characters"),
    (lambda value: bool(re.search(r"[a-z]", value)), "a lowercase letter"),
    (lambda value: bool(re.search(r"[A-Z]", value)), "an uppercase letter"),
    (lambda value: bool(re.search(r"[0-9]", value)), "a number"),
    (lambda value: bool(re.search(r"[^A-Za-z0-9]", value)), "a symbol"),
)


def password_errors(value: str) -> list[str]:
    return [requirement for check, requirement in _RULES if not check(value)]


def validate_password(value: str) -> str:
    errors = password_errors(value)
    if errors:
        raise ValueError("Password must contain " + ", ".join(errors) + ".")
    return value
