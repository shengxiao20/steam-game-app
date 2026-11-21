# 首次导入结果

`steam_games.csv` 已成功导入本地 PostgreSQL 的 `postgres.steam_forum`。
本次只创建游戏数据表，未创建论坛业务表。

## 导入标识

- PostgreSQL 版本：14.22。
- 连接：本地 Unix socket `/tmp`，端口 `5432`。
- 数据库用户：`I604724`。
- 批次 ID：`6d1a0942-bf9f-4386-b7d3-cd964a00dbaa`。
- 来源 SHA-256：`2ebf544e95efa01ca7fc87a0f800c708c0df7a21d3a967e36f34f0c6ef995616`。

批次元数据和质量报告保存在 `steam_forum.import_batches`。
以下是本次导入后的结果，不是自动更新的实时统计。

## 表记录数

| 表 | 记录数 |
|---|---:|
| `import_batches` | 1 |
| `raw_games` | 71,429 |
| `games` | 71,429 |
| `game_steam_review_stats` | 71,429 |
| `companies` | 58,809 |
| `game_companies` | 151,144 |
| `genres` | 33 |
| `game_genres` | 206,608 |
| `categories` | 42 |
| `game_categories` | 292,531 |
| `platforms` | 3 |
| `game_platforms` | 95,304 |
| `game_additional_content` | 23,935 |

## 核验结果

1. 13 项单元测试全部通过。
2. 使用单条测试记录执行建表和导入，再主动触发数据库错误。整个事务回滚，测试 schema 未残留。
3. 正式导入在一个事务内完成，各表记录数与导入脚本的预期值一致。
4. 71,429 条原始记录的全部 21 个字段逐值对比 CSV，差异为 0。
5. `sql/verify.sql` 对比正式游戏和评价字段，两个差异计数均为 0。
6. 全部开发商、发行商、游戏类型、Steam 功能和平台关联与来源列表精确一致，已按规则去重。
7. 23,935 条附加内容的名称和位置与来源一致，包括重复名称。
8. `sql/queries.sql` 的热门游戏、Linux Action 游戏和单个游戏元数据查询均执行成功。

关联核对包含 77,592 条开发商关系和 73,552 条发行商关系。
两类关系合计为 `game_companies` 的 151,144 条记录。

## 数据质量与处理

- 71,429 条记录的 `required_age` 与 `metacritic` 相同。年龄字段只保留原始文本，不作为年龄限制。
- 12,893 条记录为非免费且来源价格为零；3 条记录为免费且来源价格非零。两字段独立保留。
- 关系去重移除开发商重复项 56 个、发行商重复项 13 个、Steam 功能重复项 67 个。原始列表未修改。
- 13,388 条未发行记录的正式发布日期为 `NULL`。
- 原始 CSV 的字节和 CRLF 换行保持不变。

## 再次检查

在项目根目录运行：

```bash
psql -X -w -d postgres -v ON_ERROR_STOP=1 -P pager=off -f sql/verify.sql
```

当前导入脚本仅支持首次创建。不要用它更新已有数据；schema 已存在时会报错并回滚。
