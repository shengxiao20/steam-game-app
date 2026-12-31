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

**摘要**：围绕 Kaggle 上 151,175 款真实 Steam 游戏数据集，本文设计并实现了集游戏多维检索、社区互动、个人游戏库与推荐系统及限量秒杀于一体的全栈应用，探究混合数据库架构下的建模与性能优化方法。系统以 PostgreSQL 为规范化主存储，综合应用连接池、B-Tree、`pg_trgm` GIN、部分索引、双向复合索引及延迟关联分页优化复杂检索；以 Redis 承载共享会话、版本化缓存及基于 Lua 原子脚本与 Stream 消费组的高并发秒杀削峰。5轮 × 100并发 × 2000 次请求压测结果表明：优化后模糊检索吞吐最高提升 53.8×；Redis 秒杀吞吐较数据库行锁方案最高提升 14.5× 且零超卖；索引读写对照实验进一步揭示了二级索引在加速查询的同时带来数据写入性能受限的权衡考虑。

**关键词**：数据库规范化；PostgreSQL；索引优化；Redis；高并发秒杀；读写性能权衡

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

本系统依托来源于 Kaggle 的真实 Steam 游戏目录与用户评论数据集构建。原始数据共 222,604 行，存在多值文本挤在同一列、重复记录及字段缺失等问题；经清洗、去重与规范化拆分后，最终入库 **151,175 款**有效游戏，并衍生出 **1,181,474 行**游戏与标签关联记录（`game_tags`）及 **716,782 行**游戏与分类关联记录（`game_categories`），构成了一个规模适中、多对多关联密集的真实业务数据集。

围绕该数据集，系统选取 **PostgreSQL 14** 作为关系型主数据库，支撑四类核心业务场景：
1. **游戏目录多维检索与分页**：支持按类型、平台、标签及是否免费组合筛选，同时提供关键词模糊搜索以及按评价总数、好评率、发售日期排序翻页，属于典型的**高并发读多写少、多表关联密集**的查询场景；
2. **游戏社区讨论与审核管理**：支持面向单款游戏的发帖、单层回复、作者软删除及管理员隐藏操作，对账号外键约束、状态完整性及高频可见性过滤提出较高要求；
3. **个人游戏库管理与偏好推荐**：支持用户维护愿望单、已拥有记录、个人评分与浏览历史，并基于历史偏好实时聚合生成个性化推荐，需要兼顾**幂等写入、并发防覆盖与多维统计分析**；
4. **限量兑换码秒杀最终落库**：面向限量 20 份免费游戏兑换码的抢购活动，负责最终订单持久化，并用数据库唯一约束为一人一单做最后一道防线。

### 2.2 数据库表结构设计与分域总览

在关系型数据库设计中，若把所有业务数据混放在一张宽表里，不仅会产生大量重复存储，而且修改名称或扩展功能时极易引发数据不一致。本系统在 PostgreSQL 中独立建立 `steam_forum` Schema，共包含 **26 张表**与 **58 个生效索引**，涵盖主键、唯一约束、复合 B-Tree、反向关联、`pg_trgm` GIN 三元组及部分索引。

按业务职责与数据生命周期，26 张表划分为原始导入与迁移、游戏核心与多对多字典、社区与账号、个人游戏库与偏好、秒杀活动与订单五大业务域，图 2-1 展示了它们之间的核心实体关系：

![图 2-1 steam_forum 核心数据库分域 ER 关系图](diagrams/fig2-1-er.png)

*图 2-1 `steam_forum` 核心数据库分域 ER 关系图（5 大业务域 · 26 张表 · 58 个索引）*

---

### 2.3 核心增删改查（CRUD）与分析类 SQL 语句

围绕上述四大业务场景，本节选取五类代表性 SQL，并在本地 PostgreSQL 上通过 `EXPLAIN ANALYZE` 实测执行耗时。

#### 1. 多维筛选：半连接 `EXISTS` 避免行倍增
同时按多个多对多属性（如类型和平台）筛选游戏时，若直接把主表 `games` 与多张关联表做 `JOIN`，一款同时命中多个类型和平台的游戏会被排列组合成多行重复记录，迫使外层额外做耗时的 `DISTINCT` 去重。半连接（`EXISTS`）只向关联表问一个“是否存在至少一条匹配记录”的是非题——命中第一条就立刻停手，既不放大结果集也无需去重。在本系统筛选 `Action` 类型且支持 `linux` 平台的游戏时，结合双向复合索引实测耗时仅 **0.150 ms**：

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

#### 2. 模糊搜索与分页：延迟关联分页
传统深分页（如翻到第 100 页 `LIMIT 24 OFFSET 2000`）往往要先把前 2,024 行的完整展示字段全部捞出排序，再扔掉前 2,000 行，白白搬运大量无用数据。**延迟关联分页**把查询拆成两步，先用物化公用表表达式（`WITH page_keys AS MATERIALIZED`）只筛出当前页的 24 个整型主键 `steam_appid`，外层再拿这 24 个主键回表取完整字段。在目录页搜索关键词 `Counter` 并按评价数排序分页时，实测单次耗时 **12.556 ms**：

```sql
WITH page_keys AS MATERIALIZED (
    SELECT g.steam_appid
    FROM steam_forum.games g
    JOIN steam_forum.game_steam_review_stats s ON s.steam_appid = g.steam_appid
    WHERE g.name ILIKE '%Counter%'
    ORDER BY s.total_reviews DESC, g.steam_appid ASC
    LIMIT 24 OFFSET 0
)
SELECT g.steam_appid, g.name, g.release_date, s.total_reviews, s.positive_percentage
FROM page_keys p
JOIN steam_forum.games g ON g.steam_appid = p.steam_appid
JOIN steam_forum.game_steam_review_stats s ON s.steam_appid = p.steam_appid
ORDER BY s.total_reviews DESC, g.steam_appid ASC;
```

#### 3. 新增与更新：`UPSERT` 幂等写入与乐观锁控制
若先查询记录是否存在再决定插入或更新，并发请求下容易冲突；**`UPSERT`（`INSERT ... ON CONFLICT DO UPDATE`）把“不存在则新增、已存在则更新”合成一条原子语句，天然保证幂等。为避免用户多标签页同时修改导致后提交悄悄覆盖先提交，系统配合**乐观锁**：写入前校验记录版本号，一致才提交并递增版本号，否则返回 `409` 冲突。个人游戏库更新愿望单、游玩进度与收藏状态即采用此写法：

```sql
INSERT INTO steam_forum.user_games AS old
    (user_id, steam_appid, library_status, play_status, is_favorite, personal_note, version, completed_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $4 = 'completed' THEN now() END)
ON CONFLICT (user_id, steam_appid) DO UPDATE SET
    library_status = excluded.library_status,
    play_status    = excluded.play_status,
    is_favorite    = excluded.is_favorite,
    personal_note  = excluded.personal_note,
    version        = excluded.version,
    updated_at     = now(),
    completed_at   = CASE WHEN excluded.play_status = 'completed'
                          THEN coalesce(old.completed_at, now()) END;
```

#### 4. 删除：社区软删除与历史记录物理删除
**软删除**不真正移除数据行，而是写入 `deleted_at` 删除时间以保留审核与溯源记录；为了防止已删数据堆积拖慢日常查询，系统在帖子表上只对“未删除且未隐藏”的行建立部分索引，让已删帖子自动移出活跃目录。而个人浏览历史无需长期审计，用户清空时直接执行**物理删除**释放空间：

```sql
-- 社区帖子软删除（保留记录，自动移出活跃部分索引）
UPDATE steam_forum.threads
SET deleted_at = NOW(), updated_at = NOW()
WHERE id = $1 AND author_id = $2 AND deleted_at IS NULL;

-- 个人浏览历史物理清空
DELETE FROM steam_forum.user_game_history WHERE user_id = $1;
```

#### 5. 数据分析与推荐聚合查询
- **热门高口碑游戏 Top 10**：按评价总数降序关联主表与统计表，直接沿复合 B-Tree 索引顺序取前 10 条，跳过全表排序，实测仅 **0.133 ms**。
- **按游戏类型全量聚合分析**：用 `GROUP BY` 分组并配合条件聚合 `COUNT(*) FILTER (WHERE g.is_free)`，一次扫描同时算出各类型游戏数量、免费占比与平均好评率。执行时 PostgreSQL 自动开启双进程并行哈希连接与并行聚合，实测总耗时 **165.892 ms**，得到全库真实分布（表 2-1）：

```sql
SELECT genre.name AS genre_name,
       COUNT(*)::int AS game_count,
       ROUND(100.0 * COUNT(*) FILTER (WHERE g.is_free) / COUNT(*), 1) AS free_pct,
       ROUND(AVG(s.positive_percentage)::numeric, 1) AS avg_positive_pct
FROM steam_forum.games g
JOIN steam_forum.game_steam_review_stats s ON s.steam_appid = g.steam_appid
JOIN steam_forum.game_genres gg ON gg.steam_appid = g.steam_appid
JOIN steam_forum.genres genre ON genre.id = gg.genre_id
GROUP BY genre.name
ORDER BY game_count DESC
LIMIT 8;
```

| 游戏类型（`genre_name`） | 游戏数量 | 免费游戏占比（%） | 平均好评率（%） |
| --- | ---: | ---: | ---: |
| Indie | 101,573 | 13.4 | 76.5 |
| Casual | 64,196 | 13.6 | 76.7 |
| Action | 55,698 | 14.4 | 75.2 |
| Adventure | 53,870 | 13.1 | 75.6 |
| Simulation | 31,975 | 11.8 | 71.7 |
| Strategy | 29,602 | 13.5 | 74.2 |
| RPG | 25,782 | 14.8 | 74.5 |
| Free To Play | 15,485 | 97.2 | 75.9 |

*表 2-1 基于 151,175 款真实 Steam 游戏的 Top 8 类型统计分析结果（实测耗时 165.892 ms）*

- **贝叶斯平滑个性化推荐**：若直接按好评率排序，仅有 1 条好评的小众游戏会拿到 100% 好评并排在前面。**贝叶斯先验平滑**的做法是在真实评价中人为混入“100 条评价、70% 好评”的基准先验，即通过 `(positive_reviews + 70) / (total_reviews + 100.0)` 压低小样本虚高分数；本系统在此基础上叠加用户对类型、标签和开发商的历史偏好权重，输出 Top 48 推荐列表。

---

### 2.4 优化方案设计与多组运行时间对比

针对 151,175 行目录表的并发检索与翻页瓶颈，系统从连接管理、索引体系、分页路径与查询结构四个层面协同优化：

1. **连接池复用（上限 10 个连接）**：每来一个请求就临时建连再关闭，会反复消耗网络握手、身份认证与数据库进程创建开销。连接池预先维护一组长连接循环复用，并将上限设为 10（匹配数据库机器的 CPU 核心数），既消除建连抖动，又防止过多并发连接互抢 CPU。
2. **多类型组合索引体系**：
   - **复合 B-Tree 索引**：B-Tree 叶子节点天然按键值有序相连。在评价数、发售日期与游戏名上建复合 B-Tree 索引后，排序翻页直接顺着叶子链表取前 N 条，彻底省掉大表临时排序；
   - **`pg_trgm` GIN 三元组倒排索引**：普通 B-Tree 只认开头前缀，遇到两边带百分号的模糊搜索 `ILIKE '%Counter%'` 会失效退回全表扫描。GIN 索引把游戏名每 3 个连续字符切成片段建倒排表，查询时对多个片段的行号链表求交集，瞬间把候选范围从 15 万行压缩到几十行；
   - **双向复合索引**：复合索引遵循“最左前缀”规则，仅靠主键 `(steam_appid, tag_id)` 只能快速“由游戏查标签”。为 5 组多对多关联表补建反向索引 `(tag_id, steam_appid)` 后，“由标签筛游戏”同样秒出；
   - **部分索引**：建索引时加 `WHERE` 条件，只给活跃或高频关心的小部分数据编目录。系统对可见帖子/回复、用户收藏游戏和未领取兑换码均使用部分索引，有效减小了索引体积与写入开销。
3. **延迟关联分页**：两阶段先查 24 个主键再回表取完整字段，减少深分页的无效数据搬运。
4. **查询结构重写**：多维筛选用 `EXISTS` 替代多表直连去重；游戏详情页用彼此独立的子查询数组分别汇总标签、类型与开发商，避免多表拼接导致结果重复放大。

图 2-2 直观展示了复合 B-Tree 有序扫描、`pg_trgm` GIN 三元组位图交集以及延迟关联分页的执行原理：

![图 2-2 PostgreSQL 多类型索引查询建模与延迟关联分页原理图](diagrams/fig2-2-index-query.png)

*图 2-2 PostgreSQL 复合 B-Tree / `pg_trgm` GIN 索引查询建模与延迟关联分页原理图*

#### 多组对照压测结果与原因分析

为量化验证优化收益，我们在 151,175 行真实 `games` 表上开展了三组并发压测（**100 并发 × 2,000 请求/组，全程 0 错误**）：**方案 A** 每次查询单独建连且无二级索引；**方案 B** 启用 10 连接池但无二级索引；**方案 C** 同时启用 10 连接池与复合 B-Tree、`pg_trgm` GIN 索引。结果见表 2-2 与图 2-3：

| 搜索场景（`ILIKE '%词%'`） | 命中行数 | A：无连接池 req/s（P95） | B：10 连接池 req/s（P95） | C：连接池 + 002 索引 req/s（P95） | C vs A 吞吐提升 |
| --- | ---: | ---: | ---: | ---: | ---: |
| `Counter`（精确模糊） | 95 | 96.3（1278.6 ms） | 108.6（963.0 ms） | **2,718.3（31.6 ms）** | **28.2×**（P95 降 97.5%） |
| `zzzzzzzzzz`（无匹配） | 0 | 97.7（1282.8 ms） | 101.0（1030.8 ms） | **5,255.7（23.9 ms）** | **53.8×**（P95 降 98.1%） |
| `the`（高频宽匹配） | 19,575 | 131.7（1024.9 ms） | 168.7（753.7 ms） | **478.8（312.4 ms）** | **3.6×**（P95 降 69.5%） |
| `te`（仅 2 字符边界对照） | 24,830 | 129.8（1044.1 ms） | 168.1（730.7 ms） | 168.4（727.2 ms） | **1.3×**（退回顺序扫描） |

*表 2-2 三种方案在 4 类模糊搜索场景下的吞吐量与 P95 响应延迟对照（100 并发 × 2,000 请求/组）*

![图 2-3 PostgreSQL 模糊搜索三组方案性能对照](diagrams/fig2-3-benchmark-comparison.png)

*图 2-3 PostgreSQL 模糊搜索三组方案吞吐量与 P95 响应延迟对照图*

从实验数据可以总结出四条清晰的规律：
1. **只加连接池（B vs A）带来稳定但有限的提升**：连接复用省掉了频繁建连排队的消耗，但没有索引时每次查询仍需逐行扫完 15 万条记录，核心扫描瓶颈尚未解除。
2. **精准词与无匹配词（`Counter` / `zzzzzzzzzz`）实现 28.2× 与 53.8× 爆发式提速**：GIN 索引对多个 3 字符倒排链表求交集后，直接把候选集压到 95 行甚至 0 行（无匹配时几乎无需回表），P95 延迟从 1 秒多骤降至二三十毫秒（下降 97.5%–98.1%）。
3. **高频宽匹配词（`the`）加速回落至 3.6×**：虽然走上了索引，但该词命中近 2 万行（占全表 12.9%），后续回表取数据与排序的工作量很大，稀释了索引定位省下的时间。
4. **2 字符短词（`te`）几乎无加速（168.1 → 168.4 req/s）**：因为 `pg_trgm` 按 3 字符切片，2 个字符切不出有效三元组，优化器只能放弃索引退回全表扫描。这组边界对照直观说明：**任何索引都有适用边界，必须结合查询区分度与底层原理合理选型**。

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

1. 数据集来源：https://www.kaggle.com/datasets/hubertsidorowicz/steam-games-dataset-daily-updates?select=steam_games_reviews.csv

