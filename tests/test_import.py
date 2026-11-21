"""Unit tests. These tests do not connect to PostgreSQL."""

import csv
import io
import json
import tempfile
import unittest
from pathlib import Path

from scripts.dataset import SOURCE_COLUMNS, read_records
from scripts.import_games import _export, _load_sql


def _row(**changes):
    row = dict(zip(SOURCE_COLUMNS, (
        '730', '测试 Game', "['Valve', 'Valve']", "['Valve']",
        "['Multi-player', 'Multi-player']", "['Action']", '81', '10',
        "['windows', 'linux']", 'True', '2024-01-04', "['DLC', 'DLC']",
        '9', '8', '1', '0.0', '9 user reviews', '88.9', '81', 'False', '0.99',
    )))
    row.update(changes)
    return row


def _csv_bytes(*rows, columns=SOURCE_COLUMNS):
    output = io.StringIO(newline='')
    writer = csv.DictWriter(output, fieldnames=columns)
    writer.writeheader()
    writer.writerows(rows)
    return output.getvalue().encode('utf-8')


class DatasetTests(unittest.TestCase):
    def test_valid_record_preserves_source(self):
        row = _row()
        game, = read_records(_csv_bytes(row))
        self.assertEqual(game.raw, row)
        self.assertEqual(game.appid, 730)
        self.assertEqual(game.release_date.isoformat(), '2024-01-04')
        self.assertEqual(game.reviews[:4], (9, 8, 1, 0))
        self.assertNotIn('required_age', str(game.game_values('batch')))

    def test_timestamp_date(self):
        game, = read_records(_csv_bytes(_row(release_date='2024-01-04 00:00:00')))
        self.assertEqual(game.release_date.isoformat(), '2024-01-04')

    def test_unreleased_has_null_date(self):
        game, = read_records(_csv_bytes(_row(is_released='False', release_date='Not Released')))
        self.assertIsNone(game.release_date)

    def test_large_list_field(self):
        name = 'x' * 140000
        game, = read_records(_csv_bytes(_row(additional_content=repr([name]))))
        self.assertEqual(game.lists['additional_content'], [name])

    def test_bom(self):
        game, = read_records(b'\xef\xbb\xbf' + _csv_bytes(_row()))
        self.assertEqual(game.appid, 730)

    def test_rejects_duplicate_appid(self):
        with self.assertRaisesRegex(ValueError, 'record 2.*duplicate'):
            list(read_records(_csv_bytes(_row(), _row())))

    def test_rejects_invalid_values(self):
        cases = (
            {'steam_appid': '0'}, {'steam_appid': '2147483648'},
            {'name': ''}, {'is_free': 'true'},
            {'release_date': 'Coming Soon'}, {'release_date': '2024-02-30'},
            {'release_date': '2024-01-04 12:00:00'}, {'is_released': 'False'},
            {'total_reviews': '8'}, {'review_score': '8.1'}, {'review_score': '10.0'},
            {'positive_percentual': '100.1'}, {'metacritic': '101'},
            {'n_achievements': '-1'}, {'developers': '[1]'}, {'developers': "['']"},
            {'developers': "['\\x00']"}, {'genres': '{"Action": 1}'},
            {'platforms': "['android']"}, {'platforms': '[]'},
            {'price_initial (USD)': 'NaN'}, {'price_initial (USD)': '0.001'},
        )
        for changes in cases:
            with self.subTest(changes=changes):
                with self.assertRaisesRegex(ValueError, 'CSV record 1'):
                    list(read_records(_csv_bytes(_row(**changes))))

    def test_rejects_header_changes(self):
        with self.assertRaisesRegex(ValueError, 'Unexpected CSV header'):
            list(read_records(_csv_bytes(columns=SOURCE_COLUMNS[:-1])))

    def test_rejects_empty_dataset(self):
        with self.assertRaisesRegex(ValueError, 'no game records'):
            list(read_records(_csv_bytes()))

    def test_rejects_extra_or_missing_csv_values(self):
        data = _csv_bytes(_row()).decode('utf-8')
        for changed in (data.rstrip() + ',extra\n', data.rsplit(',', 1)[0] + '\n'):
            with self.subTest(data=changed):
                with self.assertRaisesRegex(ValueError, 'CSV record 1'):
                    list(read_records(changed.encode('utf-8')))

    def test_price_and_free_flag_are_independent(self):
        game, = read_records(_csv_bytes(_row(is_free='True')))
        self.assertTrue(game.is_free)
        self.assertEqual(str(game.price), '0.99')


class ExportTests(unittest.TestCase):
    def test_export_counts_and_explicit_deduplication(self):
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            report = _export(_csv_bytes(_row()), directory, 'test-batch')
            self.assertEqual(report['table_counts']['games'], 1)
            self.assertEqual(report['table_counts']['companies'], 1)
            self.assertEqual(report['table_counts']['game_companies'], 2)
            self.assertEqual(report['table_counts']['game_categories'], 1)
            self.assertEqual(report['table_counts']['game_additional_content'], 2)
            self.assertEqual(report['deduplicated_relation_items']['developers'], 1)
            self.assertEqual(report['quality_issues']['required_age_equals_metacritic'], 1)
            with (directory / 'raw_games.csv').open(newline='', encoding='utf-8') as source:
                raw, = csv.DictReader(source)
                self.assertEqual(raw['required_age'], '81')
                self.assertEqual(raw['developers'], "['Valve', 'Valve']")

    def test_source_strings_are_escaped_and_checks_are_generated(self):
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            report = _export(_csv_bytes(_row()), directory, 'test-batch')
            script = _load_sql(directory, 'test-batch', Path("O'Brien.csv"), 'a' * 64, report)
            self.assertIn("'O''Brien.csv'", script)
            self.assertIn('CREATE SCHEMA steam_forum;', script)
            self.assertIn('RAISE EXCEPTION', script)
            self.assertNotIn('DROP SCHEMA', script)
            self.assertNotIn('IF NOT EXISTS', script)
            self.assertEqual(len(report['table_counts']), 13)
            json.dumps(report)


if __name__ == '__main__':
    unittest.main()
