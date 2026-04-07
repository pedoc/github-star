# GitHub Star Explorer

## 启动步骤

1. 配置后端环境变量

```bash
cd backend
copy .env.example .env
# 强烈建议填写 GITHUB_TOKEN，避免 API 403 限流
```

2. 启动后端

```bash
cd backend
npm install
npm run dev
```

3. 启动前端

```bash
cd frontend
npm install
npm run dev
```

前端默认地址：`http://localhost:5173`  
后端默认地址：`http://localhost:3000`

## 已实现能力

- 输入 GitHub 用户名并抓取其 Star 项目
- 使用 SQLite 本地持久化（`backend/data/github-stars.db`）
- 支持按 `stars/name/language/更新时间/star时间` 排序，支持升降序
- 支持按关键字、语言、Star 数量区间过滤
- 支持多用户排除过滤（从已同步用户中选择要排除的用户）
- 支持基于 Star 时间的增量更新（记录每个用户 `last_starred_at` 作为分割线）
- 首次为全量抓取，后续同步只抓取分割线之后的新 Star
- Vue3 卡片式前端界面，支持移动端响应式
- 支持实时同步进度回显（页数、累计条数、写库阶段）
- 支持查看“已抓取用户”并直接切换查看其结果
- 记录并显示每个用户最后一次抓取时间与最后 Star 时间（用于增量同步）
- 支持两种同步来源：公开用户 `/users/:username/starred` 和当前 token 账号 `/user/starred`
- 支持增量同步与全量同步显式切换，避免默认模式混淆

## Token 说明

出现 `API rate limit exceeded`（403）时，请在 `backend/.env` 设置：

```env
GITHUB_TOKEN=你的github_token
```

重启后端后，前端顶部会显示 Token 是否已配置。

## 增量同步说明

- GitHub `users/:username/starred` 在 `application/vnd.github.star+json` 响应下会返回 `starred_at`。
- 系统会把该用户已同步数据中的最新 `starred_at` 作为下次同步分割线。
- 为了减少 API 请求，增量同步触达分割线后会停止翻页。

## 同步来源说明

- `公开用户`：使用 GitHub 公开接口 `GET /users/:username/starred`，只会返回对外可见的 starred 数据。
- `当前 token 账号`：使用 GitHub 认证接口 `GET /user/starred`，同步当前 `GITHUB_TOKEN` 所属账号的 starred 数据。
- 如果你发现某些仓库在公开同步里缺失，但在账号页面能看到，优先尝试 `当前 token 账号` 模式。
