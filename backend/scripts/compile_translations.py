"""Compile the project's .po catalogs to .mo without external gettext tools.

Django reads compiled GNU MO files at runtime. This small stdlib-only compiler
keeps translation builds reproducible in environments where `msgfmt` is not
installed. Run from the repository root:

    python backend/scripts/compile_translations.py
"""
from __future__ import annotations

import ast
import re
import struct
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
LOCALE_DIR = BASE_DIR / "locale"

LINE_RE = re.compile(r'^\s*(msgid_plural|msgid|msgstr(?:\[(\d+)\])?)\s+"(.*)"\s*$')
CONTINUATION_RE = re.compile(r'^\s*"(.*)"\s*$')


def parse_po(path: Path) -> dict[str, str]:
    """Return a mapping of MO keys to translated strings."""
    entries: dict[str, str] = {}
    msgid: list[str] = []
    msgid_plural: list[str] = []
    msgstr: dict[int, list[str]] = {}
    current: str | None = None
    current_index = 0

    def finish() -> None:
        nonlocal msgid, msgid_plural, msgstr, current
        if not msgid:
            msgid, msgid_plural, msgstr = [], [], {}
            current = None
            return
        singular = "".join(msgid)
        if msgid_plural:
            key = f"{singular}\0{''.join(msgid_plural)}"
            values = ["" for _ in range(max(msgstr, default=0) + 1)]
            for index, parts in msgstr.items():
                values[index] = "".join(parts)
            value = "\0".join(values)
        else:
            key = singular
            value = "".join(msgstr.get(0, []))
        entries[key] = value
        msgid, msgid_plural, msgstr = [], [], {}
        current = None

    for raw_line in path.read_text(encoding="utf-8").splitlines():
        if not raw_line.strip():
            finish()
            continue
        match = LINE_RE.match(raw_line)
        if match:
            kind, index_text, quoted = match.groups()
            text = ast.literal_eval(f'"{quoted}"')
            if kind == "msgid":
                msgid.append(text)
                current = "msgid"
            elif kind == "msgid_plural":
                msgid_plural.append(text)
                current = "msgid_plural"
            else:
                current_index = int(index_text or 0)
                msgstr.setdefault(current_index, []).append(text)
                current = f"msgstr{current_index}"
            continue
        continuation = CONTINUATION_RE.match(raw_line)
        if continuation and current:
            text = ast.literal_eval(f'"{continuation.group(1)}"')
            if current == "msgid":
                msgid.append(text)
            elif current == "msgid_plural":
                msgid_plural.append(text)
            else:
                msgstr.setdefault(int(current.removeprefix("msgstr")), []).append(text)
            continue
        if raw_line.lstrip().startswith("#"):
            continue
        raise ValueError(f"Unsupported line in {path}: {raw_line!r}")
    finish()
    return entries


def compile_mo(entries: dict[str, str], output: Path) -> None:
    keys = sorted(entries)
    count = len(keys)
    original_offset = 28
    translation_offset = original_offset + 8 * count
    data_offset = translation_offset + 8 * count

    # GNU MO string lengths exclude the trailing NUL byte used to separate
    # entries in the data section (Python's gettext relies on this).
    originals: list[tuple[bytes, int]] = []
    translations: list[tuple[bytes, int]] = []
    original_cursor = data_offset
    for key in keys:
        original = key.encode("utf-8")
        originals.append((original, original_cursor))
        original_cursor += len(original) + 1
    translation_cursor = original_cursor
    for key in keys:
        translation = entries[key].encode("utf-8")
        translations.append((translation, translation_cursor))
        translation_cursor += len(translation) + 1

    def table(items: list[tuple[bytes, int]]) -> bytes:
        return b"".join(struct.pack("<II", len(data), offset) for data, offset in items)

    header = struct.pack(
        "<7I",
        0x950412DE,
        0,
        count,
        original_offset,
        translation_offset,
        0,
        data_offset,
    )
    output.write_bytes(
        header
        + table(originals)
        + table(translations)
        + b"".join(data + b"\0" for data, _ in originals)
        + b"".join(data + b"\0" for data, _ in translations)
    )


def main() -> int:
    if not LOCALE_DIR.is_dir():
        print(f"No locale directory at {LOCALE_DIR}")
        return 0
    for po_path in sorted(LOCALE_DIR.glob("*/LC_MESSAGES/django.po")):
        mo_path = po_path.with_suffix(".mo")
        entries = parse_po(po_path)
        compile_mo(entries, mo_path)
        print(f"compiled {mo_path.relative_to(BASE_DIR)} ({len(entries)} entries)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
