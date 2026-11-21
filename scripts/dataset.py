"""Strict conversion rules for the supplied Steam CSV."""

import ast
import csv
import datetime as dt
import functools
import io
import sys
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from typing import Dict, Iterator, List, Optional, Set, Tuple

SOURCE_COLUMNS = (
    'steam_appid', 'name', 'developers', 'publishers', 'categories', 'genres',
    'required_age', 'n_achievements', 'platforms', 'is_released', 'release_date',
    'additional_content', 'total_reviews', 'total_positive', 'total_negative',
    'review_score', 'review_score_desc', 'positive_percentual', 'metacritic',
    'is_free', 'price_initial (USD)',
)
LIST_COLUMNS = ('developers', 'publishers', 'categories', 'genres', 'platforms', 'additional_content')


@dataclass(frozen=True)
class GameRecord:
    number: int
    raw: Dict[str, str]
    appid: int
    is_released: bool
    release_date: Optional[dt.date]
    achievements: int
    is_free: bool
    price: Decimal
    metacritic: int
    reviews: Tuple[int, int, int, int, str, Decimal]
    lists: Dict[str, List[str]]

    def game_values(self, batch_id: str) -> tuple:
        return (
            self.appid, self.raw['name'], self.is_released, self.release_date,
            self.achievements, self.is_free, self.price, self.metacritic, batch_id,
        )

    def review_values(self, batch_id: str) -> tuple:
        return (self.appid, *self.reviews, batch_id)


def _with_record_context(function):
    """Add record context to conversion errors without suppressing them."""
    @functools.wraps(function)
    def wrapped(raw, number, seen_ids):
        try:
            return function(raw, number, seen_ids)
        except (ValueError, TypeError, KeyError, SyntaxError, InvalidOperation) as error:
            raise ValueError(
                f'CSV record {number}, steam_appid={raw.get("steam_appid")!r}: {error}'
            ) from error
    return wrapped


def _integer(value: str, field: str, maximum: int = 2147483647) -> int:
    if not value.isascii() or not value.isdigit():
        raise ValueError(f'{field} must be a nonnegative integer: {value!r}')
    number = int(value)
    if number > maximum:
        raise ValueError(f'{field} exceeds {maximum}: {value!r}')
    return number


def _decimal(value: str, field: str, maximum: str, scale: str) -> Decimal:
    number = Decimal(value)
    if not number.is_finite() or not Decimal(0) <= number <= Decimal(maximum):
        raise ValueError(f'{field} is outside 0..{maximum}: {value!r}')
    if number != number.quantize(Decimal(scale)):
        raise ValueError(f'{field} would lose precision: {value!r}')
    return number


def _boolean(value: str) -> bool:
    return {'True': True, 'False': False}[value]


def _date(value: str) -> Optional[dt.date]:
    if value == 'Not Released':
        return None
    formats = {10: '%Y-%m-%d', 19: '%Y-%m-%d %H:%M:%S'}
    parsed = dt.datetime.strptime(value, formats[len(value)])
    if parsed.strftime(formats[len(value)]) != value or parsed.time() != dt.time():
        raise ValueError(f'Unsupported release_date: {value!r}')
    return parsed.date()


def _list(value: str, field: str) -> List[str]:
    parsed = ast.literal_eval(value)
    if not isinstance(parsed, list) or any(not isinstance(item, str) or not item or '\x00' in item for item in parsed):
        raise ValueError(f'{field} must be a list of nonempty strings without NUL characters')
    return parsed


@_with_record_context
def _validate_record(raw: Dict[str, str], number: int, seen_ids: Set[int]) -> GameRecord:
    if set(raw) != set(SOURCE_COLUMNS) or any(value is None or value == '' for value in raw.values()):
        raise ValueError('Missing, empty, or extra CSV fields')
    if any('\x00' in value for value in raw.values()):
        raise ValueError('PostgreSQL text cannot contain a NUL character')
    appid = _integer(raw['steam_appid'], 'steam_appid')
    if appid == 0 or appid in seen_ids:
        raise ValueError(f'Zero or duplicate steam_appid: {appid}')
    is_released = _boolean(raw['is_released'])
    release_date = _date(raw['release_date'])
    if is_released != (release_date is not None):
        raise ValueError('is_released disagrees with release_date')
    lists = {field: _list(raw[field], field) for field in LIST_COLUMNS}
    if not lists['platforms'] or not set(lists['platforms']) <= {'windows', 'mac', 'linux'}:
        raise ValueError('platforms must contain supported platform names')
    counts = tuple(_integer(raw[field], field) for field in ('total_reviews', 'total_positive', 'total_negative'))
    if counts[0] != counts[1] + counts[2]:
        raise ValueError('total_reviews differs from total_positive + total_negative')
    score = _decimal(raw['review_score'], 'review_score', '9', '1')
    record = GameRecord(
        number=number, raw=raw, appid=appid, is_released=is_released,
        release_date=release_date, achievements=_integer(raw['n_achievements'], 'n_achievements'),
        is_free=_boolean(raw['is_free']),
        price=_decimal(raw['price_initial (USD)'], 'price_initial (USD)', '99999999.99', '0.01'),
        metacritic=_integer(raw['metacritic'], 'metacritic', 100),
        reviews=(*counts, int(score), raw['review_score_desc'],
                 _decimal(raw['positive_percentual'], 'positive_percentual', '100', '0.01')),
        lists=lists,
    )
    seen_ids.add(appid)
    return record


def read_records(source_bytes: bytes) -> Iterator[GameRecord]:
    csv.field_size_limit(sys.maxsize)
    source = io.StringIO(source_bytes.decode('utf-8-sig'), newline='')
    reader = csv.DictReader(source, strict=True)
    if reader.fieldnames != list(SOURCE_COLUMNS):
        raise ValueError(f'Unexpected CSV header: {reader.fieldnames!r}')
    seen_ids: Set[int] = set()
    for number, raw in enumerate(reader, 1):
        yield _validate_record(raw, number, seen_ids)
    if not seen_ids:
        raise ValueError('The CSV contains no game records')
