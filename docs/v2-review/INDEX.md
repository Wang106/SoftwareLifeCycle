# SoftwareLifeCycle V2 文档与交付索引

更新于 2026-12-30。以 main 中的实现和已合并 PR 为准。设计、代码合并、环境部署和业务验收分别记录。本索引随开发包维护，未建立聊天或文件库自动镜像。

## 需求和评审

| 阶段 | 入口 | 使用说明 |
|---|---|---|
| A01 | 初稿已被 A02 修订 | 不再沿用单硬件、强制 SSR 等早期假设 |
| A02 | [需求评审稿](README.md) · [离线原型](SWLC_A02_Prototype.html) | 原型使用示例数据，不能作为真实审批记录 |
| A03 | [交互评审](A03-interaction-review.md) | 已识别的风险与待验收项 |
| A04 | [发布审批](SWLC_A04_Release_Review.md) | 区分测试、受控及交付 |
| A05 | [数据库评估](SWLC_A05_Database_Review.md) | 历史设计依据，实际迁移以当前代码为准 |
| A06 | [离线部署公开版](SWLC_A06_Offline_Deployment.md) | 省略内部容量、网络及人员配置 |
| A07 | [批次及验收](SWLC_A07_Development_Plan.md) | 含十二个批次与八组跨模块回归 |

## 实施记录

| 批次 | 实现证据 | 尚需验证或补充 |
|---|---|---|
| B01 | [#288](https://github.com/Wang106/SoftwareLifeCycle/pull/288) 导航分组与历史深链 | 三种指定视口的视觉验收 |
| B02.1 | [#289](https://github.com/Wang106/SoftwareLifeCycle/pull/289) 五张关系表 | 带历史数据副本升级 |
| B02.2 | [#290](https://github.com/Wang106/SoftwareLifeCycle/pull/290) 按项目范围读取硬件 | 真实身份与内网试点 |
| B02.3 首包 | [项目硬件页](../../frontend/app/projects/%5Bid%5D/hardware/page.tsx) | 只读。新增、编辑及授权写入仍待实现 |
| B02.3-2 | [软件产品与型号关联](../../backend/alembic/versions/0037_software_bms.py) · [项目查询](../../backend/app/services/bms_scope.py) | 产品筛选须同时具备项目及软件权限。关联维护页面待开发 |

B02.3-3 首包提供[项目硬件登记接口](../../backend/app/api/project_hardware_assignment.py)和[权限及审计逻辑](../../backend/app/services/project_hardware_assignment.py)。仅允许有效项目管理员把既有型号下的硬件登记到本项目已有型号关系。默认关闭，受全局只读开关限制。相同申请重试前须重新核对身份、权限、范围和原始请求。新增关系不改变发布批准。前端维护表单、解除关联和全局型号字典维护仍待实现。

B02.3-2 后仓库要求的迁移修订为 [0037_software_bms](../../backend/alembic/versions/0037_software_bms.py)，以 [当前配置](../../backend/app/core/config.py) 和迁移链核实变动。旧记录的 0030、0033、0035、0036 仅反映当时情况。公司实际库版本待现场核对。

## 如何核对状态

- [开发状态](../../DEVELOPMENT_STATUS.md) 和 [交接记录](../../HANDOFF.md) 记录工作范围及局限。交接记录同时有历史首段和末尾追加内容，请结合提交时间查看。
- [合并记录](https://github.com/Wang106/SoftwareLifeCycle/pulls?q=is%3Apr+is%3Amerged) 和 [Actions](https://github.com/Wang106/SoftwareLifeCycle/actions) 用于核对具体提交与验收任务。PR 通过不代表已部署至内网。
- [旧专项计划](../development-plan-progress.json) 沿用原统计口径。A07 单独计算 V2 的通过批次，不能直接换算。
- 仅提交脱敏的业务规则、代码、测试及交付结论。聊天全文、原始办公附件、真实身份、业务数据、凭据和内部部署参数不在本目录同步范围内。

- B02.3-4 项目硬件登记表单与候选查询，见 [交接记录](../../HANDOFF.md)。公开环境保持只读，部署和内网验收单独核实。
