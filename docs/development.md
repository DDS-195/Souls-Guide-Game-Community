# 本地开发

本指南用于全新、本机开发环境。已有数据或线上环境先看[部署、迁移与恢复](./deployment.md)，不要为了启动项目重新导入 schema、删除数据库或删除 Docker 卷。

## 前置条件

| 工具 | 要求与用途 |
| --- | --- |
| Node.js | 24.x；以根目录 [`.nvmrc`](../.nvmrc) 和两端 package.json 的 engines 为准。 |
| npm | 使用随 Node 提供的 npm，分别通过两端 package-lock.json 安装依赖。 |
| MySQL | 8.x，本机标准 3306 端口；当前应用连接池没有读取 `DB_PORT`，不要只修改该变量就认为应用能访问其他端口。 |
| FFmpeg / ffprobe | 完整验证视频上传与按需转码时需要，两条命令应能通过 PATH 调用。Docker 后端镜像会安装它们。 |
| Git | 克隆与版本管理。 |

在终端中确认工具可用：

```text
node --version
npm --version
mysql --version
ffmpeg -version
ffprobe -version
```

没有媒体工具时，不应把随机字节上传测试或开发环境的降级行为当作真实视频已验收。生产环境禁止跳过媒体检测。

## 1. 获取源码

```text
git clone https://github.com/DDS-195/Souls-Guide-Game-Community.git
cd Souls-Guide-Game-Community
```

以下命令除特别说明外，都从这个仓库根目录执行。Windows PowerShell 与 Bash 的环境变量和文件复制语法不同，见对应代码块。

## 2. 初始化全新的开发数据库

先以本机数据库管理员身份打开 MySQL 客户端；`-p` 会交互式询问密码，不要把真实密码写进命令参数：

```text
mysql --default-character-set=utf8mb4 -u root -p
```

在 MySQL 提示符中执行：

```sql
SOURCE server/db/schema.sql;
SOURCE server/db/seed.sql;

CREATE USER 'souls_guide_app'@'127.0.0.1'
  IDENTIFIED BY 'REPLACE_WITH_UNIQUE_LOCAL_DB_SECRET';
GRANT ALL PRIVILEGES ON souls_guide.*
  TO 'souls_guide_app'@'127.0.0.1';
EXIT;
```

- 将示例密码替换为自己的开发密码，并在下一步 `DB_PASSWORD` 中填写同一值。
- `SOURCE` 是 MySQL 客户端命令，不是 PowerShell 命令。先从仓库根目录启动客户端，保持示例中的相对路径；若客户端工作目录不同，使用本机实际的 SQL 文件绝对路径。
- 不要求使用 Bash 的 `< file.sql` 重定向，因此这组步骤也适用于 Windows PowerShell。
- 用户/库已存在时，不要直接重建、改密或删库；使用已有且权限合适的开发账号，并相应调整 `server/.env`。MySQL 账号的 Host 应与连接来源匹配，以上示例配合 `DB_HOST=127.0.0.1` 使用。
- 这里把权限限制在开发数据库范围，但包含启动迁移需要的 DDL 与业务 DML，不是仅有读写权限的运行账号。当前项目未拆分独立的迁移账号与运行账号。

`schema.sql` 定义基线，后端启动时再执行未登记的增量迁移；不要只按基线表定义理解当前数据库。`seed.sql` 只提供初始游戏资料，不含文章或公开管理员密码。

## 3. 配置后端

Bash：

```bash
cp server/.env.example server/.env
```

Windows PowerShell：

```powershell
Copy-Item -LiteralPath server/.env.example -Destination server/.env
```

如果 `server/.env` 已存在，先检查并保留原配置，不覆盖它。编辑该文件，至少填写：

```dotenv
NODE_ENV=development
PORT=3000
DB_HOST=127.0.0.1
DB_USER=souls_guide_app
DB_PASSWORD=REPLACE_WITH_UNIQUE_LOCAL_DB_SECRET
DB_NAME=souls_guide
JWT_SECRET=REPLACE_WITH_AN_INDEPENDENT_RANDOM_SECRET
ANALYTICS_SALT=REPLACE_WITH_ANOTHER_INDEPENDENT_RANDOM_SECRET
TRUST_PROXY_HOPS=0
ADMIN_USERNAME=admin
ADMIN_INITIAL_PASSWORD=
```

所有 `REPLACE_WITH_*` 都是说明用占位值，必须替换。JWT、统计盐和数据库密码使用不同的随机值，不提交 `.env`，不把内容贴到 Issue 或日志中。上方 `TRUST_PROXY_HOPS=0` 适用于开发时直连 API；生产的一跳代理配置见部署指南。

根目录 `.env` 用于 Compose 插值，`server/.env` 用于本地后端，两者用途不同。前端当前通过同源 `/api`、`/uploads` 访问后端，没有要求填写一个包含公网 IP 的前端环境文件。

### 创建第一个管理员

需要进入管理端时，在第一次后端启动前临时设置 `ADMIN_INITIAL_PASSWORD`：12-72 个字符，同时包含大小写字母、数字和特殊字符，且不要使用公开的示例密码。

启动引导会创建对应 `ADMIN_USERNAME` 的管理员。创建成功后，从配置中移除初始化密码并重启后端，正常登录使用数据库中已保存的密码摘要。开发环境不设置该值时可以不创建管理员；生产环境有更严格的初始化检查。没有通用的默认管理员账号密码可以直接用于公网。

普通注册账号默认为 `user`；创作者角色通过申请、管理员审核产生，不是在注册表单中自行选择 `admin`。

## 4. 安装并分别启动前后端

从仓库根目录安装锁定依赖：

```text
npm ci --prefix server
npm ci --prefix client
```

终端 A，仓库根目录：

```text
npm run dev --prefix server
```

终端 B，同样位于仓库根目录：

```text
npm run dev --prefix client
```

- 后端默认 `http://localhost:3000`，开发命令使用 `node --watch`。
- 前端默认 `http://localhost:5173`；若端口被占用，以 Vite 终端实际输出为准。
- 前端开发代理将 `/api`、`/uploads` 转发到 `http://localhost:3000`。若改后端端口，需要同步调整 [`client/vite.config.ts`](../client/vite.config.ts) 中的目标，不能只改 `PORT`。
- 启动阶段先运行 migration、管理员引导与中断上传恢复，再监听 API 端口。数据库连通并不等于这些步骤已经完成；错误以终端实际输出为准。

可访问 API 根地址检查是否收到 `SoulsGuide API OK` 响应，再打开前端浏览。这个基本检查不能代替登录、审核、上传等业务验收。

## 5. 开发与验证入口

```text
npm run type-check --prefix client
npm test --prefix client
npm run lint --prefix client
npm run build --prefix client
npm run test:unit --prefix server
```

数据库集成测试有独立账号和销毁规则，不要直接沿用业务库设置运行；完整步骤见[测试指南](./testing.md)。`preview` 仅用于查看本地构建结果，不等于完整生产部署，也不承诺具有开发代理；联调使用开发服务，发布使用 Nginx。

## 常见问题

| 现象 | 优先检查 |
| --- | --- |
| `Access denied` / 无法连接 MySQL | 3306 是否可达、账号 Host、`DB_PASSWORD`、数据库范围权限；不要因为连不上就改用线上 root。 |
| 迁移报 `CREATE`、`ALTER` 或索引权限不足 | 应用启动会运行增量迁移，本地账号需要对应 DDL 权限。 |
| 前端 API 请求失败 | 后端是否已完成启动、代理目标是否仍为 3000、Vite 实际端口。 |
| 无法登录管理员 | 是否首次配置了强初始化密码、启动引导是否成功；seed 不提供管理员。 |
| 视频失败或没有真正转码 | 文件是否为真实视频，ffmpeg/ffprobe 是否在当前后端进程的 PATH，终端错误与限额。 |
| 修改 `.env` 后未生效 | 重启后端；同终端已有同名环境变量可能优先于 dotenv 文件，测试请用独立终端。 |

进一步阅读：[架构与边界](./architecture.md) · [测试](./testing.md) · [部署](./deployment.md) · [API 契约](./openapi.json)。
