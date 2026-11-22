# 论坛首版验证结果

本地首版已完成，原有 71,429 个游戏未改动。
验证日期：2026-11-22。生产部署和依赖漏洞审计不在已通过结果中。

## 已通过检查

| 检查 | 结果与证据 |
|---|---|
| NestJS 编译与 Nuxt 类型检查 | `npm run typecheck` 成功 |
| API 测试 | `npm test` 中 13 项通过，0 项失败；用例在 `tests/api.test.mjs` |
| 浏览器测试 | `npm test` 中 3 项 Chrome 场景通过；用例在 `tests/browser/forum.spec.ts` |
| 两端构建 | `npm test` 的 E2E 阶段执行 `npm run build`，成功生成 API 与 Nuxt 产物 |
| 开发启动 | 实际运行 `npm run dev`，SSR 和真实库游戏列表返回 200；验证伪造转发头不能绕过登录限流 |
| 原始导入单元测试 | `python3 -m unittest discover -s tests -v`，13 项通过 |
| 来源字段核验 | `sql/verify.sql` 的游戏字段与评价字段差异均为 0 |
| 示例查询 | `sql/queries.sql` 执行成功 |
| 原有数据指纹 | 迁移前、迁移后和真实库冒烟测试后，13 张表的行数和全部行 SHA-256 均一致 |

API 测试覆盖密码盐、会话哈希、Cookie、输入校验、字面搜索、Origin、限流、所有权和内容可见性。
它还验证迁移 DDL 回滚及重复执行拒绝，以及账号注册和会话轮换的事务回滚。
会话存储失败用例故意打印 `intentional test failure`，随后断言回滚结果并通过。

浏览器场景覆盖：

1. 游客浏览、搜索、分页和手机布局。
2. 注册、登录、退出、登录后 SSR 刷新、纯文本发帖、回复、编辑和删除。
3. 管理员隐藏回复和主题，以及伪造转发头不能绕过登录限流。

浏览器测试检查前端运行错误及 hydration 警告。
已人工查看手机首页和桌面主题截图。截图由测试写入 `test-results/`，不提交生成文件。

## 正式库增量迁移

- 目标：本地 `postgres.steam_forum`。
- 迁移：`001_forum`，由 `npm run db:migrate` 成功提交。
- SQL SHA-256：`1fc4ad2c59edb46664e296afc00face9466bede8576b85608d5c60b9c5adbd27`。
- 原有表：13 张；新增表：5 张；总计：18 张。
- 新增表为 `schema_migrations`、`users`、`sessions`、`threads` 和 `replies`。
- 业务库未创建默认账号、管理员账号或测试帖子。迁移后四张业务表的初始行数均为 0。

迁移没有重跑 CSV 导入，也没有删除已有 schema。
已有来源批次仍为 `6d1a0942-bf9f-4386-b7d3-cd964a00dbaa`。
原始 CSV SHA-256 仍为 `2ebf544e95efa01ca7fc87a0f800c708c0df7a21d3a967e36f34f0c6ef995616`。

逐表指纹保存在 [dataset-fingerprint.json](dataset-fingerprint.json)。
`scripts/dataset-fingerprint.mjs` 在只读、可重复读事务内按固定顺序核对全部行。
比较范围包括原始文本、规范化游戏、评价、字典、关联和来源批次。
该核验不涵盖论坛表或 PostgreSQL 其他数据库对象。

## 真实库冒烟测试

临时启动构建后的 NestJS 和 Nuxt，完成以下只读验证后关闭两个服务：

- Nuxt 代理的 `GET /api/games?limit=1` 返回 200，总数为 71,429。
- `/`、`/games/730`、`/login` 和 `/register` 的 SSR 响应均为 200。
- API 与动态页面均返回 `Cache-Control: no-store`。
- 当前会话为游客，未创建业务库账号或帖子。
- 不带 Origin 的登录请求返回 403，没有进入账号写入流程。

## 开发模式核验

最终检查曾发现 Nuxt 开发模式通过 Unix socket 转发，无法从 SSR socket 读取客户端 IP。
修复后，开发入口从原始 HTTP 连接读取地址，并覆盖内部传递头。
生产模式仍忽略该头，只读取真实连接地址。缺少可信地址时仍报错，不使用默认 IP。

实际启动 `npm run dev` 后，首页 SSR 和 71,429 个游戏的代理接口均成功。
连续 11 次错误登录使用不同的伪造 `x-forwarded-for` 和内部地址头，第 11 次返回 429。
这些请求没有创建账号、会话或帖子；验证后关闭了开发服务。
修复后重新执行了类型检查和完整 API、浏览器测试，均通过。

## 测试隔离

API 和浏览器测试均使用 `steam_forum_test`，不使用 `postgres`。
`tests/database-fixture.mjs` 拒绝覆盖已有测试 schema，并核对实际数据库名称。
本次完整测试正常结束后，测试 schema 已删除；测试数据库保留供后续使用。
真实库冒烟测试与测试数据初始化是分开的。

## 已知限制

- Nuxt 构建提示 module-preload-polyfill 的 sourcemap 警告。构建与类型检查仍成功。
- 当前 npm 镜像 `registry.npmmirror.com` 的安全审计端点返回 404，提示接口未实现。
  `npm audit --omit=dev` 未完成，不能据此声称没有依赖漏洞。
- `npm ci --no-audit --no-fund` 干净安装成功，但 `npm ls --all` 未通过。
  它报告 `@bomb.sh/tab` 的可选 peer dependency 与当前 `cac`、`commander` 版本范围不符，
  并将部分可选 WebAssembly 依赖标记为 extraneous。没有忽略这些错误或强行加入版本覆盖规则。
  核心功能测试不能替代完整的依赖树检查。
- 未执行公网部署、负载测试、多实例限流验证或长期运行验证。
- 未配置公开域名、HTTPS 入口、生产进程管理、备份或生产受限数据库账号。

运行、管理员设置和后续部署要求见 [论坛运行说明](forum.md)。
