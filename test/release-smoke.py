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
        extracted = root / 'Fresh folder & 示例'
        archive.extractall(extracted)
    assert set(output.iterdir()) == {zip_path, checksum_path}

    demo_output = extracted / '验收 & Demo'
    source = extracted / 'pbip-forge'
    command = ['node', 'examples/refresh/walkthrough.mjs', '../验收 & Demo']
    demo = subprocess.run(command, cwd=source, capture_output=True, encoding='utf8', timeout=120)
    assert demo.returncode == 0, demo.stdout + demo.stderr
    for name in ['baseline', 'current']:
        assert (demo_output / name / 'build-receipt.json').is_file()
        assert len(list((demo_output / name).rglob('*.pbip'))) == 1
    record = json.loads((demo_output / 'accepted-review.json').read_text(encoding='utf8'))
    replay = json.loads((demo_output / 'replay.json').read_text(encoding='utf8'))
    assert replay['ok'] and replay['reviewReplayed'] and replay['scope'] == 'data-only'
    assert replay['evidence']['reviewSha256'] == record['reviewSha256']
    assert replay['baselinePin']['status'] == replay['candidatePin']['status'] == 'matched'
    delivery = json.loads((demo_output / 'delivery-job.json').read_text(encoding='utf8'))
    assert delivery['reviewSha256'] == record['reviewSha256']
    assert (demo_output / 'accepted-review.md').is_file()
    assert 'numeric-delta-limit' in (demo_output / 'blocked-review.md').read_text(encoding='utf8')
    assert not (demo_output / 'blocked').exists()
    rerun = subprocess.run(command, cwd=source, capture_output=True, encoding='utf8', timeout=120)
    assert rerun.returncode == 1 and 'already exists' in rerun.stderr, rerun.stderr
    assert record == json.loads((demo_output / 'accepted-review.json').read_text(encoding='utf8'))

print('Release packaging smoke passed: seven starter projects, valid SHA-256, collision handling, and the extracted walkthrough.')
