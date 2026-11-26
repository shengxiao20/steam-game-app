"""Back up the forum and import source review excerpts in one transaction."""

import argparse
import csv
import hashlib
import json
import subprocess
import tempfile
import uuid
from pathlib import Path

from .import_games import ROOT, _copy_command, _literal
from .import_support import _backup_database, _checksum
from .review_dataset import read_records

_COLUMNS = ('import_batch_id', 'record_number', 'steam_appid', 'source_data', 'review_text')
_PROTECTED = ('games', 'game_steam_review_stats', 'users', 'sessions', 'threads', 'replies',
              'import_batches', 'game_source_reviews')


def _export(source: Path, path: Path, batch_id: str) -> dict:
    report = {'dataset_kind': 'source_reviews', 'record_count': 0, 'text_count': 0, 'missing_text_count': 0}
    with path.open('w', encoding='utf-8', newline='') as handle:
        writer = csv.writer(handle)
        writer.writerow(_COLUMNS)
        for record in read_records(source):
            writer.writerow((batch_id, record.number, record.steam_appid,
                             json.dumps(record.raw, ensure_ascii=False), record.text))
            report['record_count'] += 1
            report['text_count'] += record.text is not None
            report['missing_text_count'] += record.text is None
    return report


def _snapshot_sql(batch_id: str, exclude_new: bool) -> str:
    return '\nUNION ALL\n'.join(
        f"SELECT {_literal(table)} AS table_name, to_jsonb(t) AS row_data FROM steam_forum.{table} t"
        + (f' WHERE {"id" if table == "import_batches" else "import_batch_id"}<>{_literal(batch_id)}::uuid'
           if exclude_new and table in ('import_batches', 'game_source_reviews') else '')
        for table in _PROTECTED
    )


def _load_sql(path: Path, batch_id: str, source: Path, checksum: str, report: dict, migrate: bool) -> str:
    sql = ["SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='5min';",
           'SELECT pg_advisory_xact_lock(5387203);']
    if migrate:
        migration = (ROOT / 'data/004_source_reviews.sql').read_text(encoding='utf-8')
        sql.extend([migration, f"INSERT INTO steam_forum.schema_migrations(version,sha256) VALUES ('004_source_reviews',{_literal(hashlib.sha256(migration.encode()).hexdigest())});"])
    sql.extend([
        'LOCK TABLE ' + ', '.join('steam_forum.' + table for table in _PROTECTED) + ' IN SHARE ROW EXCLUSIVE MODE;',
        'CREATE TEMP TABLE before_reviews_import ON COMMIT DROP AS ' + _snapshot_sql(batch_id, False) + ';',
        'CREATE TEMP TABLE stage_reviews (import_batch_id uuid, record_number integer, steam_appid integer, source_data jsonb, review_text text) ON COMMIT DROP;',
        _copy_command('stage_reviews', _COLUMNS, path),
        f"""DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM steam_forum.import_batches WHERE source_sha256={_literal(checksum)} AND quality_report->>'dataset_kind'='source_reviews') THEN
            RAISE EXCEPTION 'Review source has already been imported';
          END IF;
          IF EXISTS (SELECT 1 FROM stage_reviews s LEFT JOIN steam_forum.games g USING(steam_appid) WHERE g.steam_appid IS NULL) THEN
            RAISE EXCEPTION 'Review source references games outside the catalogue';
          END IF;
        END $$;""",
        f"INSERT INTO steam_forum.import_batches(id,source_file,source_sha256,record_count,quality_report,imported_at) VALUES ({_literal(batch_id)}::uuid,{_literal(source.name)},{_literal(checksum)},{report['record_count']},{_literal(json.dumps(report))}::jsonb,clock_timestamp());",
        'INSERT INTO steam_forum.game_source_reviews SELECT * FROM stage_reviews;',
        'CREATE TEMP TABLE after_reviews_import ON COMMIT DROP AS ' + _snapshot_sql(batch_id, True) + ';',
        f"""DO $$ BEGIN
          IF (SELECT count(*) FROM steam_forum.game_source_reviews WHERE import_batch_id={_literal(batch_id)}::uuid)<>{report['record_count']} THEN
            RAISE EXCEPTION 'Review import count mismatch';
          END IF;
          IF EXISTS ((SELECT * FROM before_reviews_import EXCEPT ALL SELECT * FROM after_reviews_import)
            UNION ALL (SELECT * FROM after_reviews_import EXCEPT ALL SELECT * FROM before_reviews_import)) THEN
            RAISE EXCEPTION 'Existing catalogue, reviews or forum content changed';
          END IF;
        END $$;""",
        'ANALYZE steam_forum.game_source_reviews;',
    ])
    return '\n'.join(sql)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--database', required=True)
    parser.add_argument('--csv', required=True, type=Path)
    parser.add_argument('--backup', required=True, type=Path)
    parser.add_argument('--migrate', action='store_true')
    args = parser.parse_args()
    if not args.database.replace('_', '').isalnum() or not args.database[0].isalpha():
        raise ValueError('Use a database name, with connection details supplied through PG environment variables')
    source = args.csv.resolve()
    backup = args.backup.resolve()
    if backup.exists():
        raise FileExistsError(f'Backup already exists: {backup}')
    backup.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    batch_id = str(uuid.uuid4())
    checksum = _checksum(source)
    with tempfile.TemporaryDirectory(prefix='steam-review-import-') as temporary:
        directory = Path(temporary)
        report = _export(source, directory / 'reviews.csv', batch_id)
        if _checksum(source) != checksum:
            raise ValueError('Source changed during review validation')
        print(json.dumps({'database': args.database, 'source_sha256': checksum, **report}, indent=2), flush=True)
        _backup_database(args.database, backup)
        script = directory / 'import.sql'
        script.write_text(_load_sql(directory / 'reviews.csv', batch_id, source, checksum, report, args.migrate), encoding='utf-8')
        subprocess.run(['psql', '-X', '-w', '--dbname', args.database, '-v', 'ON_ERROR_STOP=1',
                        '--single-transaction', '--file', str(script)], check=True)
    print(f'Committed review batch {batch_id}: {report["record_count"]} records in {args.database}.steam_forum.')


if __name__ == '__main__':
    main()
