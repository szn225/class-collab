# 项目结构与维护边界

整理日期：2026-11-25。

## 结论

项目不是失控的“面条代码”。当前业务代码已经按小程序页面、成绩分包、签到分包、后端业务域和后台静态页面分开；主要复杂度来自三次产品转向和长期发布留痕，而不是单个业务文件难以阅读。

当前需要长期守住的是四条边界：

1. 小程序运行入口以 `miniprogram/app.json` 为唯一事实来源。
2. 新接口只走 `/api/v2/` 和 `backend/src/lib/v2/`，不再恢复旧 v1 接口。
3. 发布结论以 `docs/STATUS.md` 为准，版本目录只保存对应轮次的证据。
4. `scripts/` 同时包含自动回归、发布打包、设备验收和线上诊断，执行前先确认命令用途。

## 当前运行结构

| 路径 | 角色 | 维护规则 |
| --- | --- | --- |
| `miniprogram/app.json` | 小程序页面注册表 | 当前注册首页、账号和登录页，以及成绩、签到和积分分包 |
| `miniprogram/pages/` | 小程序主包页面 | 共创、分享文章源码仍保留，但当前未在 `app.json` 注册 |
| `miniprogram/packages/grades/` | 成绩助手分包 | 页面、服务、换算内核、数据集与测试集中维护 |
| `miniprogram/packages/checkin/` | 签到统计分包 | 现场签署、轮次统计与 PDF 导出 |
| `miniprogram/packages/incentive/` | 积分激励分包 | 活动、成员、积分记录及大屏设置 |
| `backend/public/incentive-screen.html` | 积分活动大屏 | 纯积分与灵兽展示共用页面，灵兽图片从 `backend/public/spirit-beasts/` 加载 |
| `backend/src/app/api/v2/` | 当前小程序与 H5 API 入口 | 新业务能力通过 v2 命令分发 |
| `backend/src/lib/v2/` | 当前业务域 | 身份、活动、文章、计费、成绩、签到、存储和 PDF 分层维护 |
| `backend/public/h5.html` | H5 共创网页 | 有意采用单文件自包含，便于直接部署；改动时补 H5 登录与流程回归 |
| `backend/public/manage.*` | 独立运营后台 | 与小程序活动页面分离，保留独立管理员认证 |
| `backend/public/admin/` | 后台共用脚本、图标和版本资源 | 与 `manage.html` 一起维护 |
| `scripts/` | 自动化与交付工具 | 测试文件使用 `*.test.cjs` 或 `packages/grades/**/__tests__/` |
| `docs/device-test/` | 发布与设备验收证据 | 历史版本保留，不按目录名推断当前线上状态 |
| `docs/archive/` | 只读历史资料 | 设计和旧版文档归档；当前入口不再引用 |

## 历史层与兼容层

`backend/src/app/api/` 下除 `health` 和 `v2` 外的旧路由由 `backend/src/middleware.ts` 统一返回 HTTP 410，生产请求不会进入旧逻辑。对应 `mock.ts`、`template.ts`、`deepseek.ts` 和 `types.ts` 仍被旧路由或迁移测试引用，因此本轮只明确标记边界，不做无验证删除。

旧 `/view/{topicId}` 和旧文章导出逻辑也已停止作为公开阅读入口；当前公开文章链路是 `/s/{token}`。后续确认没有运维或历史兼容需求后，可单独安排一次“v1 源码退役”改动，连同旧路由、旧类型和对应测试一起移除。

## 文档分层

- 当前状态：`docs/STATUS.md`
- 全量索引：`docs/README.md`
- 架构与联调：`docs/慧共创-v2-开发与联调.md`
- 当前 H5：`docs/h5-co-create/README.md`
- 历史发布证据：`docs/device-test/`
- 只读历史：`docs/archive/`

根目录 README 只保留项目入口、版本摘要和常用命令。发布轮次中的临时判断、截图和清单进入对应版本目录，不再复制回根目录。

## 脚本分类

当前 `scripts/` 按用途分为以下几类：

| 前缀或命名 | 用途 |
| --- | --- |
| `*.test.cjs` | 自动回归，不应依赖真实微信、真实供应商或线上写入 |
| `v2-*.cjs`、`grades-*.cjs` | v2、成绩模块的联调或设备检查 |
| `device-*.cjs` | 微信开发者工具或设备侧诊断 |
| `prepare-*.cjs` | 打包发布候选版本 |
| `verify-*.cjs`、`check-live-config.cjs` | 线上配置与连通性核验 |

后续若继续整理，优先把上述类别物理拆成 `scripts/tests/`、`scripts/release/`、`scripts/device/` 和 `scripts/diagnostics/`，并同步修正 `backend/package.json` 与文档引用。不要只移动文件而留下旧命令。

## 当前质量基线

在仓库根目录执行：

```sh
npm --prefix backend run test:all
npm --prefix backend run test:grades:unit
npm --prefix backend run typecheck:mini
npm --prefix backend run build
```

完整检查现为 161 项 Node 回归、96 项成绩单测、小程序类型检查和生产构建全部通过。也可以从仓库根目录直接运行 `npm --prefix backend run check`。完整 `test:all` 原先因工作目录假设和 2.6.7 前的旧断言失败，本次已修复。

## 后续整理顺序

1. 先完成测试全绿，避免在结构调整中掩盖真实回归。
2. 把旧 v1 接口整体退役，减少两套 API 的阅读成本。
3. 再拆分 `scripts/`，同步更新所有命令入口。
4. 最后按业务域审视大页面和 H5；当前成绩页、H5 和后台单文件都在可维护范围内，不宜为“看起来整齐”做无测试支撑的大改。
