# 数据源

[← 返回 README](../README.md)

- `rows`：内联数组（数组或对象），适合中小数据/演示
- `csv`：读取 UTF-8 或带 BOM 的 UTF-16 分隔文本。指定 `header: true` 后按表头匹配模型列，可用 `sourceName` 接入不同的源表头。
- `excel`：读取 `.xlsx/.xlsm`（需要 Python + openpyxl）
- `expression`：原生 Power Query M，适合 SQL/API/大数据
- `mode: "directQuery"`：生成 DirectQuery 分区

内联数据会写进 M 的 `#table(...)`，所以模型是自包含的；大表建议用 `expression` 或 CSV。

各字段的完整定义见 [Model 规格](SPEC.md#model)；接入不同表头的映射写法见 [列映射用法](SPEC.md#直接接入导出列)。
