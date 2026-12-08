# MCP 服务器与平台配置

[← 返回 README](../README.md)

```bash
node mcp/server.mjs
```

MCP 工具：`powerbi_create`、`powerbi_help`、`powerbi_validate`、`powerbi_open`。

各平台配置见 [`platforms/`](../platforms/)：

| 平台 | 配置 |
|---|---|
| Codex CLI | [`platforms/codex.md`](../platforms/codex.md) |
| Qoder | [`platforms/qoder.md`](../platforms/qoder.md) |
| Claude Code | [`platforms/claude-code.md`](../platforms/claude-code.md) |
| Cursor | [`platforms/cursor.md`](../platforms/cursor.md) |
| Windsurf | [`platforms/windsurf.md`](../platforms/windsurf.md) |
| VS Code / Copilot | [`platforms/vscode.md`](../platforms/vscode.md) |
| WorkBuddy | [`platforms/workbuddy.md`](../platforms/workbuddy.md) |
| 其他 MCP 客户端 | [`platforms/generic.md`](../platforms/generic.md) |

没有 MCP 的 Agent 也能用：让它读取 [`AGENTS.md`](../AGENTS.md) 并调用 CLI。CLI 的完整命令见 [CLI 参考](cli.md)；三种接入方式的对照见 [快速开始](quickstart.md)。
