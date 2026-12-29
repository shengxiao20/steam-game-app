# 个人游戏库与个性化推荐

登录后打开 `/library`。第一次收藏未入库的游戏时，它会进入愿望单，转入已拥有后可以评分和修改进度。移除记录会清除进度、收藏和私人笔记，保留评分。可以在「已评分」中单独删除评分。「不感兴趣」中可取消忽略。浏览历史仅在登录后打开详情页时记录，同一款游戏五分钟内只记一次。

## 合并后部署

1. 保留原项目的 Node 22、Nuxt 4.4.2、NestJS、PostgreSQL 和 Redis。新模块没有额外 npm 依赖。确认数据库已应用 001 至 008，先用 pg_dump 备份。
2. 在项目根目录运行 `npm run db:library`。默认使用 `DATABASE_URL`，可通过进程环境变量 `MIGRATION_DATABASE_URL` 指定同一数据库的迁移账号。脚本按文件记录 SHA-256，重复执行时会核对已应用版本，不改写旧迁移。
3. 若应用与迁移账号分离，为应用账号授予三张新表上的 SELECT、INSERT、UPDATE、DELETE，以及 users 表上的 SELECT 和 library_version 列的 UPDATE。账号还需原有的用户注册、论坛等权限。
4. 执行 `npm run typecheck` 和 `npm run build`，重启 API 及 Web。开发时也可用 `npm run dev`。用原账号登录，无需重导游戏。
5. 如需回退，可先切回旧版应用，保留新增表与字段。若需恢复快照，请在空数据库中使用 pg_restore 校验后再切换连接。备份不包括 Redis，切换数据库后应重新登录。

## 数据模型和接口

- `009_user_library.sql` 新增 user_games、user_ratings、user_game_history。三张表以用户 ID 和游戏 ID 为联合主键。外键连接原有用户和游戏。数据库检查进度与归属、通关时间、评分及笔记长度。`010_library_indexes.sql` 增加归属排序、收藏部分索引、评分和历史索引。每次写入都有维护索引的成本。
- `apps/api/src/library` 使用 SessionGuard、CurrentUser 和 Database.transaction。身份来自会话，客户端不能指定用户 ID。`packages/contracts/library.d.ts` 定义前后端共享类型。页面复用原有 GameCard、AsyncPanel、PageNav 和主题变量。
- `GET /api/library` 返回分页记录和全库统计，支持 tab、progress、search、genre、platform、sort、page、limit。同一快照读取统计和列表。`GET /api/library/games?ids=730,570` 批量读取最多 50 款游戏的状态，避免目录逐卡请求。
- `GET /api/library/games/:appid` 返回个人记录。PUT 新建或更新，PATCH 修改已有记录。评分、笔记、收藏和进度合并保存，rating 传 null 清除评分。请求带上读取的字符串 version，未入库时为 0。DELETE 在查询参数中提供 version。移除后保留的评分通过 `DELETE /api/library/ratings/:appid` 删除。
- `POST /api/library/history/:appid` 记录访问，`DELETE /api/library/history` 清空个人历史。`GET /api/library/recommendations` 同时返回偏好和推荐，前端每批显示 8 款，最多 48 款。

## 推荐和一致性

收藏加 5 分，愿望单、在玩或通关加 2 分。9 至 10 分评价加 5，7 至 8 分加 3，1 至 4 分减 3。每次有效浏览加 0.5，单款上限 1.5。忽略的游戏不参与画像。按维度汇总后各取最多 8 个正向偏好，在维度内按最高权重归一化。

候选游戏按标签 40、类型 25、开发商 15、平台 5、口碑 15 加权。每个维度只计最高匹配，避免标签多的游戏天然占优。无数据的偏好维度从分母移除。口碑使用 100 条、70% 好评的先验平滑。无偏好时仅使用至少 100 条评价的游戏。排除已拥有、愿望单、已评分和忽略记录。匹配分不是概率。

写入先锁定用户行，在同一事务更新版本号和业务记录。记录版本不符返回 409，请刷新后重试。Redis 键包含原项目数据库命名空间、用户 ID 和偏好版本，过期时间 600 秒。旧请求回填旧键不会覆盖新版本。已发出的请求仍可能返回修改前的结果。缓存异常时推荐计算可回退到 PostgreSQL，但身份认证仍依赖 Redis。管理员直接更新游戏数据后，推荐最多可能继续使用旧缓存 10 分钟。

## 复测

使用具备游戏数据、AppID 730 和全部迁移的隔离库 library_verify，设置 LIBRARY_TEST_DATABASE_URL。不要指定日常运行库。

- `npm run test:library` 运行接口、权限、缓存、数据库约束、并发、论坛和活动状态检查。
- `npm run build` 后执行 `npm run test:library:browser`。默认使用 Chrome，可设置 LIBRARY_BROWSER 为 msedge。测试自动使用 3200 和 3201 端口，完成后清理测试账号。
- 原作者 Redis、秒杀测试需要另一个空库 steam_forum_test，按原项目设置 FORUM_TEST_DATABASE_URL。勿与其他测试共用同一个库。
