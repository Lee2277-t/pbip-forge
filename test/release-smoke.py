"""Check release packaging and its output collision handling from a committed checkout."""

import hashlib
import json
import subprocess
import sys
import tempfile
from pathlib import Path
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[1]
PACKAGE = json.loads(subprocess.check_output(['git', 'show', 'HEAD:package.json'], cwd=ROOT))
NAME = f"pbip-forge-v{PACKAGE['version']}.zip"


def build(output):
    return subprocess.run([sys.executable, str(ROOT / 'tools/build-release.py'), '--output', str(output)],
                          cwd=ROOT, capture_output=True, timeout=120)


with tempfile.TemporaryDirectory(prefix='pbip-release-test-') as scratch:
    root = Path(scratch)
    blocked = root / 'blocked'
    blocked.mkdir()
    existing = blocked / f'{NAME}.sha256'
    existing.write_bytes(b'previous checksum')
    result = build(blocked)
    assert result.returncode == 1 and b'Output already exists' in result.stderr, result.stderr
    assert existing.read_bytes() == b'previous checksum'
    assert list(blocked.iterdir()) == [existing]

    output = root / 'ready'
    result = build(output)
    assert result.returncode == 0, result.stderr
    zip_path = output / NAME
    checksum_path = output / f'{NAME}.sha256'
    checksum = hashlib.sha256(zip_path.read_bytes()).hexdigest()
    assert checksum_path.read_bytes() == f'{checksum}  {NAME}\n'.encode('utf8')
    with ZipFile(zip_path) as archive:
        assert archive.testzip() is None
        assert 'pbip-forge/LICENSE' in archive.namelist()
        assert len([file for file in archive.namelist()
                    if file.startswith('Starter Reports/') and file.endswith('.pbip')]) == 7
    assert set(output.iterdir()) == {zip_path, checksum_path}

print('Release packaging smoke passed: seven starter projects, valid SHA-256, no partial output on collision.')
