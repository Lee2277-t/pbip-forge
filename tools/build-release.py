"""Build a GitHub Release asset from the committed source and synthetic fixtures."""

import argparse
import hashlib
import json
import shutil
import subprocess
import tempfile
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parents[1]
START = '''# PBIP Forge Starter Reports

`Starter Reports` contains seven editable `.pbip` examples with synthetic data.
Extract the entire archive and open a `.pbip` in Power BI Desktop on Windows.

The `pbip-forge` folder contains the CLI, MCP server, DSH plugin, and fixture source.
From that folder, use Node.js 20 or later to generate or verify a project.

```text
node bin/pbip-forge.mjs templates --json
node bin/pbip-forge.mjs batch examples/sales-template-batch.json --dry-run --json
node bin/pbip-forge.mjs verify-output "../Starter Reports/sales-executive" --json
```

示例均使用合成数据。解压整个压缩包后，可在 Windows Power BI Desktop 中打开报表。
工具安装和严格校验的步骤见 [README](pbip-forge/README.md)。
'''


def run(command, cwd):
    return subprocess.run(list(map(str, command)), cwd=cwd, check=True, capture_output=True, timeout=120).stdout


def write_entry(archive, name, data, mode=0o100644):
    info = ZipInfo(name)
    info.create_system = 3
    info.external_attr = mode << 16
    archive.writestr(info, data, compress_type=ZIP_DEFLATED)


def main():
    flags = argparse.ArgumentParser(description=__doc__)
    flags.add_argument('--output', type=Path, required=True)
    output = flags.parse_args().output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='pbip-release-', dir=output) as scratch:
        folder = Path(scratch)
        snapshot = folder / 'source.zip'
        snapshot.write_bytes(run(['git', 'archive', '--format=zip', 'HEAD'], ROOT))
        source = folder / 'pbip-forge'
        with ZipFile(snapshot) as archive:
            archive.extractall(source)
            entries = [entry for entry in archive.infolist() if not entry.is_dir()]
        package = json.loads((source / 'package.json').read_text(encoding='utf8'))
        cli = source / 'bin/pbip-forge.mjs'
        templates = json.loads(run(['node', cli, 'templates', '--json'], source))
        demos = folder / 'Starter Reports'
        for template in templates:
            report = demos / template['id']
            run(['node', cli, 'batch', template['input']['batchExample'], '--output', report, '--no-validate', '--json'], source)
            run(['node', cli, 'verify-output', report, '--json'], source)
        archive_name = f"pbip-forge-v{package['version']}.zip"
        candidate = folder / archive_name
        with ZipFile(candidate, 'w') as archive:
            write_entry(archive, 'START-HERE.md', START.encode('utf8'))
            for entry in sorted(entries, key=lambda item: item.filename):
                write_entry(archive, f'pbip-forge/{entry.filename}', (source / entry.filename).read_bytes(), entry.external_attr >> 16)
            for file in sorted(demos.rglob('*')):
                if file.is_file():
                    write_entry(archive, file.relative_to(folder).as_posix(), file.read_bytes())
        with ZipFile(candidate) as archive:
            if archive.testzip() is not None:
                raise RuntimeError('Release ZIP failed its integrity test')
        digest = hashlib.sha256(candidate.read_bytes()).hexdigest()
        with (output / archive_name).open('xb') as destination, candidate.open('rb') as data:
            shutil.copyfileobj(data, destination)
        with (output / f'{archive_name}.sha256').open('x', encoding='utf8', newline='\n') as checksum:
            checksum.write(f'{digest}  {archive_name}\n')
        print(output / archive_name)
        print(f'{len(templates)} starter reports verified, SHA-256 {digest}')


if __name__ == '__main__':
    main()
