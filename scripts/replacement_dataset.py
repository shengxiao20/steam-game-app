"""Stream and validate the replacement Steam CSV without inferring missing values."""

import csv
import datetime as dt
import json
import sys
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from pathlib import Path
from typing import Dict, Iterator, List, Optional, Tuple

SOURCE_COLUMNS = (
    'app_id', 'name', 'release_date', 'price', 'price_status', 'estimated_owners',
    'developers', 'publishers', 'genres', 'categories', 'tags', 'positive', 'negative',
    'recommendations', 'peak_ccu', 'metacritic_score', 'user_score',
    'average_playtime_forever', 'median_playtime_forever', 'average_playtime_2weeks',
    'median_playtime_2weeks', 'short_description', 'about_the_game', 'detailed_description',
    'notes', 'achievements', 'dlc_count', 'packages', 'supported_languages',
    'full_audio_languages', 'windows', 'mac', 'linux', 'header_image', 'screenshots',
    'movies', 'website', 'support_url', 'support_email', 'metacritic_url',
    'steam_store_available', 'steam_spy_available',
)


@dataclass(frozen=True)
class ReplacementRecord:
    number: int
    raw: Dict[str, str]
    appid: int
    name: Optional[str]
    release_date: Optional[dt.date]
    price: Optional[Decimal]
    is_free: Optional[bool]
    achievements: Optional[int]
    metacritic: Optional[int]
    dlc_count: int
    store_available: bool
    positive: int
    negative: int
    positive_percentage: Optional[Decimal]
    lists: Dict[str, List[str]]
    tags: List[Tuple[str, Optional[int]]]

    def game_values(self, batch_id: str) -> tuple:
        return (self.appid, self.name, None, self.release_date, self.achievements,
                self.is_free, self.price, self.metacritic, batch_id, None,
                self.raw['price_status'], self.dlc_count, self.store_available)

    def review_values(self, batch_id: str) -> tuple:
        return (self.appid, self.positive + self.negative, self.positive, self.negative,
                None, None, self.positive_percentage, batch_id)


def _integer(value: str, field: str, maximum: int = 2147483647) -> int:
    number = Decimal(value)
    if not number.is_finite() or number < 0 or number > maximum or number != number.to_integral_value():
        raise ValueError(f'{field} must be an integer in 0..{maximum}: {value!r}')
    return int(number)


def _optional_integer(value: str, field: str, maximum: int = 2147483647) -> Optional[int]:
    return None if value == '' else _integer(value, field, maximum)


def _name(value: object) -> str:
    if not isinstance(value, str) or not value or '\x00' in value:
        raise ValueError('Relation names must be nonempty strings without NUL characters')
    return value


def _names(value: str, field: str) -> List[str]:
    items = json.loads(value)
    if not isinstance(items, list):
        raise ValueError(f'{field} must be a JSON list')
    names = []
    for item in items:
        value = item['description'] if field in ('genres', 'categories') and isinstance(item, dict) else item
        if value == '':
            continue
        names.append(_name(value))
    return names


def _tags(value: str) -> List[Tuple[str, Optional[int]]]:
    items = json.loads(value)
    if isinstance(items, list):
        return [(_name(item), None) for item in items]
    if isinstance(items, dict):
        result = []
        for name, votes in items.items():
            if type(votes) is not int:
                raise ValueError('Tag vote counts must be JSON integers')
            result.append((_name(name), _integer(str(votes), 'tag votes')))
        return result
    raise ValueError('tags must be a JSON string list or a name-to-vote-count object')


def _validate(raw: Dict[str, str], number: int, seen_ids: set) -> ReplacementRecord:
    try:
        if set(raw) != set(SOURCE_COLUMNS) or any(value is None for value in raw.values()):
            raise ValueError('Missing or extra CSV fields')
        if any('\x00' in value for value in raw.values()):
            raise ValueError('PostgreSQL text cannot contain a NUL character')
        appid = _integer(raw['app_id'], 'app_id')
        if appid == 0 or appid in seen_ids:
            raise ValueError(f'Zero or duplicate app_id: {appid}')
        date = dt.date.fromisoformat(raw['release_date']) if raw['release_date'] else None
        if date is not None and date.isoformat() != raw['release_date']:
            raise ValueError('release_date must use YYYY-MM-DD')
        status = raw['price_status']
        if status not in ('free', 'paid', 'unavailable'):
            raise ValueError(f'Unknown price_status: {status!r}')
        price = None if raw['price'] == '' else Decimal(raw['price'])
        if (status == 'unavailable') != (price is None):
            raise ValueError('price_status disagrees with price availability')
        if price is not None and (not price.is_finite() or not 0 <= price <= Decimal('99999999.99') or price != price.quantize(Decimal('0.01'))):
            raise ValueError('price is outside storage range or would lose precision')
        positive = _integer(raw['positive'], 'positive')
        negative = _integer(raw['negative'], 'negative')
        total = positive + negative
        if total > 2147483647:
            raise ValueError('Total reviews exceeds integer storage range')
        percentage = (Decimal(positive) * 100 / total).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP) if total else None
        lists = {field: _names(raw[field], field) for field in ('developers', 'publishers', 'genres', 'categories')}
        platforms = []
        for field in ('windows', 'mac', 'linux'):
            if raw[field] not in ('True', 'False', ''):
                raise ValueError(f'Invalid {field} platform flag')
            if raw[field] == 'True':
                platforms.append(field)
        lists['platforms'] = platforms
        for field in ('steam_store_available', 'steam_spy_available'):
            if raw[field] not in ('True', 'False'):
                raise ValueError(f'Invalid {field} flag')
        record = ReplacementRecord(
            number, raw, appid, raw['name'] if raw['name'] else None, date, price,
            None if status == 'unavailable' else status == 'free',
            _optional_integer(raw['achievements'], 'achievements'),
            _optional_integer(raw['metacritic_score'], 'metacritic_score', 100),
            _integer(raw['dlc_count'], 'dlc_count'), raw['steam_store_available'] == 'True',
            positive, negative, percentage, lists, _tags(raw['tags']),
        )
        seen_ids.add(appid)
        return record
    except (ValueError, TypeError, KeyError, InvalidOperation) as error:
        raise ValueError(f'CSV record {number}, app_id={raw.get("app_id")!r}: {error}') from error


def read_records(source: Path) -> Iterator[ReplacementRecord]:
    csv.field_size_limit(sys.maxsize)
    with source.open(encoding='utf-8-sig', newline='') as handle:
        reader = csv.DictReader(handle, strict=True)
        if reader.fieldnames != list(SOURCE_COLUMNS):
            raise ValueError(f'Unexpected CSV header: {reader.fieldnames!r}')
        seen_ids = set()
        for number, raw in enumerate(reader, 1):
            yield _validate(raw, number, seen_ids)
        if not seen_ids:
            raise ValueError('The CSV contains no game records')
