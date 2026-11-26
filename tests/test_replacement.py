"""Behavior tests for replacement-source conversion and export."""

import csv
import json
import tempfile
import unittest
from decimal import Decimal
from pathlib import Path

from scripts.replacement_dataset import SOURCE_COLUMNS, read_records
from scripts.replace_games import _export


def _row(**changes):
    row = dict.fromkeys(SOURCE_COLUMNS, '')
    row.update(app_id='730', name='Source Game', release_date='2026-10-20', price='0.0',
               price_status='free', developers='["Valve", "Valve"]', publishers='["Valve"]',
               genres='[{"id":"1","description":"Action"}, "Adventure"]',
               categories='[{"id":2,"description":"Single-player"}]',
               tags='{"FPS":12,"Action":3}', positive='2', negative='1',
               achievements='36.0', metacritic_score='81.0', dlc_count='2',
               windows='True', mac='False', linux='True',
               steam_store_available='True', steam_spy_available='True')
    row.update(changes)
    return row


def _write(source, *rows):
    with source.open('w', encoding='utf-8', newline='') as handle:
        writer = csv.DictWriter(handle, fieldnames=SOURCE_COLUMNS)
        writer.writeheader()
        writer.writerows(rows)


class ReplacementTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.source = Path(self.temporary.name) / 'source.csv'

    def test_converts_supported_relation_formats_and_derives_reviews(self):
        _write(self.source, _row(), _row(app_id='1000', genres='["Adventure"]',
                                       categories='["Single-player"]', tags='["FPS"]'))
        first, second = read_records(self.source)
        self.assertEqual(first.lists['genres'], ['Action', 'Adventure'])
        self.assertEqual(second.lists['categories'], ['Single-player'])
        self.assertEqual(first.tags, [('FPS', 12), ('Action', 3)])
        self.assertEqual(second.tags, [('FPS', None)])
        self.assertEqual(first.positive_percentage, Decimal('66.67'))
        self.assertEqual(first.achievements, 36)
        self.assertEqual(first.review_values('batch')[1:4], (3, 2, 1))
        self.assertIsNone(first.game_values('batch')[2])
        self.assertIsNone(first.game_values('batch')[9])

    def test_preserves_missing_normalized_values_and_empty_raw_strings(self):
        row = _row(name='', release_date='', price='', price_status='unavailable',
                   achievements='', metacritic_score='', positive='0', negative='0',
                   windows='', mac='', linux='', tags='[]', publishers='[""]')
        _write(self.source, row)
        game, = read_records(self.source)
        self.assertEqual(game.raw, row)
        for value in (game.name, game.release_date, game.price, game.is_free,
                      game.achievements, game.metacritic, game.positive_percentage):
            self.assertIsNone(value)
        self.assertEqual(game.lists['platforms'], [])
        self.assertEqual(game.lists['publishers'], [])

    def test_rejects_invalid_data_instead_of_skipping_records(self):
        cases = ({'app_id': '0'}, {'price': '0.001'}, {'price_status': 'unavailable'},
                 {'achievements': '1.5'}, {'metacritic_score': '101'},
                 {'positive': '-1'}, {'release_date': '2026-02-30'},
                 {'genres': '[1]'}, {'tags': '{"FPS":-1}'}, {'tags': '{"FPS":true}'},
                 {'windows': 'yes'}, {'name': '\x00'})
        for changes in cases:
            with self.subTest(changes=changes):
                _write(self.source, _row(**changes))
                with self.assertRaises((ValueError, csv.Error)):
                    list(read_records(self.source))
        _write(self.source, _row(), _row())
        with self.assertRaises(ValueError):
            list(read_records(self.source))

    def test_export_preserves_all_source_fields_and_deduplicates_relations(self):
        row = _row(about_the_game='<p>' + 'x' * 140000 + '</p>')
        _write(self.source, row)
        report = _export(self.source, Path(self.temporary.name), 'batch')
        with (Path(self.temporary.name) / 'raw_games.csv').open(encoding='utf-8', newline='') as handle:
            raw, = csv.DictReader(handle)
        self.assertEqual(json.loads(raw['source_data']), row)
        self.assertEqual(report['table_counts']['game_companies'], 2)
        self.assertEqual(report['table_counts']['game_tags'], 2)


if __name__ == '__main__':
    unittest.main()
