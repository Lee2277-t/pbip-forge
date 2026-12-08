# 知乎发布稿 — PBIP Forge 1.3.0

> 状态：草稿，未发布。发布前替换为最终 release 链接，并确认 gallery 可访问。
> 建议发在「Power BI」「数据分析」「开源」相关话题，文章与回答二选一，不要同日重复投递。

## 标题选项

1. **把 Power BI 工程变成可版本化的文本：PBIP Forge 1.3.0 与 5 个可运行示例**
2. **从一份 spec.json 生成可编辑的 .pbip：一个开源 TMDL/PBIR 生成器的边界与实践**
3. **Power BI 交付工程化：一条命令生成 TMDL 模型和 PBIR 报表，再用五个案例验收**

推荐标题 1。它点明了“文本化/可版本化”的价值，也没有暗示能替代 Power BI 完成渲染和发布。

## 正文

Power BI 从 `.pbix` 走向 PBIP 之后，报表终于不只是二进制文件：语义模型是 TMDL，报表定义是 PBIR，二者都是可读、可 diff、可进 Git 的文本。但实际做项目时，仍然有一个重复劳动：新建工程、搭表、写度量、摆视觉对象、检查字段绑定，很多步骤在每次交付里重来一遍。

我维护一个 MIT 协议的开源小工具 **PBIP Forge**，它把这件事收敛成一份 JSON 契约：写 `spec.json`，用一条命令生成可编辑的 `.pbip` 工程。它直接写 Power BI Desktop 能读取的文件，不驱动 Desktop UI，也不是把文件压成 `.pbix` 的脚本。

一个最小片段：

```json
{
  "name": "Quickstart HR",
  "model": {
    "tables": [
      {
        "name": "HR",
        "columns": [
          { "name": "Month", "type": "date" },
          { "name": "Department", "type": "string" },
          { "name": "ActiveHeadcount", "type": "int64" },
          { "name": "AverageHeadcount", "type": "int64" },
          { "name": "Separations", "type": "int64" }
        ],
        "measures": [
          { "name": "Headcount", "expression": "SUM('HR'[ActiveHeadcount])" },
          { "name": "Separations", "expression": "SUM('HR'[Separations])" },
          { "name": "Attrition Rate", "expression": "DIVIDE([Separations], SUM('HR'[AverageHeadcount]))", "format": "0.0%" }
        ]
      }
    ]
  },
  "pages": [
    {
      "title": "People overview",
      "visuals": [
        { "type": "card", "title": "Headcount", "values": ["HR[Headcount]"] }
      ]
    }
  ]
}
```

生成命令：

```bash
node bin/pbip-forge.mjs build examples/quickstart/hr/spec.json --output out/hr --json
```

输出包括：

- `Quickstart HR.pbip`：工程入口
- `Quickstart HR.SemanticModel/`：TMDL 表、度量、关系
- `Quickstart HR.Report/`：PBIR 页面与原生视觉对象

命令返回 JSON，里面有表、列、度量、页面、视觉对象的计数，以及 `validation.tmdl.status`。在本机安装了可加载的 Microsoft.AnalysisServices 序列化器时，会用引擎解析生成的 TMDL，本次验收结果是 `passed`。没有安装校验组件时，状态是 `skipped`，不会假装通过。

### 1.3.0 的五个案例

这次更新把示例从 3 个扩展到 5 个，并新增了一个静态案例页。五个示例都是自包含的 `spec.json`，数据内联，不需要外部文件：

| 案例 | 回答的问题 | 规模 |
| --- | --- | --- |
| 销售 Sales | 品类营收、营收趋势、客单价 | 2 表、1 关系、3 度量 |
| 财务 Finance | 部门预算 vs 实际、超支差异 | 1 表、4 度量 |
| 库存 Inventory | 仓库库存价值、补货预警 | 1 表、3 度量 |
| 人力资源 HR | 月末在职人数、离职率、部门趋势 | 1 表、3 度量 |
| 项目工时 Project | 计划 vs 实际工时、项目差异 | 1 表、4 度量 |

案例页里每张卡都有：业务问题、`spec.json` 关键片段、可复制命令，以及一次真实 build 的产物截图（目录树、TMDL 校验回执和构建摘要）。截图是实际输出，不是画的仪表板效果图。

- 案例 Gallery：https://lee2277-t.github.io/pbip-forge/
- 仓库与 README：https://github.com/Lee2277-t/pbip-forge
- v1.3.0 Release：https://github.com/Lee2277-t/pbip-forge/releases/tag/v1.3.0

### 它适合什么，不适合什么

**适合：**

- 需要把报表工程放进 Git，按版本 review 模型和报表定义；
- 想用一个可检查的 JSON 契约生成项目骨架，再在 Desktop 里做视觉微调；
- 在 CI 或交付流程里检查字段绑定、关系端点、页面几何和 TMDL 是否可解析；
- 需要把“生成”和“渲染/发布”分开：生成是 headless 的，渲染和刷新仍由 Power BI 完成。

**不适合：**

- 把它当成 Power BI 的替代品。它不渲染图表，不刷新数据源，不发布到 Fabric。要查看结果、另存为 `.pbix` 或配置计划刷新，仍然需要本机 Power BI Desktop 或 Fabric。
- 要求像素级还原某个模板。视觉对象 schema 覆盖常见原生图表和布局，不是完整的格式属性编辑器。
- 没有 Power BI 环境、只想直接得到最终可交互报表的场景。

如果用于版本化交付，比较实际的做法是：用 Forge 生成工程和交付回执，在 Desktop 里做一次人工验收，再把通过验收的目录作为基线；下一次更新用 `compare-output` 对比数据、模型和报表的变化，而不是直接覆盖旧目录。

### 这次更新还有什么

- 新增 `site/` 静态案例页和 GitHub Pages 自动部署；
- 新增 `examples/quickstart/hr/` 与 `examples/quickstart/project/`；
- README 中英文示例表和案例页入口同步到 5 个示例；
- 版本号升到 1.3.0，CHANGELOG 记录本次 gallery、示例和社区素材。

项目是 MIT 协议，没有付费版本。欢迎在 GitHub Issues 里提具体的 spec、命令输出和预期结果，尤其欢迎“哪个业务场景应该补成第六个示例”和“交付前还应该检查什么”这两类反馈。

## 知乎发布注意事项

- **标注作者身份**：开头或文末说明“我是该项目维护者”，避免被理解为第三方推荐。
- **不要标题党**：不要写“一键替代 Power BI”“零门槛生成任何报表”。标题和正文都要保留“生成器，需 Desktop/Fabric 完成渲染与发布”的边界。
- **外链集中放**：Gallery、GitHub、Release 放在案例段之后，正文不要反复插入同一链接；确认三个地址都返回 200。
- **代码可复制**：发布前在知乎编辑器里检查代码块缩进和反引号，尤其是 JSON 的双引号没有被智能标点替换。
- **图文对应**：如果插入 gallery 截图，注明“真实 build 产物截图”，不要标注成 Power BI 渲染效果。
- **不重复投放**：同一篇内容不要当天在多个 Power BI/数据话题下重复发；回答和文章二选一，后续更新用修订说明。
- **版本信息写清楚**：标题和正文使用 1.3.0；如果 release 还未发布，先不要发，等 tag 和 Pages 都可访问后再发。
- **评论区预期**：准备好回答“和 pbi-tools / Tabular Editor / DAX Studio 有什么区别”“为什么不直接写 TMDL”“能不能生成 .pbix”这三个问题。答案应围绕“JSON 契约 + headless 生成 + 交付校验”，不要贬低其他工具。
