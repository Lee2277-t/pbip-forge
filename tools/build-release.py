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

Try the complete delivery walkthrough from the same folder.

```text
node examples/refresh/walkthrough.mjs ../refresh-demo
```

It writes the baseline and updated sales reports, the accepted review and replay evidence,
and a review showing how a stricter revenue limit blocks delivery.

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


def publish_assets(sources, targets):
    created = []
    complete = False
    try:
        for source, target in zip(sources, targets):
            with source.open('rb') as data, target.open('xb') as destination:
                created.append(target)
                shutil.copyfileobj(data, destination)
        complete = True
    finally:
        if not complete:
            for target in reversed(created):
                target.unlink(missing_ok=True)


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
        archive_name = f"pbip-forge-v{package['version']}.zip"
        checksum_name = f'{archive_name}.sha256'
        targets = [output / archive_name, output / checksum_name]
        for target in targets:
            if target.exists() or target.is_symlink():
                flags.exit(1, f'Output already exists: {target}. Choose a new directory.\n')
        cli = source / 'bin/pbip-forge.mjs'
        templates = json.loads(run(['node', cli, 'templates', '--json'], source))
        demos = folder / 'Starter Reports'
        for template in templates:
            report = demos / template['id']
            run(['node', cli, 'batch', template['input']['batchExample'], '--output', report, '--no-validate', '--json'], source)
            run(['node', cli, 'verify-output', report, '--json'], source)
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
        checksum = folder / checksum_name
        checksum.write_bytes(f'{digest}  {archive_name}\n'.encode('utf8'))
        try:
            publish_assets([candidate, checksum], targets)
        except FileExistsError as error:
            flags.exit(1, f'Output already exists: {error.filename}. Choose a new directory.\n')
        print(output / archive_name)
        print(f'{len(templates)} starter reports verified, SHA-256 {digest}')


if __name__ == '__main__':
    main()
