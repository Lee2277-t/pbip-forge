# Build a GitHub release

Use a committed checkout with Node.js, Git, and Python 3. The release version comes from `package.json`.

```text
npm test
npm pack --dry-run
python test/release-smoke.py
python tools/build-release.py --output dist
```

The builder reads the source tree from `HEAD` and generates the starter reports from the committed synthetic fixtures. It verifies their delivery receipts and writes `pbip-forge-v<version>.zip` with a SHA-256 sidecar. Use a new output location if either target file already exists. If writing the pair fails, the builder removes only the output files created by that attempt. The archive includes the AGPL-3.0-only license and the source for its built-in samples.

Extract the ZIP into a new directory and run the source tests there. On Windows, install the pinned [standalone TMDL serializer](SPEC.md#独立-tmdl-校验) and set `PBIP_FORGE_TMDL_DIR` before the strict run. Check `--version`, the MCP handshake, and the reports in `Starter Reports`. The Windows strict CI job enforces model and binding checks. Rendering and DAX query results require a loaded model.

Use the source commit as the target of `v<version>`. The [GitHub Release](https://github.com/Lee2277-t/pbip-forge/releases) can carry the ZIP and its checksum. Use the version entry in [CHANGELOG.md](../CHANGELOG.md) for the release notes.
