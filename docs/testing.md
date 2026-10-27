# 测试指南

本页说明可运行的检查、环境前提和证据边界，不固定写“全部通过”的用例数量。结果以当前命令输出及对应 GitHub Actions run 为准；CI 文件存在不代表最近一次执行成功。

## 检查分层

| 检查 | 仓库根目录命令 | 前提与范围 |
| --- | --- | --- |
| 前端类型 | `npm run type-check --prefix client` | Node 24、已安装前端依赖。 |
| 前端检查 | `npm test --prefix client` | Node 脚本、模拟依赖及源码/组件编译检查；不是完整浏览器 E2E。 |
| 前端 lint | `npm run lint --prefix client` | 使用现有 ESLint 配置。 |
| 前端生产构建 | `npm run build --prefix client` | 包含类型、Vite 构建及当前 gzip 包预算检查。 |
| 后端单元 | `npm run test:unit --prefix server` | Node 原生测试，含临时文件、模拟依赖和故障夹具。 |
| 后端集成 | `npm test --prefix server` | 真实 HTTP + MySQL；会创建并销毁本轮独立测试库，见下文。 |
| 查询计划专项 | `npm run test:query-plans --prefix server` | 单独创建测试库和查询数据，不访问线上网站；与集成测试串行执行。 |
| 运维夹具 | `node --test ops/preflight.test.cjs ops/restore.test.cjs` | 部分依赖 Linux/OpenSSL；明确区分 PASS、FAIL 和 SKIP。 |

先执行本地依赖安装：

```text
npm ci --prefix client
npm ci --prefix server
```

全新开发配置见[本地开发](./development.md)。不要为了获得“全绿”结果删断言、放宽预算或把平台跳过项算作通过。

## 后端集成测试的隔离规则

入口为 [`server/test/run-all.js`](../server/test/run-all.js)，数据库准备在 [`setupTestDatabase.js`](../server/test/setupTestDatabase.js)。

1. 测试库名必须匹配字母/数字/下划线并以 `_test` 结尾。默认由 `DB_NAME` 衍生，也可显式设置 `TEST_DB_NAME`。
2. 运行器先尝试创建新库；同名库已存在时拒绝接管，不会先删除别人的库来“重建”。需要调查现有库的归属，而不是直接手工 DROP。
3. 只有本轮成功创建后才取得清理所有权；结束时清测试记录/文件、停止测试 HTTP 服务、关闭连接，再销毁本轮测试库。
4. 测试 HTTP 端口固定为 3199，不需要另起一个开发后端。并行运行会有库名或端口冲突，建议串行运行。
5. 运行器会设置 `NODE_ENV=test`、清空管理员初始化变量，并创建专用测试夹具。测试密码只用于隔离测试，不是线上管理员密码。
6. 不使用生产数据库地址、账号或业务上传目录来做回归；测试媒体会写入当前检出的后端上传路径，使用独立本地检出或 CI 工作目录。

### 两类数据库连接不能混为一谈

| 环境变量 | 使用者 | 所需权限 |
| --- | --- | --- |
| `DB_HOST`、`DB_USER`、`DB_PASSWORD` | 测试应用的 mysql2 连接池 | 对测试库的业务查询、写入与 migration DDL 权限。 |
| `TEST_DB_ADMIN_USER`、`TEST_DB_ADMIN_PASSWORD` | 测试库准备与销毁连接；未设置时回退到 `DB_USER` / `DB_PASSWORD` | 创建/初始化/删除指定测试库及夹具的权限。 |

**仅设置 `TEST_DB_ADMIN_*` 并不够。** 应用启动后仍用 `DB_USER` 连接新建测试库；若它只被授权开发库 `souls_guide`，HTTP 套件仍会失败。两类账号都必须覆盖所选测试库；不必给生产运行账号增加全局权限。

当前应用连接池未读取 `DB_PORT`，测试准备连接虽然支持该变量，也不能据此让整套测试支持任意端口。本文按本机 MySQL 3306 配置。

## 固定测试库的双账号示例

仅在专用的本地/CI MySQL 环境中由管理员准备账号，不预先创建测试库。下面密码是必须替换的占位值；账号已存在时先核对，不要直接覆盖原密码。

```sql
CREATE USER 'sg_test_owner'@'127.0.0.1'
  IDENTIFIED BY 'REPLACE_WITH_TEST_OWNER_SECRET';
CREATE USER 'sg_test_app'@'127.0.0.1'
  IDENTIFIED BY 'REPLACE_WITH_TEST_APP_SECRET';

GRANT ALL PRIVILEGES ON souls_guide_local_test.*
  TO 'sg_test_owner'@'127.0.0.1';
GRANT ALL PRIVILEGES ON souls_guide_local_test.*
  TO 'sg_test_app'@'127.0.0.1';
```

此示例为指定测试库授予数据库范围权限：准备账号需要创建/删除该库和初始化表；应用账号需要执行迁移与业务 SQL。它们不是生产角色设计，也不需要授予全局 `*.*`。更换 `TEST_DB_NAME` 时相应核对授权范围；MySQL 账号 Host 必须匹配连接来源。

### Bash：在专用测试终端运行

```bash
export DB_HOST=127.0.0.1
export DB_USER=sg_test_app
export DB_PASSWORD='REPLACE_WITH_TEST_APP_SECRET'
export TEST_DB_ADMIN_USER=sg_test_owner
export TEST_DB_ADMIN_PASSWORD='REPLACE_WITH_TEST_OWNER_SECRET'
export TEST_DB_NAME=souls_guide_local_test
export JWT_SECRET='REPLACE_WITH_TEST_ONLY_RANDOM_SECRET'
npm test --prefix server
```

### Windows PowerShell：在专用测试终端运行

```powershell
$env:DB_HOST = '127.0.0.1'
$env:DB_USER = 'sg_test_app'
$env:DB_PASSWORD = 'REPLACE_WITH_TEST_APP_SECRET'
$env:TEST_DB_ADMIN_USER = 'sg_test_owner'
$env:TEST_DB_ADMIN_PASSWORD = 'REPLACE_WITH_TEST_OWNER_SECRET'
$env:TEST_DB_NAME = 'souls_guide_local_test'
$env:JWT_SECRET = 'REPLACE_WITH_TEST_ONLY_RANDOM_SECRET'
npm test --prefix server
```

每个占位值需与上方实际创建账号的密码对应。不要把真实密码提交到仓库或截图公开。测试使用终端环境覆盖 dotenv 默认值，不需要把测试凭证写入开发 `server/.env`；完成后关闭这个专用终端，避免用测试环境启动普通开发服务。

若只用一个独立测试账号，也可不设置 `TEST_DB_ADMIN_*`，但该账号需同时满足两类权限。不要为了省步骤改用线上 root。

## 查询计划专项

完成上面的测试环境配置后，串行执行：

```text
npm run test:query-plans --prefix server
```

脚本在隔离库构造列表数据，比较新旧排序语义、分页子查询执行计划及候选索引；结束后销毁自己创建的库。它是专项验证，不是最新生产执行计划、线上 QPS 或固定百分比性能提升的证明。

## 媒体测试与运维测试的边界

- 业务媒体套件包含随机字节分片、MD5 与错误边界，运行器显式设置 `SKIP_MEDIA_PROBE=true`。不能把它们全部称为真实视频转码 E2E；生产配置禁止跳过媒体检测。
- Node 单元测试中有模拟子进程、故障恢复、磁盘预留等夹具。模拟 FFmpeg 或文件恢复成功不等于已验证全部容器/解码器组合。
- 恢复脚本夹具使用假的 Docker 命令检验保护流程，不等于实际恢复了业务数据库和上传卷。真实恢复演练必须在独立环境和明确授权下进行。
- Linux 专用测试在 Windows 跳过时应报告 SKIP；不得改成“运维测试全部通过”。真实媒体体验仍需 FFmpeg/ffprobe、合法视频和目标浏览器验证。

## CI 与提交检查

[GitHub Actions 工作流](../.github/workflows/ci.yml)分别定义前端、隔离 MySQL 后端、镜像构建和配置检查。查看具体 commit 对应的 run 和失败日志，不能仅凭 README 徽章或文件存在声称当前分支已验收。

建议提交前至少运行前端 test/type-check/lint/build 与后端 test:unit；涉及 SQL、状态机、权限、媒体资产或 API 契约时，再按隔离要求运行后端集成及相关专项。文档变更检查相对链接和命令是否与 package.json、真实入口一致。

报告结果时分别列出：执行命令、环境、退出码、失败/跳过原因，以及未覆盖项。浏览器双端手工验收、性能压测、线上冒烟和真实灾备恢复不在这些命令成功后自动成立。
