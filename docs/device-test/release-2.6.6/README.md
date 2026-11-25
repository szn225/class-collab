# 2.6.6 共创页邀请码门禁

日期：2026-11-25。

## 变更

- `pages/co-create/index` 增加邀请码门禁：仅当页面携带有效 6 位邀请码（扫码 `scene=invite=XXXXXX` 或分享卡片 `?invite=XXXXXX`）时加载真实功能。
- 无邀请码直接进入时显示中性占位页（「功能暂未开放 / 该功能正在升级中」+ 返回首页），不调用任何后端接口、不恢复会话。
- 无活动时的默认分享路径由共创页改为首页。
- 共创模块全部功能代码、页面注册、邀请二维码与文章分享链接均保留，真实用户扫码进入不受影响。
- `pages/shared-article/index` 未改动：无有效 token 本就显示「文章未公开或分享已关闭」。

## 发布结果

- 干净发布包已构建（410 个文件），清单见 `manifest.json`。

## 验证

- `node --check` 通过：`pages/co-create/index.js`、`pages/shared-article/index.js`。
- 发布包中已确认包含门禁代码（`gated` / `closed-panel`）。
