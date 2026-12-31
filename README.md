# Game Commons · Steam 游戏目录、社区、个人游戏库与高并发秒杀系统

基于 **151,175 款**真实 Steam 游戏数据集构建的全栈应用，使用 **Nuxt 4 + NestJS + PostgreSQL 14 + Redis 8**。
支持多维筛选与实时模糊搜索、游戏详情与社区发帖/回复、个人游戏库与个性化推荐、Redis 共享会话登录，以及 20 份模拟兑换码的高并发限量秒杀。

> **项目文档与展示页**：
> - 期末汇报展示页（HTML）：[`docs/final-presentation.html`](docs/final-presentation.html)
> - 个人游戏库与个性化推荐说明：[`docs/personal-library.md`](docs/personal-library.md)
> - 数据库课程论文骨架：[`docs/course-report-skeleton.md`](docs/course-report-skeleton.md)

---

## 系统架构总览

```text
浏览器 (Nuxt 4 SSR · :3000)
        │  仅通过 HTTP /api/* 通信（绝不直连数据库）
        ▼
NestJS API (:3001)
   ├── 全局安全与认证：OriginGuard → ThrottlerGuard → SessionRefreshGuard（滑动续期）
   ├── 路由权限守卫：SessionGuard / AdminGuard
   ├── Redis 加速层 (@Global RedisModule · ioredis)
   │      ├── 共享会话（Hash + 30m 滑动 TTL）
   │      ├── 个人推荐版本化缓存（String/JSON + 10m TTL，绑定 users.library_version）
   │      └── 秒杀削峰（64 位唯一 ID + Lua 原子脚本 + Stream 消费组 + Watchdog 分布式锁）
   └── PostgreSQL 持久层 (pg.Pool · 最大 10 连接 · steam_forum schema)
          └── 26 张规范化数据表 · 多类型复合/GIN/部分索引 · 唯一约束与事务兜底
```

---

## 快速启动

### 1. 运行前提

- Node.js `>= 22.22.2 < 23`
- 本地 PostgreSQL 14 已启动（默认端口 `5432`，数据库 `postgres`，schema `steam_forum`）
- 本地 Redis 已启动（默认 `redis://127.0.0.1:6379`）
- 本机 `.env` 已参考 [`.env.example`](.env.example) 配置完成

> 本机 `postgres.steam_forum` 的游戏数据与迁移 `001`–`010` 均已完成（若尚未应用个人游戏库迁移，可运行 `npm run db:library`），日常开发**不要**重新导入 CSV 或清空主库。

### 2. 启动开发服务

```bash
npm run dev
```

- 前端页面：**http://localhost:3000**
- 后端接口：**http://127.0.0.1:3001/api**
- 健康检查：**http://127.0.0.1:3001/api/health**（同时探测 PostgreSQL 与 Redis，返回 `{"status":"ok","postgres":"ok","redis":"ok"}`）

### 3. 常用命令

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 同时启动 NestJS API（热重载）与 Nuxt Web 开发服务 |
| `npm run typecheck` | 编译 API 并执行 Nuxt TypeScript 类型检查 |
| `npm run build` | 构建 API（`apps/api/dist/`）与 Web（`apps/web/.output/`） |
| `npm run db:seckill` | 幂等应用秒杀迁移（`007_seckill`、`008_seckill_orders`），带 SHA-256 校验 |
| `npm run db:library` | 幂等应用个人游戏库迁移（`009_user_library`、`010_library_indexes`），带 SHA-256 校验 |
| `npm run test:seckill` | 运行秒杀并发、Stream 异步落库、冷启动与 Pending-List 恢复测试（使用隔离库 `steam_forum_test`） |
| `npm run test:redis` | 运行 Redis 会话续期、游戏缓存三大防御、分布式锁 Watchdog 与 `RedisIdWorker` 测试 |
| `npm run test:library` | 运行个人游戏库接口、乐观锁并发、推荐缓存与权限测试（使用隔离库 `LIBRARY_TEST_DATABASE_URL`） |
| `npm run test:library:browser` | 运行个人游戏库 Playwright 浏览器端到端测试 |
| `npm run bench:seckill` | 运行 PostgreSQL 行锁 vs Redis Lua 秒杀存储对比压测 |
| `node scripts/benchmark-index-write.mjs` | 运行 B-Tree / GIN 索引对写入、删除与 `VACUUM` 性能影响的对照压测 |

> 所有测试与压测均要求 `.env` 中的 `FORUM_TEST_DATABASE_URL` 指向独立的 `steam_forum_test` 数据库，严禁指向 `postgres`。

---

## 关系型数据库技术（PostgreSQL）

PostgreSQL 负责系统的**主存储、复杂多条件筛选、关联查询与数据一致性兜底**。核心数据库封装位于 [`apps/api/src/database.ts`](apps/api/src/database.ts)。

### 1. 分域数据建模（26 张表）

`steam_forum` schema 采用“**原始数据留痕 + 星型规范化关联 + 业务分域**”设计：

| 业务域 | 数量 | 包含数据表 | 设计意图与数据规模 |
| --- | ---: | --- | --- |
| **原始导入与迁移** | 3 | `import_batches`、`raw_games`、`schema_migrations` | 保留 222,604 行源 CSV 文本、SHA-256 指纹与迁移版本，方便溯源与幂等校验 |
| **游戏核心与多对多字典** | 13 | `games`、`game_steam_review_stats`、`game_source_reviews`；以及 5 组“字典 + 关联表”：`genres/game_genres`、`platforms/game_platforms`、`categories/game_categories`、`companies/game_companies`、`tags/game_tags` | 以 `games(steam_appid)` 为主键中心（151,175 款游戏）；将高频更新/排序的评价统计独立成 1:1 表，多值属性拆为规范化多对多表（如 `game_tags` 达 1,181,474 行、`game_categories` 达 716,782 行） |
| **社区与账号** | 4 | `users`、`sessions`、`threads`、`replies` | 支持发帖、单层回复、作者软删除与管理员隐藏（`users` 新增 `library_version` 支持乐观锁/缓存版本控制；`sessions` 表保留为历史结构，运行时会话已迁至 Redis） |
| **个人游戏库** | 3 | `user_games`、`user_ratings`、`user_game_history` | 记录用户的愿望单/已拥有/进度/收藏/笔记、评分与浏览历史；以 `(user_id, steam_appid)` 为联合主键，配合数据库 `CHECK` 约束与乐观锁防覆盖写（详见 [`docs/personal-library.md`](docs/personal-library.md)） |
| **秒杀活动与订单** | 3 | `seckill_campaigns`、`seckill_codes`、`seckill_orders` | 持久化活动配置、20 份兑换码及 64 位全局订单记录；用数据库唯一约束做“一人一单、防重复发码”的最终兜底 |

### 2. 连接池（`pg.Pool`）

**为什么要用连接池？**
如果没有连接池，每次执行 SQL 都要重新经历“建立连接 → 身份校验 → 分配后端进程 → 执行 → 断开销毁”，高并发下连接建立本身就会成为瓶颈。

**本项目的做法（[`apps/api/src/database.ts`](apps/api/src/database.ts)）：**
- 应用启动时创建一个 `pg.Pool`（默认最多 **10 个复用连接**），所有业务请求共享池中连接，用完归还而不是关闭。
- 在 100 并发压测中，**仅开启 10 连接池**就能让四类搜索场景吞吐提升 **3.4%–29.5%**，P95 延迟统一降低 **20%–30%**。

### 3. 索引体系与工作原理

> **通俗理解**：建索引（`CREATE INDEX`）相当于在主表（Heap）之外维护一棵额外的“目录树”。**写 `SELECT` 时不需要手动指定索引名**——你只需写清 `WHERE`、`JOIN ... ON` 和 `ORDER BY`，PostgreSQL 的**查询优化器（Planner）**会根据表统计信息（`ANALYZE`）自动选择成本最低的索引树（或在结果占比过大时主动放弃索引走全表扫描）。

本项目针对不同查询特征组合使用了 **5 类索引策略**：

| 索引类型 | 本项目代表索引 | 解决什么问题（通俗解释） |
| --- | --- | --- |
| **复合 B-Tree 索引** | `steam_review_popularity_idx (total_reviews DESC, steam_appid)`<br>`games_release_appid_idx (release_date DESC NULLS LAST, steam_appid)`<br>`games_name_appid_idx (name, steam_appid)` | 把数据提前按排序规则排好顺序。查“评价最高的前 5 款游戏”时直接顺着叶子链表读 5 条即止，**避免扫描 15 万行再排序**（本地实测 `Index Only Scan` 仅 **0.048 ms**） |
| **GIN 三元组倒排索引（`pg_trgm`）** | `games_name_trgm_idx USING gin (name gin_trgm_ops)`（[`data/002_game_indexes.sql`](data/002_game_indexes.sql)） | 普通 B-Tree 无法加速 `ILIKE '%Counter%'` 这种左模糊查询。GIN 把游戏名拆成 3 字符片段（`cou`、`oun`、`unt`、`nte`、`ter`），建立“片段 → 游戏行号”的倒排表，查询时对位图求交集再回表复核，**0.865 ms** 从 15 万行缩窄到 97 个候选 |
| **双向复合索引** | `game_genres_pkey (steam_appid, genre_id)` + `game_genres_reverse_idx (genre_id, steam_appid)`（5 组多对多表均成对建立） | 详情页“按游戏查类型”走正向主键；目录页“按类型筛选游戏（`EXISTS`）”走反向索引，两头都不扫表 |
| **部分索引（Partial Index）** | `threads_game_idx ... WHERE deleted_at IS NULL AND hidden_at IS NULL`<br>`replies_thread_idx ... WHERE deleted_at IS NULL AND hidden_at IS NULL`<br>`user_games_favorites_idx ... WHERE is_favorite`<br>`seckill_codes_available_idx ... WHERE claimed_by IS NULL` | **只索引“活跃有效”的数据行**（例如未删除/未隐藏的帖子、收藏游戏、尚未被领取的兑换码），索引体积更小、命中更快 |
| **唯一约束索引（Unique Index）** | `seckill_codes_one_per_user (campaign_id, claimed_by)`<br>`seckill_orders_one_per_user (campaign_id, user_id)`<br>`seckill_orders_unique_code (campaign_id, code)` | 即使极端并发或消息重复投递，也在数据库引擎层强保证“一人一单”和“一码不二发” |

### 4. 查询优化技巧：延迟关联分页

在 [`apps/api/src/games/games.service.ts`](apps/api/src/games/games.service.ts) 中，游戏列表分页使用 `WITH page_keys AS MATERIALIZED (...)`：
1. 先只从轻量排序索引和筛选条件里找出当前页的 24 个 `steam_appid`；
2. 再用这 24 个 ID 去关联主表取完整字段，避免传统深分页把大量会被 `OFFSET` 丢弃的行也提前回表。

### 5. 连接池与索引实测效果

历史复测结果（100 并发 × 2,000 请求/组，0 错误，151,175 行真实数据）：

| 搜索场景（`ILIKE '%词%'`） | 命中行数 | A：无连接池 req/s（P95） | B：10 连接池 req/s（P95） | C：连接池 + 002 索引 req/s（P95） | C vs A 提升 |
| --- | ---: | ---: | ---: | ---: | ---: |
| `Counter`（精确模糊） | 95 | 96.3（1278.6 ms） | 108.6（963.0 ms） | **2,718.3（31.6 ms）** | **28.2×**（延迟降 97.5%） |
| `zzzzzzzzzz`（无匹配） | 0 | 97.7（1282.8 ms） | 101.0（1030.8 ms） | **5,255.7（23.9 ms）** | **53.8×**（延迟降 98.1%） |
| `the`（高频宽匹配） | 19,575 | 131.7（1024.9 ms） | 168.7（753.7 ms） | **478.8（312.4 ms）** | **3.6×** |
| `te`（仅 2 字符） | 24,830 | 129.8（1044.1 ms） | 168.1（730.7 ms） | 168.4（727.2 ms） | **1.3×**（2 字符无法切出 3-gram，退回顺序扫描） |

> **关键认知**：连接池解决的是“高并发反复建连抖动”，索引解决的是“大表扫描”；而 2 字符搜索的对照组直观展示了 `pg_trgm` 的适用边界。

### 6. 数据库迁移记录

所有增量 SQL 位于 `data/` 目录，按序已应用至本地库：
- `data/schema.sql`：原始游戏核心表与多对多字典
- `data/001_forum.sql`：论坛用户、会话、帖子、回复与部分索引
- `data/002_game_indexes.sql`：`pg_trgm` 扩展、GIN 模糊索引与复合排序索引
- `data/003_dataset.sql`、`004_source_reviews.sql`、`005_schema_cleanup.sql`、`006_restore_review_score_description.sql`：新数据集升级、标签表、来源评论与冗余清理
- `data/007_seckill.sql`：CS2 限量秒杀活动与 20 份预置模拟码
- `data/008_seckill_orders.sql`：秒杀异步订单表 `seckill_orders`（`bigint` 主键承接 64 位全局订单号）
- `data/009_user_library.sql`：个人游戏库三张核心表（`user_games`、`user_ratings`、`user_game_history`）与 `users.library_version`
- `data/010_library_indexes.sql`：个人游戏库归属排序、收藏部分索引、评分与浏览历史索引

---

## NoSQL 技术（Redis）

Redis 作为内存型数据结构存储，承担**低延迟共享会话、分布式并发控制和秒杀异步消息队列**三项职责。
所有通用能力集中在全局模块 [`apps/api/src/redis/`](apps/api/src/redis/)（`@Global() RedisModule`），Key 统一按数据库名隔离前缀 `steam-forum:{<db>}:...` 与 `steam-seckill:{<db>-cs2-free-20}:...`，避免测试库与主库互相污染。

### 基础设施组件（`apps/api/src/redis/`）

| 组件文件 | 职责与核心机制 |
| --- | --- |
| [`redis.service.ts`](apps/api/src/redis/redis.service.ts) | 封装 `ioredis` 客户端、健康探测、Stream 命令（`XGROUP`/`XACK`/`XLEN`/`XPENDING`），以及 **`createBlockingClient()` 独立阻塞连接**（确保消费组 `XREADGROUP BLOCK` 永不阻塞普通业务命令） |
| [`redis-lock.service.ts`](apps/api/src/redis/redis-lock.service.ts) | 自研单实例分布式锁：用 `SET key token NX PX ttl` 原子抢锁，`token` 含实例 ID + UUID；释放时用 **Lua 原子校验“只删自己加的锁”防误删**；支持 `renew: true` 开启 **Watchdog 后台定时续期**（当前专用于 CS2 秒杀异步落库防重入） |
| [`redis-id-worker.ts`](apps/api/src/redis/redis-id-worker.ts) | 全局唯一 64 位自增 ID 生成器：`1 位符号(0) + 31 位秒级时间戳(自 2025-01-01) + 32 位按日 Redis INCR 序列`，单日可生成 42 亿个不重复、趋势递增的 `bigint` ID |

---

### 场景一：共享会话与双层守卫滑动续期

**实现位置**：[`apps/api/src/auth/auth.service.ts`](apps/api/src/auth/auth.service.ts)、[`apps/api/src/auth/auth.guards.ts`](apps/api/src/auth/auth.guards.ts)

**解决什么问题？**
传统把 session 存进 PostgreSQL 时，每次请求都要查库；且若只在登录接口校验，用户长时间浏览公开目录页时会话不会自动续期，容易突然掉线。

**本项目方案：**
1. **Redis Hash 存储**：登录/注册时，将用户上下文 `{ id, username, role }` 通过 Lua 脚本原子写入 Redis Hash 并设置 **30 分钟（1800s）TTL**；重复登录自动轮换并删除旧 Key，登出即刻 `DEL`。
2. **双层守卫分工**：
   - **第 1 层 · 全局 `SessionRefreshGuard`**（在 [`apps/api/src/app.ts`](apps/api/src/app.ts) 注册为 `APP_GUARD`）：拦截所有请求（含公开接口）。如果带了有效 Cookie，就读取 Hash 并**重置 30 分钟滑动 TTL**，把用户挂到 `request.user`；如果 Cookie 格式畸形则直接返回 `401`；未登录用户放行去公开页面。
   - **第 2 层 · 路由 `SessionGuard`**（`@SignedIn()`）：仅检查 `request.user` 是否存在，**不再重复访问 Redis 或数据库**。

---

### 场景二：高并发秒杀（Lua 原子扣减 + Redis Stream 异步落库）

**实现位置**：[`apps/api/src/seckill/redis-seckill.store.ts`](apps/api/src/seckill/redis-seckill.store.ts)、[`apps/api/src/seckill/seckill-order.consumer.ts`](apps/api/src/seckill/seckill-order.consumer.ts)

**为什么不能直接用 PostgreSQL 扛秒杀？**
直接用数据库事务 + `FOR UPDATE SKIP LOCKED` 抢 20 份库存时，高并发请求会在连接池与行锁上排队，单次调用 P95 近 90 ms。

**本项目升级后的“同步削峰 + 异步落库”全链路：**

```text
[同步主链路 · 约 4 ms 即返回用户]
  用户点击抢码
    → RedisIdWorker 生成 64 位全局唯一订单号 orderId
    → 执行单段 Lua 原子脚本 (CLAIM_SCRIPT)：
         1. 校验 Hash(claims) 是否已领过（已领则幂等返回原兑换码与原订单号）
         2. RPOP 从 List(codes) 原子弹出 1 个兑换码（为空则返回售罄）
         3. 写入 Hash(claims) 与 Hash(orders)
         4. XADD 将 { campaignId, userId, code, orderId } 追加到 Redis Stream
    → 立即返回兑换码与 orderId

[后台异步消费链路 · 最终一致性 + 崩溃自愈]
  SeckillOrderConsumer（独立阻塞连接 · 消费组 seckill-orders）
    → XREADGROUP 持续拉取新订单消息
    → RedisLockService 按 (campaignId, userId) 加 Watchdog 分布式锁
    → 开启 PostgreSQL 事务：幂等更新 seckill_codes 并插入 seckill_orders
    → 提交成功后执行 XACK 确认消息
    → 若进程崩溃或落库异常：重启/重试时扫描 Pending-List（偏移量 '0'）自动补齐，零丢单
```

**额外可靠性保障**：
- **Redis 冷启动自动回填**：当 Redis 重启或空库时，首次请求会自动查询 PostgreSQL 中的未领与已领记录，通过原子 Lua `INIT_SCRIPT` 一次性同步回 Redis，杜绝重启后重复发放或超卖。

#### 秒杀压测对比（100 并发 × 2,000 次尝试，5 轮交替，每轮精准发出 20 份）

压测脚本见 [`scripts/benchmark-seckill.mjs`](scripts/benchmark-seckill.mjs)：

| 指标 | PostgreSQL（行锁事务） | Redis（Lua 原子脚本） | 对比结果 |
| --- | ---: | ---: | --- |
| **中位吞吐量** | 2,770.54 req/s | **40,168.37 req/s**（峰值 54,993） | **14.50× 提升** |
| **单次调用 P95 延迟** | 89.15 ms | **4.08 ms** | **降低 95.4%** |
| **正确性（5 轮合计）** | 每轮 20 成功 / 0 超卖 / 0 错误 | 每轮 20 成功 / 0 超卖 / 0 错误 | 完全一致 |

---

### Redis Key 命名速查表

令 `F = steam-forum:{<db>}`、`S = steam-seckill:{<db>-cs2-free-20}`（本地主库 `<db>` 为 `postgres`）：

| Key 模式 | 数据结构 | TTL | 用途 |
| --- | --- | --- | --- |
| `F:session:{tokenSha256}` | `Hash` | 1800s（滑动续期） | 登录用户共享会话（`id` / `username` / `role`） |
| `F:library:v1:{userId}:{libraryVersion}` | `String` (JSON) | 600s | 个人游戏库偏好画像与个性化推荐结果缓存（按用户版本号隔离，防旧请求回填覆盖） |
| `F:icr:seckill:YYYY:MM:DD` | `String` (Int) | 48h | `RedisIdWorker` 每日序列号计数器 |
| `S:ready` | `String` (`"1"`) | 持久 | 标记库存是否已从 PostgreSQL 回填到 Redis |
| `S:pool` | `List` | 持久 | 剩余可抢模拟兑换码库存池（`RPUSH` / `RPOP`） |
| `S:claims` | `Hash` | 持久 | `userId → code` 一人一单判重表 |
| `S:orders` | `Hash` | 持久 | `userId → orderId` 64 位订单号映射 |
| `S:stream` | `Stream` | 持久 | 待异步落库至 PostgreSQL 的订单队列（消费组 `seckill-orders`） |
| `S:lock:persist:{userId}` | `String` (ownerToken) | 10s（Watchdog 续期） | 后台消费者按用户加锁，防止重复并发写库 |

---

## 仓库目录导览

```text
apps/
  api/src/
    app.ts                NestJS 根模块、全局守卫与 /api/health
    database.ts           PostgreSQL pg.Pool 连接池与事务封装
    redis/                全局 RedisModule（连接、Watchdog 分布式锁、64 位 ID 生成器）
    auth/                 基于 Redis Hash + 双层守卫的认证与会话管理
    games/                游戏分页、筛选、模糊搜索与详情聚合（直查 PostgreSQL 索引）
    forum/                帖子与回复 CRUD 及权限控制
    library/              个人游戏库、游玩进度/评分/历史记录与版本化缓存推荐
    seckill/              Lua 原子抢码、Redis Stream 消费组与 PG 异步持久化
  web/                    Nuxt 4 前端（目录页、详情页、社区发帖、个人游戏库、秒杀页）
packages/contracts/       前后端共享 TypeScript 契约定义
data/                     PostgreSQL schema、001–010 增量迁移脚本与源 CSV
docs/                     项目文档、课程论文骨架与期末展示页（final-presentation.html）
tests/                    API、个人游戏库、秒杀并发、Redis 特性与展示页 Playwright 测试
scripts/                  迁移脚本（apply-seckill/apply-library）与压测脚本（秒杀 / 索引写放大）
```
