# 支持的视觉对象

[← 返回 README](../README.md)

| `type` | PBIR visualType | 默认字段 |
|---|---|---|
| `bar` / `column` | barChart / columnChart | `category` → Category，`values` → Y |
| `line` / `area` | lineChart / areaChart | `category` → Category，`values` → Y |
| `pie` / `donut` | pieChart / donutChart | `category` → Category，`values` → Y |
| `card` | cardVisual | `values` → Data |
| `table` | tableEx | `values` → Values |
| `matrix` | pivotTable | `rows` / `columns` / `values` |
| `slicer` | slicer | `field` 或 `values` → Values |
| `scatter` | scatterChart | `xField` / `yField` / `series` / `size` |
| `gauge` | gauge | `values` / `min` / `max` / `target` |
| `kpi` | kpi | `values` / `trend` / `goal` |
| `textbox` | textbox | `text` 或 `runs` |

任意 PBIR 视觉对象都可以用 `visualType` + `roles` 直接指定：

```json
{
  "visualType": "funnel",
  "roles": {
    "Category": ["Sales[Stage]"],
    "Y": ["Sales[Total Sales]"]
  }
}
```

完整字段与格式选项见 [Visual 规格](SPEC.md#visual)。
