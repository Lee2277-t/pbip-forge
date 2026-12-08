# PBIP Forge

[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![CI](https://github.com/Lee2277-t/pbip-forge/actions/workflows/ci.yml/badge.svg)](https://github.com/Lee2277-t/pbip-forge/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Lee2277-t/pbip-forge)](https://github.com/Lee2277-t/pbip-forge/releases/latest)

**从 CSV 生成可编辑的 Power BI 项目（`.pbip`），并在每次交付前检查数据、模型和报表的变化。**

**[案例 gallery](https://lee2277-t.github.io/pbip-forge/) — 5 个实跑示例与真实产物截图。**

[GitHub Releases](https://github.com/Lee2277-t/pbip-forge/releases) · [English](README.en.md) · [Codex 安装](platforms/codex.md) · [DSH 安装](platforms/dsh.md)

## 是什么

PBIP Forge 直接写出 Power BI Desktop 能读取的文本工程：TMDL 语义模型（表、列、DAX 度量值、关系、层级、RLS）与 PBIR 报表（页面、视觉对象、主题）。生成与校验全程无窗口，只有显式打开时才会启动 Desktop。

- **三种入口，一个核心**：DSH 原生插件、CLI、MCP。
- **先检查再写盘**：字段绑定、关系类型、视觉对象角色、页面坐标。
- **交付前可复核**：回执、数据范围、业务键与数值变化，以及可分享的 Markdown 报告。

## 30 秒上手

**[下载销售仪表板示例 ZIP](https://github.com/Lee2277-t/pbip-forge/releases/download/demo-v1/pbip-forge-sales-sample.zip)** · [示例说明](https://github.com/Lee2277-t/pbip-forge/releases/tag/demo-v1)

解压整个示例包，在 Power BI Desktop 中打开 `Sales Performance.pbip`。示例有两页报表、九个视觉对象，销售数据已经内嵌。图中是用同一份示例数据绘制的月度营收预览。

![示例销售数据的月度营收预览](docs/sales-sample-preview.png)

要自行生成同一个工程，在仓库根目录用 Node.js 20 或更新版本运行以下命令。

```powershell
node bin/pbip-forge.mjs build examples/sales-dashboard.json --output sample-out
```

生成后直接用 Power BI Desktop 打开 `.pbip` 即可；需要单文件时在 Desktop 里 `File > Save as` 保存为 `.pbix`，或直接发布到 Fabric。

## 三个入口

| 入口 | 适合 | 开始方式 |
| --- | --- | --- |
| DSH 原生插件 | 在 Agent 里生成和校验 | `dsh plugin --profile web add /path/to/pbip-forge` |
| CLI | 任意终端、脚本与 CI | `node bin/pbip-forge.mjs build ... --json` |
| MCP | Codex / Qoder / Claude Code / Cursor / Windsurf / VS Code / WorkBuddy | `node mcp/server.mjs` |

DSH 工具：`powerbi_create`、`powerbi_help`、`powerbi_validate`、`powerbi_open`。只有 `powerbi_open`（或 CLI `open`）会打开可见窗口。三条路径的完整步骤见 [快速开始](docs/quickstart.md)。

## 两条常用命令

```powershell
node bin/pbip-forge.mjs build examples/quickstart/sales/spec.json --output out/sales --json
node bin/pbip-forge.mjs validate "out/sales/Quickstart Sales.pbip"
```

更多命令、安装为本地命令和 `npm test` 自测见 [CLI 参考](docs/cli.md)。

## 文档索引

| 文档 | 内容 |
| --- | --- |
| [快速开始与最小示例](docs/quickstart.md) | 三种接入方式、五个最小示例、最小 spec |
| [CLI 参考](docs/cli.md) | 生成/校验/打开、安装、自测、无窗口 |
| [MCP 与平台配置](docs/mcp.md) | MCP 工具与各客户端配置 |
| [内置报表模板](docs/templates.md) | 七套模板、批量生成、事件留存 |
| [数据源](docs/data-sources.md) | 内联数据、CSV、Excel、Power Query M、DirectQuery |
| [支持的视觉对象](docs/visuals.md) | 类型表与 `visualType` + `roles` 逃生口 |
| [生成内容与项目结构](docs/output-format.md) | TMDL/PBIR 产物与目录树 |
| [交付校验](docs/delivery-review.md) | 回执、复验、版本对比、多期验收 |
| [验证与限制](docs/verification.md) | 已验证范围、校验流程、限制 |
| [完整规格](docs/SPEC.md) | 全部字段、CLI 与 MCP 参考 |
| [交付校验示例](docs/WORKFLOW-VERIFICATION.md) | 验收用例与可复现样例 |
| [发布流程](docs/RELEASING.md) | 发布资产 |
| [设计参考](docs/report-design-references.md) | 模板叙事与获奖作品笔记 |

## 许可

MIT。见 [`LICENSE`](LICENSE)。

> 非微软官方项目。PBIP/TMDL/PBIR 均为微软公开格式。

**完整英文版：[`README.en.md`](README.en.md)。**
