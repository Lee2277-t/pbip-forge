# 快速开始与最小示例

[← 返回 README](../README.md)

三种接入方式共用同一套 TMDL + PBIR 生成核心。命令行细节见 [CLI 参考](cli.md)，MCP 工具与各平台配置见 [MCP 服务器](mcp.md)。

## 方式一：DSH 原生插件

```bash
dsh plugin --profile web add /path/to/pbip-forge
# 或者：dsh plugin add /path/to/pbip-forge
```

Desktop 应用管自己的 profile，那边用应用内 **Settings → Plugins** 装。
装好后直接对 Agent 说：

> 用 powerbi_create 做一个销售分析报表，数据用这个 CSV，包含……
> 输出到 `C:\work\sales`

Agent 会调用 4 个原生工具：

- `powerbi_create` — 生成项目（不打开窗口）
- `powerbi_help` — 返回完整 spec 参考
- `powerbi_validate` — 校验已有 `.pbip`（不打开窗口）
- `powerbi_open` — 仅在你明确要求时，用 Power BI Desktop 打开（会弹窗）

## 方式二：CLI（所有能跑终端的平台）

```bash
node bin/pbip-forge.mjs build examples/sales-dashboard.json \
  --output "C:\work\sales" --overwrite
```

需要查看时，再单独执行：

```bash
node bin/pbip-forge.mjs open "C:\work\sales\Sales Performance.pbip"
```

常用命令、安装为本地命令和自测见 [CLI 参考](cli.md)。

## 方式三：MCP（Codex / Qoder / Claude Code / Cursor / Windsurf / VS Code / WorkBuddy / DSH）

```bash
node mcp/server.mjs
```

MCP 工具：`powerbi_create`、`powerbi_help`、`powerbi_validate`、`powerbi_open`。各平台配置与客户端列表见 [MCP 服务器](mcp.md)。

## 五个最小可跑示例

每个示例都是一份自包含的 `spec.json`（数据内联，零外部依赖），一条命令即可生成可编辑的 `.pbip` 项目。配置、运行命令和预期产物见各示例目录的说明；带真实产物截图的案例页见 [案例 gallery](https://lee2277-t.github.io/pbip-forge/)。

| 示例 | 场景 | 配置文件 | 预期产物 |
| --- | --- | --- | --- |
| 销售 | 品类营收、营收趋势、客单价 | [`spec.json`](../examples/quickstart/sales/spec.json) · [说明](../examples/quickstart/sales/README.md) | 1 页 · 6 视觉对象 · 2 表 1 关系 3 度量 |
| 财务 | 部门预算 vs 实际、超支差异 | [`spec.json`](../examples/quickstart/finance/spec.json) · [说明](../examples/quickstart/finance/README.md) | 1 页 · 6 视觉对象 · 1 表 4 度量 |
| 库存 | 仓库库存价值、补货预警 | [`spec.json`](../examples/quickstart/inventory/spec.json) · [说明](../examples/quickstart/inventory/README.md) | 1 页 · 6 视觉对象 · 1 表 3 度量 |
| 人力资源 | 在职人数、离职率与部门趋势 | [`spec.json`](../examples/quickstart/hr/spec.json) · [说明](../examples/quickstart/hr/README.md) | 1 页 · 7 视觉对象 · 1 表 3 度量 |
| 项目工时 | 计划 vs 实际、工时差异 | [`spec.json`](../examples/quickstart/project/spec.json) · [说明](../examples/quickstart/project/README.md) | 1 页 · 6 视觉对象 · 1 表 4 度量 |

```powershell
node bin/pbip-forge.mjs build examples/quickstart/sales/spec.json --output out/sales --json
node bin/pbip-forge.mjs build examples/quickstart/hr/spec.json --output out/hr --json
```

五个示例都已实际生成并通过 PBIR 结构校验；本机装有可加载的 Power BI TMDL 组件时还会通过 TMDL 解析。全量索引见 [`examples/quickstart/README.md`](../examples/quickstart/README.md)。

## 最小示例

```json
{
  "name": "Sales Overview",
  "model": {
    "tables": [
      {
        "name": "Sales",
        "columns": [
          { "name": "Date", "type": "date" },
          { "name": "Product", "type": "string" },
          { "name": "Amount", "type": "double", "format": "#,##0" }
        ],
        "rows": [
          ["2024-01-01", "Alpha", 1200],
          ["2024-01-02", "Beta", 1850],
          ["2024-01-03", "Alpha", 990]
        ],
        "measures": [
          { "name": "Total Sales", "expression": "SUM('Sales'[Amount])", "format": "#,##0" }
        ]
      }
    ]
  },
  "pages": [
    {
      "title": "Sales Overview",
      "visuals": [
        {
          "type": "bar",
          "title": "Sales by product",
          "category": "Sales[Product]",
          "values": ["Sales[Total Sales]"]
        }
      ]
    }
  ]
}
```

```bash
node bin/pbip-forge.mjs build spec.json --output ./out
```

完整字段说明：

- 在 Agent 里调用 `powerbi_help`
- 或看 [`docs/SPEC.md`](SPEC.md)
- 可运行示例：[`examples/sales-dashboard.json`](../examples/sales-dashboard.json)
