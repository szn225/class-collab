# H5 共创网页版（方案 B 阶段 2）

日期：2026-11-25。

## 背景

小程序共创模块因「社交—笔记」类目未向个人主体开放被拒审。方案 B：小程序只保留成绩+打卡工具功能提审，共创功能以 H5 网页承接（不受小程序审核约束）。个人主体下 H5 无微信网页授权登录途径，采用「姓名 + 设备身份」轻量登录（方案 A）。

## 实现

### 后端鉴权

- 新增 `auth.h5Login` 命令：浏览器 `deviceId`（localStorage 生成并持久化）→ `privateHash('h5:' + deviceId)` 生成稳定身份。
- 复用 `auth.login` 的建号/发令牌/赠点逻辑（同一分支），身份来源不同。
- 改动：`src/app/api/v2/[...path]/route.ts`（命令识别 + 头像签名分支）、`src/lib/v2/domain.ts`（auth.login 分支兼容 h5Login）、`src/lib/v2/identity.ts`（新增 `h5Identity`）。

### 前端

- `backend/public/h5.html` 单文件自包含（HTML+CSS+JS），移动端网页，复用 `/api/v2/` 全部接口。
- 全链路：活动列表 → 创建 → 邀请（邀请码+链接）→ 加入 → 填称呼 → 提交文字/图片 → 选材 → AI 生成（轮询任务进度）→ 文章 → 定稿分享链接。
- 身份绑定：`localStorage.deviceId` = 稳定账号；称呼 = `profile.update.name`。换浏览器/清缓存 = 新账号（已知局限，班级场景可接受）。

## 部署

- 部署命令（需清除代理环境变量直连）：
  ```
  env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy -u NO_PROXY -u no_proxy \
    vercel deploy --prod --yes --scope anns-projects-14c3a4b1
  ```
- 项目 `class-collab-v2-test`（`prj_AuicRy7kDGszYbTu7Anco6vGyi36`）。
- 最新部署：`class-collab-v2-test-eaghmuxyk-anns-projects-14c3a4b1.vercel.app`（Production，Ready）。
- 访问：`https://gongchuang.chaohuiwan.com.cn/h5.html`（正式域名），`https://gongchuang-test.chaohuiwan.com.cn/h5.html`（测试域名，需确认 DNS 映射）。

## 测试

- `scripts/h5-login.test.cjs`：6 项（h5Identity 哈希/校验、建号赠点一次、同设备恢复、异设备区分、未填名禁创建）全过。
- `scripts/v2-http.test.cjs`：新增 h5Login HTTP 验证（稳定设备身份、拒绝非法 deviceId）通过。
- 现有 domain/http 测试全过；`tsc --noEmit` 通过。

## 待验证

- Supabase 图片 bucket `hui-materials` 的 CORS 是否允许浏览器跨域 PUT（小程序能传图，但 H5 浏览器跨域上传需单独确认，可能需开 CORS）。
- 测试域名 `gongchuang-test.chaohuiwan.com.cn` 是否已指向本次部署。
