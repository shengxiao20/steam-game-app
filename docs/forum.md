# 论坛运行说明

本机首版已建好，可以从项目根目录运行 `npm run dev`。
浏览器地址是 **http://localhost:3000**，不是 `http://127.0.0.1:3000`。
写请求的 Origin 必须与 `APP_ORIGIN` 完全一致。

## 环境要求

- Node.js 22.22.2 或符合根 `package.json` engines 的 22.x 版本。
- npm；仓库使用 npm workspaces 和 `package-lock.json`。
- PostgreSQL；本机验证版本为 14.22，使用 `/tmp` socket。
- Google Chrome，用于浏览器测试；日常访问不限 Chrome。
- Python 3.9 及以上版本，仅用于原始导入和导入单元测试。

NestJS 固定为 12.6.0，Nuxt 固定为 4.4.2。
版本配置见 `apps/api/package.json`、`apps/web/package.json` 和根锁文件。
当前 Node.js 环境不采用最新 Nuxt 版本。

## 配置新环境

本机 `.env` 已配置。不要覆盖已有配置。
新环境的维护者按以下顺序准备：

1. 在项目根目录执行 `npm ci`。
2. 仅在没有 `.env` 时，将 `.env.example` 复制为 `.env`。
3. 将两个数据库 URL 中的 `YOUR_USER` 改为实际 PostgreSQL 用户。
4. 确认 `DATABASE_URL` 指向已导入游戏的数据库。
5. 单独创建空测试数据库 `steam_forum_test`，并配置 `FORUM_TEST_DATABASE_URL`。
6. 仅在游戏 schema 已存在、论坛表尚未创建时，执行 `npm run db:migrate`。

创建测试数据库的示例命令如下。数据库已存在时不要重复执行：

```bash
createdb -h /tmp steam_forum_test
```

`.env.example` 使用 `postgres` 作为本机业务数据库。
测试 URL 必须指向另一个数据库 `steam_forum_test`，不能改为 `postgres`。
代码不会在连接失败时自动换数据库。

| 变量 | 用途 |
|---|---|
| `DATABASE_URL` | NestJS 与增量迁移使用的业务数据库 |
| `FORUM_TEST_DATABASE_URL` | 独立测试数据库 |
| `API_HOST` / `API_PORT` | API 地址；主机必须为 `127.0.0.1` |
| `APP_ORIGIN` | 浏览器公开 Origin，不带末尾斜杠 |
| `COOKIE_SECURE` | 本地 HTTP 为 `false`；生产 HTTPS 必须为 `true` |
| `NODE_ENV` | `development`、`test` 或 `production` |
| `NUXT_API_ORIGIN` | Nuxt 连接 NestJS 的私有 HTTP Origin，主机必须为 `127.0.0.1` |
| `NITRO_HOST` / `NITRO_PORT` | 构建后的 Nuxt 服务监听地址 |

开发脚本固定使用 Nuxt 端口 3000。
修改开发端口时，还需修改 `apps/web/package.json` 中的命令和 `APP_ORIGIN`。
`.env` 已被 Git 忽略，不应提交数据库密码。

### 迁移规则

`sql/001_forum.sql` 只新增 `schema_migrations`、`users`、`sessions`、`threads` 和 `replies`。
`scripts/migrate.mjs` 在一个事务中执行迁移并保存 SQL 的 SHA-256。
它使用事务锁，并核对迁移前后的游戏行数。
发生错误时回滚；重复执行也会报错，不自动跳过或覆盖。

本机已经执行此迁移。不要重跑 `scripts/import_games.py`。
后续数据库结构修改应使用新的增量迁移，不修改已应用的 `001_forum.sql`。
Git 回退不会回退数据库。不要为了回退代码而删除已有游戏或论坛数据。

## 启动与停止

开发模式会启动两个服务，并监测源码修改：

```bash
npm run dev
```

- Nuxt：`http://localhost:3000`，供浏览器访问。
- NestJS：`http://127.0.0.1:3001`，仅供本机 Nuxt 访问。
- 停止：在启动终端按 `Ctrl+C`。

运行构建产物时，先执行 `npm run build`，再在两个终端分别启动：

```bash
# 终端 1
npm run start:api

# 终端 2
npm run start:web
```

这是本地启动说明，不是已完成的生产部署方案。
生产模式必须设置 HTTPS Origin 和 Secure Cookie，否则 NestJS 拒绝启动。

## 请求结构

Nuxt 不连接数据库。浏览器写操作始终经过同源代理。
服务端渲染（SSR）的读请求通过真实 HTTP 调用 NestJS，并转发会话 Cookie。

```text
浏览器
├── 页面请求 → Nuxt SSR
│   └── useApiFetch → NestJS HTTP API
│       └── Service → Database → PostgreSQL
└── 页面内 API 请求 → Nuxt server/api/[...path].ts
    └── NestJS Controller
        ├── OriginGuard / ThrottlerGuard
        ├── SessionGuard / AdminGuard（需要权限的接口）
        └── Service → Database → PostgreSQL
```

生产模式读取真实 HTTP 连接地址，忽略客户端提供的转发 IP。
开发模式的 Nuxt 入口先覆盖 `x-steam-forum-client-ip`，再经内部 Unix socket 转发。
SSR 与 API 代理通过同一个 `shared/utils/client-address.ts` 读取可信地址；缺少地址时报错，不猜测默认 IP。
开发入口监听器由 `modules/client-address.ts` 注册，并在 Nuxt 关闭时移除。
两种模式都不能通过伪造 `x-forwarded-for` 或该内部头绕过登录限流。
API 和动态页面设置 `Cache-Control: no-store`，避免共享缓存账号数据。

### 页面结构

```text
app.vue
└── default layout：导航、当前账号、退出、页脚
    ├── /：搜索筛选、游戏列表、PageNav
    ├── /games/:appid：游戏详情、主题列表、PageNav
    ├── /games/:appid/new：ContentForm
    ├── /threads/:id：主题、ReplyCard、回复 ContentForm、PageNav
    ├── /login：AuthForm
    └── /register：AuthForm
```

`AsyncPanel` 提供加载、错误和重试展示。
`useAction` 统一处理表单提交状态和可见错误。
所有正文使用 Vue 文本插值显示，不使用 `v-html`。

## 账号和内容规则

登录与刷新按以下顺序执行：

```mermaid
sequenceDiagram
    participant B as 浏览器
    participant W as Nuxt
    participant A as NestJS
    participant D as PostgreSQL
    B->>W: POST /api/auth/login，凭据和 Origin
    W->>A: 转发同源写请求
    A->>D: 查询账号
    D-->>A: 用户信息和密码哈希
    Note over A: 校验 scrypt 密码哈希
    A->>D: 事务撤销旧会话并写入新令牌哈希
    D-->>A: 提交事务
    A-->>W: 用户信息和 Set-Cookie
    W-->>B: 用户信息和 HttpOnly Cookie
    B->>W: 刷新页面，携带 Cookie
    W->>A: SSR HTTP 读请求，转发 Cookie
    A->>D: 查询有效会话及用户角色
    D-->>A: 用户信息
    A-->>W: 会话结果
    W-->>B: 渲染后的页面
```

- 用户名为 3–24 位英文字母、数字或下划线，保存为小写。
- 密码为 12–128 个字符，使用 scrypt 和独立随机盐生成哈希。
- 会话有效期为 7 天。Cookie 为 `HttpOnly`、`SameSite=Lax`，数据库只存令牌 SHA-256。
- 注册及会话轮换在事务中执行。会话写入失败会回滚账号创建或旧会话撤销。
- 游客可浏览。登录用户可发帖、回复，并编辑或逻辑删除自己的内容。
- 标题最多 120 字符，正文最多 10,000 字符；均去除首尾空白并拒绝空内容。
- 管理员可隐藏主题或回复，但不能冒充作者编辑别人的内容。
- 删除或隐藏的主题不公开，其回复也不可公开访问。
- 回复为单层，按创建时间从早到晚排列。点赞、关注、图片和富文本尚未实现。

### 设置管理员

注册不会自动生成管理员，也不接受客户端提交 `role`。
先通过页面注册账号，再由数据库维护者连接业务数据库并执行下面的 SQL。
将示例用户名改为已经注册的小写用户名：

```sql
UPDATE steam_forum.users
SET role = 'admin'
WHERE username = 'your_registered_name'
RETURNING id, username, role;
```

返回结果应只有一行。返回零行表示用户名不存在，需要核对账号。
刷新页面后，管理员可看到隐藏按钮。角色在每次会话查询时从数据库读取。
本机交付时没有创建默认账号、管理员密码或测试帖子。

## API 范围

下面路径均带 `/api` 前缀。请求和响应类型见 `packages/contracts/index.d.ts`。

| 范围 | 路径与操作 |
|---|---|
| 健康检查 | `GET /health` |
| 账号 | `POST /auth/register`、`POST /auth/login`、`GET /auth/session`、`POST /auth/logout` |
| 游戏 | `GET /games/filters`、`GET /games`、`GET /games/:appid` |
| 游戏主题 | `GET/POST /games/:appid/threads` |
| 单个主题 | `GET/PATCH/DELETE /threads/:id`、`POST /threads/:id/hide` |
| 回复 | `GET/POST /threads/:id/replies`、`PATCH/DELETE /replies/:id`、`POST /replies/:id/hide` |

游戏列表支持 `search`、`genre`、`platform`、`free`、`sort`、`page` 和 `limit`。
排序为 `reviews`、`name` 或 `release`。分页大小为 1–50，默认 20。
名称搜索至少 2 个字符，通过参数化 `ILIKE` 按字面子串查找。
`%` 和 `_` 不作为用户搜索通配符。未安装 `pg_trgm`，不能声称已优化模糊搜索。

游戏价格和评价来自 CSV，不是实时 Steam 数据，也不是本站用户评分。
数据集没有封面、简介或截图，页面不会伪造这些内容。

## 测试与核验

```bash
npm run typecheck
npm test
python3 -m unittest discover -s tests -v
psql -X -w -d postgres -v ON_ERROR_STOP=1 -P pager=off -f sql/verify.sql
```

`npm test` 顺序执行 13 项 API 测试和 3 项浏览器场景，并构建两个应用。
API 与浏览器测试不能并发运行，因为共用独立测试数据库。
浏览器场景使用端口 3100 和 3101，启动独立测试 API，不调用业务数据库。

`tests/database-fixture.mjs` 同时检查 URL 和数据库实际名称。
测试 schema 已存在时会拒绝覆盖。测试正常结束后仅删除本次创建的测试 schema。
强制结束进程可能留下该 schema；维护者应先核对测试连接和表内容，不能删除业务库的 schema。

注册回滚测试会故意触发 `intentional test failure` 日志。
这项测试的成功标志是 `ok`；整组应显示 `pass 13`、`fail 0`。
浏览器测试保存手机首页和桌面主题截图到 Git 忽略的 `test-results/`。

逐表数据指纹可以只读生成：

```bash
npm run --silent db:fingerprint > /tmp/steam-forum-fingerprint.json
```

脚本固定核对原有 13 张表，并按稳定主键顺序对全部行计算 SHA-256。
它不包含论坛内容，不能用于比较账号或帖子的变化。
已保存的本机验证指纹见 `docs/dataset-fingerprint.json`。

## 尚未完成的生产工作

- 配置正式域名、HTTPS 入口、进程管理、数据库备份和受限数据库账号。
- 确认反向代理信任边界。当前只支持本机 Nuxt 到本机 NestJS；不直接信任外部转发地址。
- 评估多实例限流和数据集搜索性能；当前限流计数在 API 进程内存中。
- 完成依赖检查。当前 npm 镜像的审计端点返回 404，不能给出无漏洞结论。
  `npm ls --all` 还报告可选依赖问题，详情见 [首版验证结果](forum-verification.md)。
- 后续按需求设计公共版块、Steam 登录、关注、点赞和通知。

本次验证未覆盖公网部署、负载测试或长期运行维护。
Nuxt 构建有 module-preload-polyfill 的 sourcemap 警告；类型检查与构建仍成功。
