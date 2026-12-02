# 获奖报表设计笔记

## 让读者决定先查哪里

Marius Helle 的《AstraVale SQL health report》在 2026 年巴塞罗那 Power BI DataViz 总决赛夺冠。作品先给出系统全貌，再用各系统自己的历史基线衡量恶化，并结合设备价值、告警量和指标判断排查优先级。用系统自身作参照，能让本来就偏高和近期才恶化的系统各自显现。[作者的作品说明](https://community.fabric.microsoft.com/discussions/pbi_contestsgallery/world-champion-winner---live-finale-build---astravale-sql-health-report-by-mariu/5373203)

在 `error-triage` 中，两个榜单分别回答「恶化多少」和「多出了多少失败」。样例里的 Media 恶化幅度最大，Checkout 的额外失败数最多。覆盖卡同时显示有当前流量和有完整对照的系统数，方便发现排查范围里的数据缺口。

## 给每页一个需要回答的问题

Leanore 的《What makes LEGO stand?》赢得巴塞罗那预赛第二轮。作者用「建立预期、给出反例、解释结论」组织页面。读者先看到规模增长，再看到小件和基础色的实际占比，最后才读到作者对积木长期价值的解释。每页围绕一个问题，图表提供回答问题所需的证据。[参赛作品及作者解说](https://community.fabric.microsoft.com/discussions/pbi_contestsgallery/world-champ-bcn---round-2---what-makes-lego-stand-/5307234) · [微软获奖公告](https://community.fabric.microsoft.com/blog/community_blog/power-bi-dataviz-world-champs-barcelona--round-2/5272049)

复用模板时，首页适合写问题，后续页给读者筛选和验证的路径。只有在输入数据支持时，才把结论写进标题。故障排查模板把问题依次收窄为「先查谁」和「何时变差」。

## 拆开总量下走势不同的群体

Moody’s 的《Office Vacancies Data Story》获 Information is Beautiful Awards 商业项目金奖。作品比较中央商务区和郊区的空置率变化，并用实际办公面积给总体规模提供参照。适合学习如何选取同一指标和时间段，让群体走势可比。[获奖作品说明](https://www.informationisbeautifulawards.com/showcase/7225-moody-s-office-vacancies-data-story) · [金奖名单](https://www.informationisbeautifulawards.com/news/680-announcing-the-2024-winners)

分群留存模板把入组日期放在行、入组后的周数放在列，让不同组在相同周龄对照。第二页列出每个周龄的实际分母。近期队列的空格表示观察窗口尚未完结或分母为零，已观察却无人活跃的单元格会显示 0%。漏斗模板用同样的口径意识，把上一步人数和入口人数两种分母并列标明。[留存计算说明](https://www.amplitude.com/docs/analytics/charts/retention-analysis/retention-analysis-calculation) · [漏斗阶段说明](https://learn.microsoft.com/power-bi/visuals/power-bi-visualization-funnel-charts)
