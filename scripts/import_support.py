"""Shared source verification and PostgreSQL archive creation."""

import hashlib
import subprocess
from pathlib import Path


def _checksum(source: Path) -> str:
    digest = hashlib.sha256()
    with source.open('rb') as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def _backup_database(database: str, backup: Path) -> None:
    with backup.open('xb') as handle:
        backup.chmod(0o600)
        subprocess.run(['pg_dump', '-w', '--dbname', database, '--schema', 'steam_forum',
                        '--extension', 'pg_trgm', '--format', 'custom'], stdout=handle, check=True)
    subprocess.run(['pg_restore', '--list', str(backup)], stdout=subprocess.DEVNULL, check=True)
    print(f'Backup created and archive inspected: {backup}', flush=True)
