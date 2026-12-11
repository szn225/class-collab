# 慧共创

慧共创是微信原生小程序，提供签到、积分激励、现场抽奖和 AI 排版管理，共用微信登录与账号体系。AI 排版支持资料收集、选材、文章生成、编辑和分享。签到支持手写签名、多轮统计及 PDF 导出。

## 当前状态

当前工作区包含签到、积分激励、现场抽奖和 AI 排版管理。共创网页支持用姓名和设备身份登录。见 [版本状态](docs/STATUS.md) 和 [H5 共创记录](docs/h5-co-create/README.md)。

根据 2026-11-19 收到的通知，**2.6.0 代码审核未通过，审核反馈被判定无效**。上一条已记录的微信正式线上版本为 2.5.5。文章共创业务数据已清空，账号、头像、点数流水、成绩和系统配置保留。详细记录见 [版本状态](docs/STATUS.md) 和 [2.6.0 发布说明](docs/device-test/release-2.6.0/README.md)。

## 工程结构

| 路径 | 用途 |
| --- | --- |
| `miniprogram/` | 小程序工程，包含首页、账号、登录、AI 排版及签到、积分、抽奖分包 |
| `miniprogram/packages/incentive/` | 积分激励分包，含活动创建、成员管理与积分记录 |
| `backend/` | Next.js 14 + TypeScript 后端，v2 API、文章分享页与管理后台 |
| `backend/prisma/` | 数据库增量 SQL 与旧版迁移资料 |
| `scripts/` | 回归检查、设备验收、部署与发布打包脚本 |
| `docs/` | 开发指南、版本状态、验收证据和历史归档 |

早期浏览器交互原型已归档到 `docs/archive/design/ui-preview/`，只用于历史设计对照，不属于当前运行入口。


## 本地开发

使用 Node.js 22.12+（22 系列）或 24+（24 系列）；本次验证环境为 Node.js 24.16.0。首次准备后端依赖，在仓库根目录运行：

```sh
npm --prefix backend install
```

本地首次配置：将 `backend/.env.example` 复制为 `backend/.env.local` 并填写环境变量；已有配置时沿用。配置与迁移说明见 [v2 开发与联调](docs/慧共创-v2-开发与联调.md)。

```sh
npm --prefix backend run dev
```

使用微信开发者工具打开 `miniprogram/`。接口地址统一配置在 `miniprogram/config/endpoints.js`，当前 develop、trial、release 均指向 `https://gongchuang-test.chaohuiwan.com.cn`。本机后端联调需使用设备可访问的地址，并核对微信域名及隐私配置。

## 常用检查

以下命令在仓库根目录运行，具体覆盖范围见各开发指南：

```sh
npm --prefix backend run check
npm --prefix backend run test:all
npm --prefix backend run typecheck:mini
npm --prefix backend run build
```

`check` 会依次运行完整 Node 回归、小程序代码检查和生产构建。

## 文档与服务入口

- [项目结构与维护边界](docs/PROJECT_STRUCTURE.md)
- [完整文档索引](docs/README.md)
- [当前版本、发布与验收状态](docs/STATUS.md)
- [管理后台](https://gongchuang.chaohuiwan.com.cn/manage)
- [历史资料与归档规则](docs/archive/README.md)

旧版项目介绍、部署步骤和 v1 API 清单已归入 [旧版 README](docs/archive/legacy/README-v1.md)。
