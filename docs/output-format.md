# 生成内容与项目结构

[← 返回 README](../README.md)

生成内容同时包含：

- **语义模型**：TMDL 表、列、DAX 度量值、计算列、关系、层级、RLS 角色
- **报表**：PBIR 页面、文本框、卡片、柱状图/条形图、折线图、面积图、饼图/环形图、表格、矩阵、切片器、散点图、仪表、KPI
- **可验证**：PBIR 支持结构检查。检测到可加载的 Power BI Tabular 组件时，也会用它解析 TMDL。
- **跨平台入口**：MCP、CLI、DSH 原生插件

生成后直接用 Power BI Desktop 打开 `.pbip` 即可；需要单文件时在 Desktop 里 `File > Save as` 保存为 `.pbix`，或直接发布到 Fabric。

> 非微软官方项目。PBIP/TMDL/PBIR 均为微软公开格式。

## 项目结构

```text
<Name>.pbip
<Name>.SemanticModel/
  .platform
  definition.pbism
  definition/
    database.tmdl
    model.tmdl
    relationships.tmdl
    tables/*.tmdl
    roles/*.tmdl
<Name>.Report/
  .platform
  definition.pbir
  definition/
    report.json
    version.json
    pages/pages.json
    pages/<pageId>/page.json
    pages/<pageId>/visuals/<visualId>/visual.json
  StaticResources/RegisteredResources/<Theme>.json
```

![生成的 .pbip 项目结构：TMDL 语义模型、PBIR 报表页与视觉对象、主题资源](images/pbip-project-structure.png)

全部是文本文件，适合 Git 版本管理和 Agent 修改。
