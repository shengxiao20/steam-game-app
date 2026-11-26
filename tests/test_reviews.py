import csv
import tempfile
import unittest
from pathlib import Path

from scripts.review_dataset import read_records


class ReviewDatasetTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.source = Path(self.directory.name) / 'reviews.csv'

    def _write(self, *rows, header=('app_id', 'name', 'reviews')):
        with self.source.open('w', encoding='utf-8-sig', newline='') as handle:
            writer = csv.writer(handle)
            writer.writerow(header)
            writer.writerows(rows)

    def test_html_becomes_text_and_original_fields_are_preserved(self):
        original = 'First<br>Second &amp; &lt;img src=x onerror=alert(1)&gt;<script>alert(2)</script><style>body{display:none}</style>'
        self._write(('730', 'Name', original))
        record, = read_records(self.source)
        self.assertEqual(record.text, 'First\nSecond & <img src=x onerror=alert(1)>')
        self.assertEqual(record.raw, {'app_id': '730', 'name': 'Name', 'reviews': original})
        self.assertEqual(record.steam_appid, 730)

    def test_empty_text_is_null_and_source_markers_are_preserved(self):
        self._write(('1', '', '[]'), ('2', 'Name', ' \n '))
        first, second = read_records(self.source)
        self.assertIsNone(first.text)
        self.assertIsNone(second.text)
        self.assertEqual(first.raw['reviews'], '[]')
        self.assertEqual(second.raw['reviews'], ' \n ')

    def test_unicode_commas_quotes_and_line_breaks_survive_csv_parsing(self):
        name = '游戏, "Title"'
        text = '“Great, really.”\r\n署名'
        self._write(('1', name, text))
        record, = read_records(self.source)
        self.assertEqual(record.raw['name'], name)
        self.assertEqual(record.raw['reviews'], text)
        self.assertEqual(record.text, text)

    def test_invalid_ids_duplicates_and_inconsistent_fields_are_rejected(self):
        for rows in [(('0', 'Name', 'Text'),), (('2147483648', 'Name', 'Text'),),
                     (('-1', 'Name', 'Text'),), (('x', 'Name', 'Text'),),
                     (('1', 'Name', 'Text'), ('01', 'Name', 'Other')),
                     (('1', 'Name', 'Text', 'Extra'),), (('1', 'Name'),),
                     (('1', 'Name', '\x00'),)]:
            with self.subTest(rows=rows):
                self._write(*rows)
                with self.assertRaises((ValueError, csv.Error)):
                    list(read_records(self.source))

    def test_wrong_columns_and_missing_records_are_rejected(self):
        self._write(('1', 'Name', 'Text'), header=('id', 'name', 'reviews'))
        with self.assertRaises(ValueError):
            list(read_records(self.source))
        self._write()
        with self.assertRaises(ValueError):
            list(read_records(self.source))


if __name__ == '__main__':
    unittest.main()
