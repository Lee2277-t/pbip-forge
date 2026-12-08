# CLI 参考

[← 返回 README](../README.md)

所有能跑终端的平台都可以用 CLI。完整命令参考见 `node bin/pbip-forge.mjs help`。批量、留存与交付校验类命令分别见 [内置报表模板](templates.md) 和 [交付校验](delivery-review.md)。

## 生成与查看

```bash
node bin/pbip-forge.mjs build examples/sales-dashboard.json \
  --output "C:\work\sales" --overwrite
```

需要查看时，再单独执行：

```bash
node bin/pbip-forge.mjs open "C:\work\sales\Sales Performance.pbip"
```

## 常用命令

```bash
node bin/pbip-forge.mjs help
node bin/pbip-forge.mjs validate "C:\work\sales\Sales Performance.pbip"
node bin/pbip-forge.mjs config codex
node bin/pbip-forge.mjs install --target "C:\tools\pbip-forge"
```

## 无窗口（headless）

生成和校验**全程不启动 Power BI Desktop，不弹任何窗口**：

- `powerbi_create` 只写 TMDL/PBIR 文件并做文件级校验
- `powerbi_validate` 只读取文件做结构/TMDL 校验
- `--headless` 是默认行为；即使传了 `--open` 也会被 `--headless` 覆盖

只有显式调用 `powerbi_open`（或 CLI `pbip-forge open`）才会打开可见的 Power BI 窗口。

## 安装为本地命令

```bash
node bin/pbip-forge.mjs install --target "C:\tools\pbip-forge"
```

会复制运行时文件，并生成 `pbip-forge.cmd` / `pbip-forge.sh`。之后任何 Agent 都可以调用：

```bash
C:\tools\pbip-forge\pbip-forge.cmd build spec.json --output C:\work\sales
```

## 自测

```bash
npm test
```

在临时目录生成和检查工程，覆盖批量预检、字段绑定、留存汇总、回执和版本复核。基础测试离线运行。Windows 可以安装独立 TMDL 序列化组件并启用严格测试。 [严格校验](SPEC.md#独立-tmdl-校验)
