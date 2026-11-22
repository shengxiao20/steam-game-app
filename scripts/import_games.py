"""Create the dataset schema and load one CSV atomically using psql."""

import argparse
import csv
import hashlib
import json
import subprocess
import tempfile
import uuid
from collections import Counter
from contextlib import ExitStack
from pathlib import Path

from .dataset import LIST_COLUMNS, SOURCE_COLUMNS, read_records

ROOT = Path(__file__).resolve().parents[1]
GAME_COLUMNS = (
    'steam_appid', 'name', 'is_released', 'release_date', 'achievement_count',
    'is_free', 'source_initial_price_usd', 'metacritic_score', 'import_batch_id',
)
REVIEW_COLUMNS = (
    'steam_appid', 'total_reviews', 'positive_reviews', 'negative_reviews',
    'review_score_code', 'review_score_description', 'positive_percentage', 'import_batch_id',
)
# All SQL identifiers are fixed project constants, not user input.
RELATIONS = (
    ('companies', 'game_companies', 'company_id', ('steam_appid', 'name', 'role')),
    ('genres', 'game_genres', 'genre_id', ('steam_appid', 'name')),
    ('categories', 'game_categories', 'category_id', ('steam_appid', 'name')),
    ('platforms', 'game_platforms', 'platform_id', ('steam_appid', 'name')),
)
EXPORT_COLUMNS = {
    'raw_games': ('import_batch_id', 'record_number', *SOURCE_COLUMNS),
    'games': GAME_COLUMNS,
    'game_steam_review_stats': REVIEW_COLUMNS,
    'game_additional_content': ('steam_appid', 'position', 'name'),
    **{table: columns for _, table, _, columns in RELATIONS},
}


def _literal(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def _identifier(value: str) -> str:
    return '"' + value.replace('"', '""') + '"'


def _copy_command(table: str, columns: tuple, path: Path) -> str:
    identifiers = ', '.join(_identifier(column) for column in columns)
    return f'\\copy {table} ({identifiers}) FROM {_literal(str(path))} WITH (FORMAT csv, HEADER true, ENCODING \'UTF8\');\n'


def _export(source_bytes: bytes, directory: Path, batch_id: str) -> dict:
    counts = Counter()
    duplicates = Counter({field: 0 for field in LIST_COLUMNS if field != 'additional_content'})
    issues = Counter({
        'required_age_equals_metacritic': 0,
        'nonfree_zero_price': 0,
        'free_nonzero_price': 0,
    })
    dictionaries = {name: set() for name, _, _, _ in RELATIONS}
    date_formats = Counter()
    with ExitStack() as stack:
        writers = {}
        for table, columns in EXPORT_COLUMNS.items():
            handle = stack.enter_context((directory / f'{table}.csv').open('w', encoding='utf-8', newline=''))
            writer = csv.writer(handle)
            writer.writerow(columns)
            writers[table] = writer

        def append(table: str, values: tuple) -> None:
            writers[table].writerow(values)
            counts[table] += 1

        for game in read_records(source_bytes):
            append('raw_games', (batch_id, game.number, *(game.raw[column] for column in SOURCE_COLUMNS)))
            append('games', game.game_values(batch_id))
            append('game_steam_review_stats', game.review_values(batch_id))
            issues['required_age_equals_metacritic'] += game.raw['required_age'] == game.raw['metacritic']
            issues['nonfree_zero_price'] += not game.is_free and game.price == 0
            issues['free_nonzero_price'] += game.is_free and game.price != 0
            date_formats[str(len(game.raw['release_date'])) + ':' + ('released' if game.is_released else 'not_released')] += 1
            for field, role in (('developers', 'developer'), ('publishers', 'publisher')):
                names = dict.fromkeys(game.lists[field])
                duplicates[field] += len(game.lists[field]) - len(names)
                dictionaries['companies'].update(names)
                for name in names:
                    append('game_companies', (game.appid, name, role))
            for field in ('genres', 'categories', 'platforms'):
                names = dict.fromkeys(game.lists[field])
                duplicates[field] += len(game.lists[field]) - len(names)
                dictionaries[field].update(names)
                for name in names:
                    append('game_' + field, (game.appid, name))
            # Preserve the order and repeated names of additional content.
            for position, name in enumerate(game.lists['additional_content'], 1):
                append('game_additional_content', (game.appid, position, name))
    for name, values in dictionaries.items():
        counts[name] = len(values)
    counts['import_batches'] = 1
    # Include empty relation tables in verification.
    for table in EXPORT_COLUMNS:
        counts[table] += 0
    return {
        'table_counts': dict(counts),
        'quality_issues': dict(issues),
        'deduplicated_relation_items': dict(duplicates),
        'release_date_formats': dict(date_formats),
        'required_age_policy': 'Preserved only in raw_games; not used as an age restriction.',
        'price_policy': 'Preserve source price and is_free independently; not a verified current price.',
        'metacritic_zero_policy': 'Preserve source zero without interpreting its meaning.',
    }


def _load_sql(directory: Path, batch_id: str, source: Path, checksum: str, report: dict) -> str:
    sql = [
        'SET standard_conforming_strings = on;\n',
        (ROOT / 'data/schema.sql').read_text(encoding='utf-8'),
        '\nINSERT INTO steam_forum.import_batches '
        '(id, source_file, source_sha256, record_count, quality_report) VALUES '
        f'({_literal(batch_id)}, {_literal(source.name)}, {_literal(checksum)}, '
        f'{report["table_counts"]["games"]}, {_literal(json.dumps(report, ensure_ascii=False))}::jsonb);\n',
    ]
    for table in ('raw_games', 'games', 'game_steam_review_stats', 'game_additional_content'):
        sql.append(_copy_command('steam_forum.' + table, EXPORT_COLUMNS[table], directory / f'{table}.csv'))
    for dictionary, relation, key, columns in RELATIONS:
        stage = 'import_' + relation
        definitions = ['steam_appid integer NOT NULL', 'name text NOT NULL']
        if dictionary == 'companies':
            definitions.append('role text NOT NULL')
        sql.append(f'CREATE TEMP TABLE {stage} ({", ".join(definitions)}) ON COMMIT DROP;\n')
        sql.append(_copy_command(stage, columns, directory / f'{relation}.csv'))
        sql.append(f'INSERT INTO steam_forum.{dictionary} (name) SELECT DISTINCT name FROM {stage} ORDER BY name;\n')
        suffix = ', role' if dictionary == 'companies' else ''
        value_suffix = ', s.role' if dictionary == 'companies' else ''
        sql.append(
            f'INSERT INTO steam_forum.{relation} (steam_appid, {key}{suffix}) '
            f'SELECT s.steam_appid, d.id{value_suffix} FROM {stage} s '
            f'JOIN steam_forum.{dictionary} d ON d.name = s.name;\n'
        )
    checks = ',\n'.join(
        f'({_literal(table)}, (SELECT count(*) FROM steam_forum.{table}), {count})'
        for table, count in sorted(report['table_counts'].items())
    )
    sql.append(
        'DO $verify$ BEGIN\n'
        f'IF EXISTS (SELECT 1 FROM (VALUES {checks}) AS counts(table_name, actual, expected) '
        'WHERE actual <> expected) THEN\n'
        "RAISE EXCEPTION 'Imported row counts do not match the validated CSV';\n"
        'END IF;\nEND $verify$;\n'
    )
    for table in sorted(report['table_counts']):
        sql.append(f'ANALYZE steam_forum.{table};\n')
    return ''.join(sql)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--database', required=True, help='Explicit local PostgreSQL database name')
    parser.add_argument('--csv', required=True, type=Path, help='Steam CSV path')
    args = parser.parse_args()
    # A database name is deliberately not accepted as a connection URI.
    if not args.database or any(character not in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-' for character in args.database):
        raise ValueError('--database must be a plain database name, not a connection string')
    source = args.csv.resolve(strict=True)
    source_bytes = source.read_bytes()
    checksum = hashlib.sha256(source_bytes).hexdigest()
    batch_id = str(uuid.uuid4())
    with tempfile.TemporaryDirectory(prefix='steam-import-') as temporary:
        directory = Path(temporary)
        report = _export(source_bytes, directory, batch_id)
        print(json.dumps({'database': args.database, 'schema': 'steam_forum', 'source_sha256': checksum, **report}, ensure_ascii=False, indent=2), flush=True)
        script = directory / 'import.sql'
        script.write_text(_load_sql(directory, batch_id, source, checksum, report), encoding='utf-8')
        # -X ignores psqlrc; -w forbids password prompts; SQL errors abort the transaction.
        subprocess.run(
            ['psql', '-X', '-w', '--dbname', args.database, '-v', 'ON_ERROR_STOP=1',
             '--single-transaction', '--file', str(script)],
            check=True,
        )
    print(f'Committed batch {batch_id}: {report["table_counts"]["games"]} games in {args.database}.steam_forum.')


if __name__ == '__main__':
    main()
