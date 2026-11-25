# 2.6.7 提审版本移除共创页面注册

日期：2026-11-25。

## 变更

- `miniprogram/app.json` 移除 `pages/co-create/index` 与 `pages/shared-article/index` 两条页面注册，提审版本仅包含成绩追踪助手、签到统计助手等工具功能。
- **共创模块源码完整保留在仓库中**（`miniprogram/pages/co-create/`、`miniprogram/pages/shared-article/` 及全部后端接口均未删除、未改动），仅取消注册。未来变更为企业主体后，在 `app.json` 加回 2 行注册即可完整恢复。
- `scripts/prepare-miniprogram-release.cjs` 断言反转：要求共创页面**不**出现在注册表，同时断言源码文件必须存在于仓库，防止误删。
- 发布包 402 个文件，经全文检索确认无任何 `co-create` / `shared-article` 引用。

## 背景

此前「社交—笔记」类目未向个人主体开放导致审核未通过。本版采用方案 B：小程序只做纯工具功能提审，共创功能后续以 H5 网页形式承接（阶段 2，待实施）。

## 发布结果

- 干净发布包已构建，清单见 `manifest.json`。

## 验证

- 发布包 `pages/` 仅含 account / home / login；全包检索无共创引用。
- 打包脚本断言通过：共创源码保留、页面未注册。
