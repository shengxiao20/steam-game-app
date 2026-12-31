# 基于 Steam 游戏社区与高并发秒杀系统的数据库设计与性能优化研究

> **提交与排版自检清单（转 Word 定稿前核对）**
> - **电子版文件名**：`2026年数据库课程报告 2023级—组号.docx`（或 `.pdf`）
> - **提交截止时间**：2027 年 1 月 8 日 18:00 前
> - **提交形式**：电子版（邮件提交）+ 纸质版（**每位小组成员手写签名**）
> - **排版规范**：正文宋体小四、行间距 20 磅、首行缩进 2 字符；总字数不少于 3000 字

---

## 基本信息与小组成员分工

- **课程名称**：数据库系统原理（课程论文报告）
- **小组编号**：`2023级—第【待填】组`
- **依托项目**：Game Commons（`steam-game-app`）——Steam 游戏目录、社区、个人游戏库与高并发秒杀系统
- **技术栈**：PostgreSQL 14 + Redis 8 + NestJS + Nuxt 3

| 姓名 | 学号 | 负责模块与具体工作分工（尽量写细到具体表/接口/实验/章节） | 纸质版签名位置 |
| --- | --- | --- | --- |
| 【成员1】 | 【学号】 | 例：PostgreSQL 分域建模（`schema.sql`、`001`–`008`）、索引设计与连接池/索引查询压测、论文第一/二章撰写 | |
| 【成员2】 | 【学号】 | 例：Redis 共享会话、秒杀 Lua 原子脚本与 Stream 异步落库、PG vs Redis 秒杀对比压测、论文第三章撰写 | |
| 【成员3】 | 【学号】 | 例：个人游戏库与推荐模块（`009`–`010`）、索引读写性能差异压测（`benchmark-index-write.mjs`）、论文第四/五章与图表排版 | |

---

## 摘要与关键词 ==🔴（胡浩轩）==

- **摘要写作要点（约 250–300 字）**：
  1. 背景：围绕 151,175 款真实 Steam 游戏数据集，构建集游戏检索、社区互动、个人游戏库及限量秒杀于一体的全栈应用。
  2. 方法：以 PostgreSQL 承载规范化主存储与复杂多维检索，引入连接池、B-Tree/GIN/部分/双向复合索引与延迟关联分页；以 Redis 承载共享会话、缓存与高并发秒杀削峰（Lua + Stream）。
  3. 结果：概括核心量化对比（查询吞吐最高提升 53.8×、秒杀吞吐提升 14.5× 且零超卖、索引读写开销权衡规律）。
- **关键词**：数据库规范化；PostgreSQL；索引优化；Redis；高并发秒杀；读写性能权衡

---

## 一、数据库规范化理论与数据错误排查 ==🟠（崔庆春）

> 对应题目要求 `1)`：为什么需要做数据库规范化？什么情况下规范化会降低数据库系统性能？一个运行中的数据库系统出现数据错误应该从哪几个方面查找原因？

### 1.1 为什么需要做数据库规范化
- **理论核心**：通过满足 1NF/2NF/3NF/BCNF，消除数据冗余与三类异常（插入异常、更新异常、删除异常），保证单一事实来源（Single Source of Truth）。
- **结合 `steam-game-app` 实例说明**：
  - 源 CSV（222,604 行原始记录）中，每款游戏的类型（Genre）、平台（Platform）、标签（Tag）、开发商/发行商（Company）均为多值嵌套文本。
  - 若直接塞在一张宽表里，会出现大量重复字符串、修改公司/标签名称时需全表更新、且难以按单一维度精准统计。
  - 本项目拆分为 `games` 核心表 + 5 组“字典表 + 关联表”（`genres/game_genres`、`platforms/game_platforms`、`categories/game_categories`、`companies/game_companies`、`tags/game_tags`），彻底消除更新异常。

### 1.2 什么情况下规范化会降低数据库系统性能
- **核心矛盾**：规范化提升写一致性与空间利用率，但把原本在一行的属性拆散到多张表，在**读多写少、高并发列表展示、多维统计聚合**场景下会带来显著开销：
  1. **多表 `JOIN` 成本升高**：查询一款游戏详情需要关联多个多对多表（本项目 `game_tags` 达 1,181,474 行、`game_categories` 达 716,782 行），关联路径过长会导致优化器估算偏差或大量随机 I/O。
  2. **排序与分页难以直接走单表索引**：当筛选条件与排序字段分散在不同规范化表中时，往往需要先连接产生大量中间结果集再排序（Filesort / External Merge）。
  3. **高频聚合计算重复执行**：例如每次打开目录页都实时 `COUNT(*)` 统计某游戏评价数或好评率，会拖垮主库。
- **本项目中的反规范化与折中实践**：
  - 将高频排序的评价统计独立为 1:1 预聚合表 `game_steam_review_stats`（避免实时扫 `game_source_reviews` 聚合）；
  - 保留 `raw_games` / `import_batches` 原始快照表便于溯源，而在线查询走规范化表；
  - 个人游戏库使用 `users.library_version` 版本号字段配合 Redis 缓存，减少重复画像聚合。

### 1.3 运行中数据库系统出现数据错误的排查维度
- **分层排查框架（结合本项目真实防线展开）**：
  1. **数据源与导入清洗层**：原始 CSV 编码、脏数据、重复导入或半截失败 → 排查 `import_batches` 中的 `source_sha256`、`quality_report` 与 `raw_games` 原始文本。
  2. **Schema 约束与迁移层**：是否缺失 `NOT NULL`、`CHECK`、外键或唯一约束，或者不同环境迁移脚本未对齐 → 排查 `schema_migrations` 版本与 SHA-256 校验，检查 `CHECK` 约束（如 `user_games` 的进度/归属合法性检查）与唯一索引（如 `seckill_orders_one_per_user`）。
  3. **应用逻辑与 SQL 编写层**：条件漏写、多表 `JOIN` 导致行倍增（笛卡尔积放大统计值，本项目用 `EXISTS` 和独立子查询 `ARRAY(...)` 规避）、软删除条件（`deleted_at IS NULL`）遗漏。
  4. **事务与并发控制层**：竞态条件（超卖、覆盖写/丢失更新）、事务隔离级别不足 → 排查是否加行锁（`FOR UPDATE`）或乐观锁版本校验（如个人游戏库写入校验 `version`，冲突返回 `409`）。
  5. **缓存与异步链路一致性层**：数据库与 Redis 数据不一致、消息丢失或重复消费 → 排查 Redis Key 命名空间隔离、缓存失效/版本键策略（`library_version`）、Redis Stream Pending-List 未确认消息与崩溃回填逻辑。
  6. **运维与存储故障层**：磁盘满、连接中断、主从延迟、误执行无 `WHERE` 的 `UPDATE/DELETE` → 排查数据库 WAL 日志、慢查询/错误日志及 `pg_dump` 备份快照。

---

## 二、关系型数据库（PostgreSQL）应用与查询优化（建议 1600–2000 字）==🔴胡浩轩==

> 对应题目要求 `2)`：根据 PJ 报告中选择数据集、问题应用场景，选取一种关系型数据库进行数据增删改查和分析的操作，并给出相应操作的 SQL 语句，以及优化方案，记录运行时间及其多种对比（用图表进行展示），并分析原因。

### 2.1 数据集与业务应用场景
- **数据集**：真实 Steam 游戏目录与评论数据集（`data/steam_games.csv`、`data/steam_games_reviews.csv`），清洗入库 **151,175 款**游戏（原始记录 222,604 行），关联标签记录 118 万+ 行、分类记录 71 万+ 行。
- **核心业务场景**：
  1. 游戏目录多维筛选（按类型/平台/标签/价格）、实时模糊搜索（`ILIKE`）与排序分页；
  2. 社区发帖、单层回复、软删除与管理员隐藏；
  3. 个人游戏库管理（愿望单/已拥有/评分/浏览历史）与偏好推荐；
  4. 限量 20 份兑换码的高并发秒杀落库。

### 2.2 数据库表结构设计与分域总览
- **表规模说明**：`steam_forum` schema 经 `schema.sql` 与 `001`–`010` 增量迁移演进，当前共 **26 张表**（原 001–008 为 23 张表 / 51 个索引；009–010 新增 `user_games`、`user_ratings`、`user_game_history` 3 张表及 4 个业务索引，【待核对：用 `pg_indexes` 查询当前本地库准确生效索引总数】）。
- **分域汇总表**：
  - 原始导入与迁移域：`import_batches`、`raw_games`、`schema_migrations`
  - 游戏核心与多对多字典域：`games`、`game_steam_review_stats`、`game_source_reviews` + 5 组字典/关联表
  - 社区与账号域：`users`、`sessions`、`threads`、`replies`
  - 个人游戏库域：`user_games`、`user_ratings`、`user_game_history`
  - 秒杀活动与订单域：`seckill_campaigns`、`seckill_codes`、`seckill_orders`
- **【图表占位 · 图 2-1】**：`steam_forum` 核心 ER 关系图（可直接引用或重绘 `data/database-er.svg`，补充个人游戏库 3 张表）。

### 2.3 核心增删改查（CRUD）与分析类 SQL 语句
> 本节挑选项目真实业务 SQL，覆盖 **增（INSERT）、删（DELETE / 软删除）、改（UPDATE）、查（多维筛选/模糊搜索/分页）、分析（聚合统计/偏好推荐）** 五类，并简述每条语句的业务含义。

1. **查询（多维筛选 + 避免行倍增）**：按类型与平台筛选游戏（`EXISTS` 替代多表直接 `JOIN`，摘自 `sql/queries.sql`）
   ```sql
   SELECT g.steam_appid, g.name, g.release_date
   FROM steam_forum.games g
   WHERE EXISTS (
       SELECT 1 FROM steam_forum.game_genres gg
       JOIN steam_forum.genres genre ON genre.id = gg.genre_id
       WHERE gg.steam_appid = g.steam_appid AND genre.name = 'Action'
   ) AND EXISTS (
       SELECT 1 FROM steam_forum.game_platforms gp
       JOIN steam_forum.platforms platform ON platform.id = gp.platform_id
       WHERE gp.steam_appid = g.steam_appid AND platform.name = 'linux'
   )
   ORDER BY g.steam_appid
   LIMIT 10;
   ```
2. **查询（实时模糊搜索 + 延迟关联分页）**：从 `apps/api/src/games/games.service.ts` 摘录 `WITH page_keys AS MATERIALIZED (...)` 核心 SQL（【待补：贴出精简版 SQL】）。
3. **新增与更新（UPSERT + 乐观锁版本控制）**：社区发帖 `INSERT INTO steam_forum.threads ...` 及个人游戏库 `INSERT INTO steam_forum.user_games ... ON CONFLICT (user_id, steam_appid) DO UPDATE ...`（配合 `users.library_version` 事务更新）。
4. **删除（软删除 vs 物理删除）**：论坛帖子软删除 `UPDATE steam_forum.threads SET deleted_at = NOW() WHERE ...`（配合部分索引 `WHERE deleted_at IS NULL AND hidden_at IS NULL`）以及个人浏览历史清空 `DELETE FROM steam_forum.user_game_history WHERE user_id = $1`。
5. **数据分析查询**：
   - 热门高口碑游戏 Top 10 统计（`games JOIN game_steam_review_stats ORDER BY total_reviews DESC`）；
   - 按游戏类型/年份统计游戏数量、免费占比与平均评分（`GROUP BY` + `COUNT` + `AVG` + `FILTER`）【待补：执行 `EXPLAIN ANALYZE` 并记录耗时】；
   - 基于个人游戏库与标签权重的个性化推荐评分聚合查询（贝叶斯先验平滑：100 条、70% 好评先验）。

### 2.4 优化方案设计与多组运行时间对比
- **四项核心优化手段**：
  1. **连接池复用（`pg.Pool`，max=10）**：消除高并发下 TCP/认证/后端进程反复创建销毁的抖动。
  2. **多类型组合索引体系**：
     - 复合 B-Tree 索引（`steam_review_popularity_idx`、`games_release_appid_idx`、`games_name_appid_idx`）消除大表排序；
     - `pg_trgm` GIN 三元组倒排索引（`games_name_trgm_idx`）加速左模糊 `ILIKE '%keyword%'`；
     - 双向复合索引（5 组多对多表正向主键 + 反向 `_reverse_idx`）兼顾正向详情与反向筛选；
     - 部分索引（Partial Index，如 `threads_game_idx`、`user_games_favorites_idx`、`seckill_codes_available_idx`）缩小索引体积。
  3. **延迟关联分页（`WITH page_keys AS MATERIALIZED`）**：先在索引中拿到 24 个主键，再回表拉取完整字段，避免深分页无效回表。
  4. **查询重写**：用 `EXISTS` 替代多对多 `JOIN + DISTINCT`，用独立 `ARRAY(SELECT ...)` 避免详情查询结果集笛卡尔膨胀。

- **三组对照实验数据**（100 并发 × 2,000 请求/组，0 错误，151,175 行真实数据，数据来源：项目 `README.md` / `benchmarks/pool-strategies-rerun-20261126.md`，【待核对是否需用最新环境重跑】）：

| 搜索场景（`ILIKE '%词%'`） | 命中行数 | A：无连接池 req/s（P95） | B：10 连接池 req/s（P95） | C：连接池 + 002 索引 req/s（P95） | C vs A 吞吐提升 |
| --- | ---: | ---: | ---: | ---: | ---: |
| `Counter`（精确模糊） | 95 | 96.3（1278.6 ms） | 108.6（963.0 ms） | **2,718.3（31.6 ms）** | **28.2×**（P95 降 97.5%） |
| `zzzzzzzzzz`（无匹配） | 0 | 97.7（1282.8 ms） | 101.0（1030.8 ms） | **5,255.7（23.9 ms）** | **53.8×**（P95 降 98.1%） |
| `the`（高频宽匹配） | 19,575 | 131.7（1024.9 ms） | 168.7（753.7 ms） | **478.8（312.4 ms）** | **3.6×** |
| `te`（仅 2 字符边界对照） | 24,830 | 129.8（1044.1 ms） | 168.1（730.7 ms） | 168.4（727.2 ms） | **1.3×**（退回顺序扫描） |

- **【图表占位 · 图 2-2】**：三种方案在 4 类搜索场景下的吞吐量（req/s）分组柱状图。
- **【图表占位 · 图 2-3】**：三种方案在 4 类搜索场景下的 P95 响应延迟（ms）对比图（建议对数坐标或双子图）。
- **原因深度分析**：
  - 为什么 B 比 A 稳步提升 3.4%–29.5%、P95 降 20%–30%？（连接复用减少建连排队，但底层仍是全表 `Seq Scan`）。
  - 为什么 C 在 `Counter` / `zzzzzzzzzz` 上暴涨几十倍？（GIN 倒排位图交集直接过滤到 0–97 条候选，单次查询 0.865 ms）。
  - 为什么 `the` 提升幅度回落到 3.6×？（命中近 2 万行，回表与排序开销占主导）。
  - 为什么 `te` 几乎无加速？（`pg_trgm` 按 3 字符切片，2 字符无法生成有效 trigram，优化器退回 `Seq Scan`——借此说明**索引不是银弹，必须认清适用边界**）。

---

## 三、非关系型数据库（Redis）应用与实践  ==🟣王希乔==

> 对应题目要求 `3)`：选取一种非关系型数据库进行数据增删改查和分析的操作，并给出相应操作的说明；（本项为可选）

### 3.1 选型理由与业务分工
- **为什么引入 Redis 8**：PostgreSQL 擅长复杂条件检索与强一致落盘，但在高频会话鉴权、缓存加速以及瞬时高并发限量秒杀场景下，磁盘 I/O 与行锁排队会成为瓶颈。
- **命名空间隔离设计**：Key 统一带数据库前缀 `steam-forum:{<db>}:...` 与 `steam-seckill:{<db>-cs2-free-20}:...`，避免主库与测试库互相污染。

### 3.2 核心数据结构与 CRUD / 分析操作说明
> 按 Redis 常见操作（增、删、改、查、状态统计分析）给出命令/脚本逻辑与业务解释：

1. **共享会话管理（Hash + 滑动 TTL）**：
   - 增/改：登录时 Lua 原子执行 `HSET` 写入 `{id, username, role}` 并 `EXPIRE 1800`；
   - 查与续期：全局 `SessionRefreshGuard` 读取 `HGETALL` 并刷新 30 分钟 TTL；
   - 删：登出或重复登录轮换时 `DEL` 旧会话 Key。
2. **个人推荐缓存与一致性（String/JSON + 版本号 Key）**：
   - Key 绑定 `users.library_version`（TTL 600s），避免旧请求回填覆盖新数据；Redis 异常时优雅降级回退 PostgreSQL。
3. **高并发秒杀核心链路（List + Hash + Stream + Lua + 分布式锁）**：
   - 查/分析库存与消费状态：`LLEN` 查剩余库存、`HLEN` 查已领取人数、`XLEN` / `XPENDING` 分析异步落库队列积压与待恢复消息；
   - 原子扣减（增/改/删一体化）：单段 Lua 脚本 `CLAIM_SCRIPT` 串行完成 `HEXISTS`（防重复领）→ `RPOP`（原子出码防超卖）→ `HSET`（记录领取与 64 位 `RedisIdWorker` 订单号）→ `XADD`（写入 Redis Stream 异步落库）；
   - 后台异步消费与容错：独立阻塞连接 `XREADGROUP` 消费 + Watchdog 分布式锁（`SET key token NX PX ttl` + Lua 安全解锁）+ Pending-List 崩溃自愈 + 冷启动自动从 PG 回填。
- **【图表占位 · 图 3-1】**：秒杀“同步 Lua 削峰 + Redis Stream 异步落库”架构时序图。

### 3.3 关系型 vs 非关系型高并发秒杀性能对比
- **实验设置**：100 虚拟用户并发 × 每人 20 次尝试（共 2,000 请求/轮），5 轮交替，限量 20 份兑换码（脚本：`scripts/benchmark-seckill.mjs`，数据来源：`README.md` / `benchmarks/seckill-redis-comparison.md`）：

| 对比维度 | PostgreSQL（行锁事务 `FOR UPDATE SKIP LOCKED`） | Redis（Lua 原子脚本 + Stream） | 对比结论 |
| --- | ---: | ---: | --- |
| 中位吞吐量 | 2,770.54 req/s | **40,168.37 req/s**（峰值 54,993） | 提升 **14.50×** |
| 单次调用 P95 延迟 | 89.15 ms | **4.08 ms** | 降低 **95.4%** |
| 正确性校验（5 轮） | 20 成功 / 0 超卖 / 0 错误 | 20 成功 / 0 超卖 / 0 错误 | 强一致兜底一致 |

- **【图表占位 · 图 3-2】**：PostgreSQL 与 Redis 秒杀吞吐量与 P95 延迟双指标对比图。
- **原因分析**：Redis 单线程内存执行 Lua 脚本避免网络往返与锁竞争，将耗时的磁盘事务后移至异步消费组，再依靠 PostgreSQL 唯一约束实现最终一致性兜底。

---

## 四、索引对数据查询与数据更新的性能差异测试  ==🟢李子宣==

> 对应题目要求 `4)`：使用索引进行测试在数据查询和数据更新时的差异；（本项为可选）
**（具体的测试数据这些在代码仓库和之前的ppt里都有了）**
### 4.1 实验设计与对照组
- **实验工具与数据基线**：基于项目自带压测脚本 `scripts/benchmark-index-write.mjs`，在隔离临时 Schema（`bench_idx_write_tmp.games_bench`）中复制 151,175 行真实 `games` 数据，设置 3 组对照：
  - **Group A**：仅主键（`steam_appid`），无 002 二级索引；
  - **Group B**：主键 + 2 个复合 B-Tree 索引（`name, steam_appid`、`release_date DESC NULLS LAST, steam_appid`）；
  - **Group C**：主键 + 2 个复合 B-Tree 索引 + 1 个 `pg_trgm` GIN 倒排索引（完整 002 索引）。
- **测试操作矩阵**：
  1. 查询侧：结合第二章 `Counter` / `the` 模糊检索及排序 Top-N 查询对比；
  2. 写入/更新/删除侧（脚本已覆盖 6 项指标）：
     - 顺序单行 `INSERT`（5,000 行）
     - 并发单行 `INSERT`（50 并发 / 10 连接池，10,000 行）
     - 批量 `unnest` `INSERT`（3 轮 × 5,000 行）
     - 按主键并发 `DELETE`（50 并发，10,000 行）
     - 非主键模糊条件 `DELETE ... WHERE name ILIKE $1`（100 批 × 5 行）
     - 删后 `VACUUM` 耗时与索引磁盘空间占用（`pg_indexes_size`）
  - *（注：如需补充显式 `UPDATE` 对比，可在脚本中增加“更新非索引列 vs 更新索引列 `name`”两组对照，观察 PostgreSQL HOT 更新机制是否生效。）*

### 4.2 实测结果对比（【待运行 `node scripts/benchmark-index-write.mjs` 填入真实数据】）

| 指标 | Group A（仅主键） | Group B（+2 B-Tree） | Group C（+2 B-Tree + GIN） | 变化趋势 |
| --- | ---: | ---: | ---: | --- |
| 索引占用空间（MB） | 【待测】 | 【待测】 | 【待测】 | 显著增加 |
| 顺序单行 INSERT（ops/s / P95） | 【待测】 | 【待测】 | 【待测】 | 写入变慢 |
| 并发单行 INSERT（ops/s / P95） | 【待测】 | 【待测】 | 【待测】 | 写放大加剧 |
| 批量 INSERT（rows/s） | 【待测】 | 【待测】 | 【待测】 | GIN 构建/合并开销大 |
| 按主键并发 DELETE（ops/s） | 【待测】 | 【待测】 | 【待测】 | 略微变化 |
| 模糊条件 DELETE（avg ms / 执行计划） | 【待测】 | 【待测】 | 【待测】 | **反而加速**（GIN 定位行） |
| 删后 `VACUUM` 清理耗时（ms） | 【待测】 | 【待测】 | 【待测】 | 延迟清理成本显著上升 |

- **【图表占位 · 图 4-1】**：A/B/C 三组在“查询加速倍数”与“写入吞吐保留率”上的对比图（直观体现读写权衡）。
- **【图表占位 · 图 4-2】**：三组索引空间占用与 `VACUUM` 清理耗时对比柱状图。

### 4.3 原因分析与工程结论
1. **为什么查询变快而写入变慢（写放大）**：每次插入或修改被索引列，数据库除写主表 Heap 和 WAL 外，还必须同步维护所有 B-Tree 叶子节点（可能触发页分裂）以及 GIN 的多条 trigram 倒排链表（一条游戏名会拆成数十个 3-gram 项）。
2. **为什么条件 `DELETE`（及条件 `UPDATE`）加索引后反而可能更快**：`DELETE/UPDATE` 分为“定位目标行 + 修改/标记死元组”两阶段。当 `WHERE` 条件靠 GIN 避免全表扫描时，定位阶段省下的时间远大于维护索引的成本。
3. **PostgreSQL MVCC 与 `VACUUM` 的隐性成本**：PostgreSQL 的 `DELETE/UPDATE` 不会立刻物理删除索引条目，而是留给 `VACUUM` 阶段统一清理死元组；索引越多，后台 `VACUUM` 扫描和 I/O 负担越重。
4. **工程选型原则**：读写比高的目录检索表大胆上复合索引与 GIN；高频写入表控制索引数量，优先使用部分索引（Partial Index）缩小维护范围；大批量导数时可先删二级索引、导完再重建。

---

## 五、总结与展望（建议 600–800 字）

> 对应题目要求 `5)`：总结和展望：发表本组对其他数据库及其发展的相关想法和展望。

### 5.1 本次项目实践总结
- 总结“**PostgreSQL 强一致主存储 + Redis 内存加速与异步削峰**”混合架构在 `steam-game-app` 中的协同价值；
- 回顾从“能跑起来”到“量化压测驱动调优”的收获（规范化与反规范化的取舍、索引适用边界与写放大权衡、并发控制与幂等兜底）。

### 5.2 对其他数据库及数据库技术发展趋势的展望
1. **分布式关系型数据库（NewSQL，如 TiDB、CockroachDB、OceanBase）**：在保留 SQL 与 ACID 事务的同时解决单机写入与容量上限，减少传统分库分表带来的业务入侵。
2. **HTAP 混合负载（交易与分析一体化）**：打破 OLTP 与 OLAP 之间漫长的 ETL 链路，让实时业务数据（如游戏评论、推荐画像）可直接在极低延迟下参与分析。
3. **多模与 AI 原生向量数据库（如 PostgreSQL `pgvector`、Milvus）**：结合本项目的游戏推荐场景展开——当前项目采用基于标签/类型权重的规则匹配，未来可引入 `pgvector` 将游戏简介与评论转化为语义向量，在同一个 PostgreSQL 引擎内实现“结构化条件过滤 + 语义相似度检索”混合推荐。
4. **云原生与存算分离（如 Aurora、Neon）**：计算节点按流量弹性扩缩（适配秒杀类突增流量），存储层多副本自动容灾，大幅降低运维门槛。

---

## 六、参考文献

> 对应题目要求 `3)`：列出参考文献（以下为参考格式占位，定稿时按 GB/T 7714 统一编号并在正文中标注文内引用 `[1]`、`[2]` 等）。

1. 王珊, 萨师煊. 数据库系统概论（第 5 版）[M]. 北京: 高等教育出版社, 2014.
2. Abraham Silberschatz, Henry F. Korth, S. Sudarshan. Database System Concepts (7th Edition) [M]. McGraw-Hill Education, 2019.
3. PostgreSQL Global Development Group. PostgreSQL 14 Documentation: Indexes, pg_trgm, and Concurrency Control [EB/OL]. https://www.postgresql.org/docs/14/
4. Redis Ltd. Redis Documentation: Data Types, Lua Scripting, and Redis Streams [EB/OL]. https://redis.io/docs/
5. Martin Kleppmann. Designing Data-Intensive Applications [M]. O'Reilly Media, 2017.
6. 【待补充：1–2 篇关于 HTAP、NewSQL 或向量数据库 / `pgvector` 的中文或英文论文/技术文档】
