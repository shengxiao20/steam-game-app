# Steam 游戏数据

当前项目只导入 `steam_games.csv`，不创建论坛业务表。

首次导入已完成：本地 `postgres.steam_forum` 有 71,429 个游戏，共 13 张表。
记录数、全量字段和关联核验结果见 [首次导入结果](docs/import-result.md)。

## 数据库位置

- PostgreSQL：本地实例，端口 `5432`。
- 数据库：`postgres`。
- Schema：`steam_forum`。

脚本使用 Python 3.9 及以上版本的标准库和 `psql`，不需要额外的 Python 包。
`psql` 使用其标准连接配置。当前导入使用本地 Unix socket `/tmp` 和当前系统用户。

## 文件结构

```text
steam_games.csv             原始数据
scripts/dataset.py          严格校验和字段转换
scripts/import_games.py     CSV 转换、建表和事务导入
sql/schema.sql              13 张数据表、约束和索引
sql/verify.sql              只读核对查询
sql/queries.sql             常用查询
tests/test_import.py        不连接数据库的单元测试
```

## 建表并导入

在项目根目录执行：

```bash
python3 -m scripts.import_games --database postgres --csv steam_games.csv
```

此命令用于首次导入。`steam_forum` 已存在时，命令会报错并回滚。
脚本不删除已有 schema，不跳过错误记录，也不自动切换数据库。
当前版本没有重复导入或增量更新功能。

流程：

```text
读取文件并计算 SHA-256
    → 校验全部记录
    → 在临时目录生成 COPY 文件
    → 在一个 PostgreSQL 事务内创建 schema 和表
    → 写入原始值及规范化数据
    → 核对每张表的记录数
    → 提交；发生错误则回滚
```

## 表结构

| 表 | 用途 |
|---|---|
| `import_batches` | 文件名、SHA-256、记录数、导入时间、数据质量报告 |
| `raw_games` | 全部 21 个来源字段，以文本保留；另有批次和记录序号 |
| `games` | 游戏基础信息，主键为 `steam_appid` |
| `game_steam_review_stats` | 来源 Steam 评价统计，与游戏一对一 |
| `companies` / `game_companies` | 公司名称标签及开发商、发行商关系 |
| `genres` / `game_genres` | 游戏类型及关联 |
| `categories` / `game_categories` | Steam 功能及关联，不是论坛版块 |
| `platforms` / `game_platforms` | 支持的平台及关联 |
| `game_additional_content` | 附加内容名称及来源顺序，没有附加内容 App ID |

外键默认限制删除。导入操作不会删除游戏或论坛内容。
游戏名称不唯一。公司和字典名称按来源文本精确匹配，不进行大小写或拼写归并。
游戏名称索引为普通 B-tree；本次不安装 `pg_trgm`，也不声称支持已优化的模糊搜索。

## 明确的数据处理规则

- `required_age` 与 `metacritic` 在全部 71,429 条来源记录中相同。
  这提示来源可能有误，但不能确认原因。`required_age` 只进入 `raw_games`，不作为年龄限制。
- `metacritic=0` 保留为零，不推断它表示缺失还是评分零分。
- `is_free` 和 `price_initial (USD)` 独立保留，不根据价格修改免费标记。
  价格字段不代表已经核实的当前 Steam 售价。
- 列表文本使用 `ast.literal_eval`，不使用 `eval`。
- 开发商、发行商、类型、功能和平台列表的内部重复项按精确文本去重。
  `import_batches.quality_report` 记录移除数量。原始列表不变。
- 附加内容保留列表顺序和重复名称，不根据名称推断其他游戏的 App ID。
- 日期只接受 `YYYY-MM-DD` 和午夜的 `YYYY-MM-DD HH:MM:SS`。
  `Not Released` 转换为 `NULL`，并要求 `is_released=False`。
- CSV 空字段、重复游戏 ID、未知平台、非法日期、错误评价总数和数值精度损失都会报错。
- 导入时间是本地写入时间。来源没有提供可信的数据采集时间。

## 核对与查询

```bash
psql -X -w -d postgres -v ON_ERROR_STOP=1 -P pager=off -f sql/verify.sql
psql -X -w -d postgres -v ON_ERROR_STOP=1 -P pager=off -f sql/queries.sql
```

`verify.sql` 对比原始值与正式游戏和评价字段，并列出表记录数。
原始值核对查询的错误数量应为 `0`。

## 单元测试

```bash
python3 -m unittest discover -s tests -v
```

测试不连接 PostgreSQL。测试覆盖日期、列表、重复 ID、非法字段、较长字段、精度检查、CSV 导出和 SQL 生成。
