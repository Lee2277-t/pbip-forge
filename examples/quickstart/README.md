# 五个最小可跑示例

每个示例都是一份自包含的 `spec.json`（数据内联，零外部依赖），一条命令即可生成可编辑的 `.pbip` 项目。在仓库根目录执行：

| 示例 | 场景 | 运行命令 | 预期产物 |
| --- | --- | --- | --- |
| [销售](sales/README.md) | 品类营收、营收趋势、客单价 | `node bin/pbip-forge.mjs build examples/quickstart/sales/spec.json --output out/sales --json` | 1 页 · 6 视觉对象 · 2 表 1 关系 3 度量 |
| [财务](finance/README.md) | 部门预算 vs 实际、超支差异 | `node bin/pbip-forge.mjs build examples/quickstart/finance/spec.json --output out/finance --json` | 1 页 · 6 视觉对象 · 1 表 4 度量 |
| [库存](inventory/README.md) | 仓库库存价值、补货预警 | `node bin/pbip-forge.mjs build examples/quickstart/inventory/spec.json --output out/inventory --json` | 1 页 · 6 视觉对象 · 1 表 3 度量 |
| [人力资源](hr/README.md) | 在职人数、离职率与部门趋势 | `node bin/pbip-forge.mjs build examples/quickstart/hr/spec.json --output out/hr --json` | 1 页 · 7 视觉对象 · 1 表 3 度量 |
| [项目工时](project/README.md) | 计划 vs 实际工时、项目差异 | `node bin/pbip-forge.mjs build examples/quickstart/project/spec.json --output out/project --json` | 1 页 · 6 视觉对象 · 1 表 4 度量 |

五个示例都已用 `node bin/pbip-forge.mjs build` 实际生成并通过 PBIR 结构校验；本机装有可加载的 Power BI TMDL 组件时还会通过 TMDL 解析（`validation.tmdl.status: passed`）。用 Power BI Desktop 打开输出目录里的 `Quickstart *.pbip` 即可查看。带真实产物截图的案例页见 [案例 gallery](https://lee2277-t.github.io/pbip-forge/)。
