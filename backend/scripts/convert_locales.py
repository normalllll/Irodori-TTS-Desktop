"""Write the JSON translations shared by the backend and the web frontend from the Qt catalogues.

Keys are nested by their dots. A numerus message becomes `<key>_one` / `<key>_other` (only
`_other` for Chinese) with the count as `{count}`; every other placeholder is kept as written.
A top-level namespace that no catalogue defines is maintained in the JSON itself and kept.
"""

from __future__ import annotations

import json
import re
import xml.etree.ElementTree as ET
from pathlib import Path

PACKAGE = Path(__file__).resolve().parents[1] / "irodori_tts"
SOURCES = PACKAGE / "desktop" / "locales"
TARGETS = PACKAGE / "locales"
# Catalogue name, JSON name, plural categories in the order of the catalogue's numerus forms.
LANGUAGES = (
    ("en", "en", ("one", "other")),
    ("zh_CN", "zh-CN", ("other",)),
)


def read_catalog(path: Path, plural_categories: tuple[str, ...]) -> dict[str, str]:
    messages: dict[str, str] = {}

    def add(key: str, text: str) -> None:
        if key in messages:
            raise ValueError(f"{path.name}: duplicate key {key}")
        messages[key] = text

    for message in ET.parse(path).iter("message"):
        key = message.findtext("source")
        if message.get("numerus") != "yes":
            add(key, message.findtext("translation") or "")
            continue
        forms = [form.text or "" for form in message.findall("translation/numerusform")]
        if len(forms) != len(plural_categories):
            raise ValueError(f"{path.name}: {key} has {len(forms)} numerus forms")
        for category, text in zip(plural_categories, forms, strict=True):
            add(f"{key}_{category}", re.sub(r"%L?n", "{count}", text))
    return messages


def nest(messages: dict[str, str]) -> dict:
    tree: dict = {}
    for key, text in sorted(messages.items()):
        *parents, leaf = key.split(".")
        node = tree
        for part in parents:
            node = node.setdefault(part, {})
            if not isinstance(node, dict):
                raise ValueError(f"{key}: {part} is both a message and a namespace")
        if leaf in node:
            raise ValueError(f"{key}: already used as a namespace")
        node[leaf] = text
    return tree


def convert(catalog: Path, target: Path, plural_categories: tuple[str, ...]) -> None:
    tree = nest(read_catalog(catalog, plural_categories))
    if target.exists():
        existing = json.loads(target.read_text(encoding="utf-8"))
        for namespace, messages in existing.items():
            tree.setdefault(namespace, messages)
    content = json.dumps(tree, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    target.write_text(content, encoding="utf-8", newline="\n")


def main() -> None:
    TARGETS.mkdir(exist_ok=True)
    for source, language, plural_categories in LANGUAGES:
        convert(SOURCES / f"{source}.ts", TARGETS / f"{language}.json", plural_categories)


if __name__ == "__main__":
    main()
