"""Parse per-game source review excerpts and preserve their original fields."""

import csv
import re
from dataclasses import dataclass
from html.parser import HTMLParser
from pathlib import Path
from typing import Iterator, Optional

SOURCE_COLUMNS = ('app_id', 'name', 'reviews')
_BLOCK_TAGS = {'p', 'div', 'section', 'article', 'blockquote', 'li', 'ul', 'ol',
               'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'tr'}
_HIDDEN_TAGS = {'script', 'style', 'template'}


class _ReviewText(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts = []
        self._hidden = []

    def handle_starttag(self, tag: str, attrs: list) -> None:
        if tag in _HIDDEN_TAGS:
            self._hidden.append(tag)
        if self._hidden:
            return
        if tag == 'br' or tag in _BLOCK_TAGS:
            self.parts.append('\n')

    def handle_endtag(self, tag: str) -> None:
        if self._hidden:
            if tag == self._hidden[-1]:
                self._hidden.pop()
            return
        if tag in _BLOCK_TAGS:
            self.parts.append('\n')

    def handle_data(self, data: str) -> None:
        if not self._hidden:
            self.parts.append(data)


def _plain_text(source: str) -> Optional[str]:
    if source.strip() == '[]':
        return None
    parser = _ReviewText()
    parser.feed(source)
    parser.close()
    text = ''.join(parser.parts).strip()
    return text or None


@dataclass(frozen=True)
class ReviewRecord:
    number: int
    steam_appid: int
    raw: dict
    text: Optional[str]


def read_records(source: Path) -> Iterator[ReviewRecord]:
    csv.field_size_limit(10000000)
    seen = set()
    with source.open('r', encoding='utf-8-sig', newline='') as handle:
        reader = csv.reader(handle, strict=True)
        if tuple(next(reader, ())) != SOURCE_COLUMNS:
            raise ValueError('Expected app_id, name, reviews columns in that order')
        for number, values in enumerate(reader, 1):
            if len(values) != len(SOURCE_COLUMNS):
                raise ValueError(f'Record {number}: inconsistent field count')
            if any('\x00' in value for value in values):
                raise ValueError(f'Record {number}: NUL character')
            raw = dict(zip(SOURCE_COLUMNS, values))
            if not re.fullmatch('[0-9]+', raw['app_id']):
                raise ValueError(f'Record {number}: invalid App ID')
            appid = int(raw['app_id'])
            if not 0 < appid <= 2147483647:
                raise ValueError(f'Record {number}: App ID outside database range')
            if appid in seen:
                raise ValueError(f'Record {number}: duplicate App ID {appid}')
            seen.add(appid)
            yield ReviewRecord(number, appid, raw, _plain_text(raw['reviews']))
        if not seen:
            raise ValueError('No review records')
