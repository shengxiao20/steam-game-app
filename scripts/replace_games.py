"""Back up an existing forum and replace its game dataset in one transaction."""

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

from .import_games import RELATIONS, ROOT, _copy_command, _literal
from .replacement_dataset import read_records
from .import_support import _backup_database, _checksum

GAME_COLUMNS = (
    'steam_appid', 'name', 'is_released', 'release_date', 'achievement_count', 'is_free',
    'source_price', 'metacritic_score', 'import_batch_id', 'source_price_currency',
    'price_status', 'dlc_count', 'steam_store_available',
)
REVIEW_COLUMNS = (
    'steam_appid', 'total_reviews', 'positive_reviews', 'negative_reviews',
    'positive_percentage', 'import_batch_id',
)
EXPORT_COLUMNS = {
    'raw_games': ('import_batch_id', 'record_number', 'source_data'),
    'games': GAME_COLUMNS,
    'game_steam_review_stats': REVIEW_COLUMNS,
    **{table: columns for _, table, _, columns in RELATIONS},
    'game_tags': ('steam_appid', 'name', 'vote_count'),
}
STAGE_TYPES = {
    'raw_games': 'import_batch_id uuid, record_number integer, source_data jsonb',
    'games': 'steam_appid integer, name text, is_released boolean, release_date date, achievement_count integer, is_free boolean, source_price numeric(10,2), metacritic_score smallint, import_batch_id uuid, source_price_currency text, price_status text, dlc_count integer, steam_store_available boolean',
    'game_steam_review_stats': 'steam_appid integer, total_reviews integer, positive_reviews integer, negative_reviews integer, positive_percentage numeric(5,2), import_batch_id uuid',
    **{table: 'steam_appid integer, name text' + (', role text' if dictionary == 'companies' else '') for dictionary, table, _, _ in RELATIONS},
    'game_tags': 'steam_appid integer, name text, vote_count integer',
}


def _export(source: Path, directory: Path, batch_id: str) -> dict:
    counts = Counter({table: 0 for table in EXPORT_COLUMNS})
    missing = Counter()
    dictionaries = {dictionary: set() for dictionary, _, _, _ in RELATIONS}
    dictionaries['tags'] = set()
    with ExitStack() as stack:
        writers = {}
        for table, columns in EXPORT_COLUMNS.items():
            handle = stack.enter_context((directory / f'{table}.csv').open('w', encoding='utf-8', newline=''))
            writer = csv.writer(handle)
            writer.writerow(columns)
            writers[table] = writer

        def append(table, values):
            writers[table].writerow(values)
            counts[table] += 1

        for game in read_records(source):
            missing.update(field for field, value in game.raw.items() if value == '')
            append('raw_games', (batch_id, game.number, json.dumps(game.raw, ensure_ascii=False)))
            append('games', game.game_values(batch_id))
            append('game_steam_review_stats', game.review_values(batch_id))
            for field, role in (('developers', 'developer'), ('publishers', 'publisher')):
                for name in dict.fromkeys(game.lists[field]):
                    dictionaries['companies'].add(name)
                    append('game_companies', (game.appid, name, role))
            for field in ('genres', 'categories', 'platforms'):
                for name in dict.fromkeys(game.lists[field]):
                    dictionaries[field].add(name)
                    append('game_' + field, (game.appid, name))
            for name, votes in dict(game.tags).items():
                dictionaries['tags'].add(name)
                append('game_tags', (game.appid, name, votes))
    counts.update({dictionary: len(names) for dictionary, names in dictionaries.items()})
    return {
        'table_counts': dict(counts), 'missing_source_values': dict(missing),
        'price_policy': 'Preserve source price and price_status. Currency is unknown.',
        'missing_value_policy': 'NULL in normalized fields; empty source strings preserved in source_data.',
        'review_policy': 'Total and positive percentage derived from positive and negative counts; percentage is NULL when total is zero.',
        'release_policy': 'Preserve source date; release-status flag is unknown.',
        'tags_policy': 'Preserve names separately from genres; votes are NULL for string-list sources.',
    }


def _load_sql(directory: Path, batch_id: str, source: Path, checksum: str, report: dict, migrate: bool) -> str:
    sql = ["SET standard_conforming_strings=on; SET LOCAL lock_timeout='10s';\n",
           'SELECT pg_advisory_xact_lock(5387203);\n']
    if migrate:
        migration = (ROOT / 'data/003_dataset.sql').read_text(encoding='utf-8')
        sql.extend([migration, '\nINSERT INTO steam_forum.schema_migrations(version, sha256) VALUES '
                    f"('003_dataset', {_literal(hashlib.sha256(migration.encode('utf-8')).hexdigest())});\n"])
    for table, columns in EXPORT_COLUMNS.items():
        stage = 'new_' + table
        sql.append(f'CREATE TEMP TABLE {stage} ({STAGE_TYPES[table]}) ON COMMIT DROP;\n')
        sql.append(_copy_command(stage, columns, directory / f'{table}.csv'))
    # Lock forum writes before checking references; preserve all forum rows.
    sql.append('LOCK TABLE steam_forum.users, steam_forum.sessions, steam_forum.threads, steam_forum.replies, '
               'steam_forum.games, steam_forum.game_steam_review_stats, steam_forum.game_companies, '
               'steam_forum.game_genres, steam_forum.game_categories, steam_forum.game_platforms, '
               'steam_forum.game_tags IN EXCLUSIVE MODE;\n')
    if migrate:
        sql.append('LOCK TABLE steam_forum.game_additional_content IN EXCLUSIVE MODE;\n')
    sql.append('DO $references$ BEGIN\n'
               'IF EXISTS (SELECT 1 FROM steam_forum.threads t WHERE NOT EXISTS '
               '(SELECT 1 FROM new_games n WHERE n.steam_appid=t.steam_appid)) THEN\n'
               "RAISE EXCEPTION 'Replacement would remove games referenced by forum threads';\n"
               'END IF; END $references$;\n')
    sql.append('CREATE TEMP TABLE saved_forum ON COMMIT DROP AS SELECT '
               "'users' AS table_name, to_jsonb(u) AS row_data FROM steam_forum.users u UNION ALL "
               "SELECT 'sessions', to_jsonb(s) FROM steam_forum.sessions s UNION ALL "
               "SELECT 'threads', to_jsonb(t) FROM steam_forum.threads t UNION ALL "
               "SELECT 'replies', to_jsonb(r) FROM steam_forum.replies r;\n")
    sql.append('INSERT INTO steam_forum.import_batches(id, source_file, source_sha256, record_count, quality_report) VALUES '
               f'({_literal(batch_id)}, {_literal(str(source))}, {_literal(checksum)}, '
               f'{report["table_counts"]["games"]}, {_literal(json.dumps(report, ensure_ascii=False))}::jsonb);\n')
    if migrate:
        # Legacy content remains in raw_games.source_data after 003_dataset.
        sql.append('DELETE FROM steam_forum.game_additional_content;\n')
    for table in ('game_companies', 'game_genres', 'game_categories', 'game_platforms', 'game_tags', 'game_steam_review_stats'):
        sql.append(f'DELETE FROM steam_forum.{table};\n')
    sql.append('DELETE FROM steam_forum.games g WHERE NOT EXISTS (SELECT 1 FROM new_games n WHERE n.steam_appid=g.steam_appid);\n')
    game_columns = ', '.join(GAME_COLUMNS)
    updates = ', '.join(f'{column}=EXCLUDED.{column}' for column in GAME_COLUMNS if column != 'steam_appid')
    sql.append(f'INSERT INTO steam_forum.games ({game_columns}) SELECT {game_columns} FROM new_games '
               f'ON CONFLICT (steam_appid) DO UPDATE SET {updates}, updated_at=CURRENT_TIMESTAMP;\n')
    for table in ('game_steam_review_stats', 'raw_games'):
        columns = ', '.join(EXPORT_COLUMNS[table])
        sql.append(f'INSERT INTO steam_forum.{table} ({columns}) SELECT {columns} FROM new_{table};\n')
    for dictionary, relation, key, _ in (*RELATIONS, ('tags', 'game_tags', 'tag_id', ())):
        stage = 'new_' + relation
        sql.append(f'INSERT INTO steam_forum.{dictionary}(name) SELECT DISTINCT name FROM {stage} ORDER BY name '
                   'ON CONFLICT (name) DO NOTHING;\n')
        suffix = ', role' if dictionary == 'companies' else ', vote_count' if dictionary == 'tags' else ''
        values = ', s.role' if dictionary == 'companies' else ', s.vote_count' if dictionary == 'tags' else ''
        sql.append(f'INSERT INTO steam_forum.{relation}(steam_appid, {key}{suffix}) '
                   f'SELECT s.steam_appid, d.id{values} FROM {stage} s JOIN steam_forum.{dictionary} d ON d.name=s.name;\n')
        sql.append(f'DELETE FROM steam_forum.{dictionary} d WHERE NOT EXISTS (SELECT 1 FROM {stage} s WHERE s.name=d.name);\n')
    checks = []
    for table, count in sorted(report['table_counts'].items()):
        where = f' WHERE import_batch_id={_literal(batch_id)}' if table == 'raw_games' else ''
        checks.append(f'({_literal(table)}, (SELECT count(*) FROM steam_forum.{table}{where}), {count})')
    sql.append('DO $verify$ BEGIN\nIF EXISTS (SELECT 1 FROM (VALUES ' + ',\n'.join(checks) +
               ') AS counts(table_name, actual, expected) WHERE actual<>expected) THEN\n'
               "RAISE EXCEPTION 'Replacement row counts differ from the validated source';\n"
               'END IF; END $verify$;\n')
    sql.append('CREATE TEMP TABLE current_forum ON COMMIT DROP AS '
               "SELECT 'users' AS table_name, to_jsonb(u) AS row_data FROM steam_forum.users u UNION ALL "
               "SELECT 'sessions', to_jsonb(s) FROM steam_forum.sessions s UNION ALL "
               "SELECT 'threads', to_jsonb(t) FROM steam_forum.threads t UNION ALL "
               "SELECT 'replies', to_jsonb(r) FROM steam_forum.replies r;\n"
               'DO $forum$ BEGIN IF EXISTS '
               '((SELECT * FROM saved_forum EXCEPT ALL SELECT * FROM current_forum) UNION ALL '
               '(SELECT * FROM current_forum EXCEPT ALL SELECT * FROM saved_forum)) THEN '
               "RAISE EXCEPTION 'Forum records changed during replacement'; "
               'END IF; END $forum$;\n')
    if migrate:
        for version in ('005_schema_cleanup', '006_restore_review_score_description'):
            migration = (ROOT / f'data/{version}.sql').read_text(encoding='utf-8')
            sql.extend([migration, '\nINSERT INTO steam_forum.schema_migrations(version, sha256) VALUES '
                        f'({_literal(version)}, {_literal(hashlib.sha256(migration.encode("utf-8")).hexdigest())});\n'])
    for table in sorted(report['table_counts']):
        sql.append(f'ANALYZE steam_forum.{table};\n')
    return ''.join(sql)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--database', required=True)
    parser.add_argument('--csv', required=True, type=Path)
    parser.add_argument('--backup', required=True, type=Path, help='New PostgreSQL custom-archive path; existing files are refused')
    parser.add_argument('--migrate', action='store_true', help='Apply 003_dataset, 005_schema_cleanup and 006_restore_review_score_description during this replacement; existing migrations are errors')
    args = parser.parse_args()
    if not args.database or any(character not in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-' for character in args.database):
        raise ValueError('--database must be a plain database name')
    source = args.csv.resolve(strict=True)
    backup = args.backup.resolve()
    if backup.exists():
        raise FileExistsError(f'Backup already exists: {backup}')
    batch_id = str(uuid.uuid4())
    checksum = _checksum(source)
    with tempfile.TemporaryDirectory(prefix='steam-replace-') as temporary:
        directory = Path(temporary)
        report = _export(source, directory, batch_id)
        if _checksum(source) != checksum:
            raise ValueError('Source CSV changed during validation')
        print(json.dumps({'database': args.database, 'source_sha256': checksum, **report}, ensure_ascii=False, indent=2), flush=True)
        _backup_database(args.database, backup)
        script = directory / 'replace.sql'
        script.write_text(_load_sql(directory, batch_id, source, checksum, report, args.migrate), encoding='utf-8')
        subprocess.run(['psql', '-X', '-w', '--dbname', args.database, '-v', 'ON_ERROR_STOP=1', '--single-transaction', '--file', str(script)], check=True)
    print(f'Committed batch {batch_id}: {report["table_counts"]["games"]} games in {args.database}.steam_forum.')


if __name__ == '__main__':
    main()
