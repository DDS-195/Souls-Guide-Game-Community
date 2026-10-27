# 部署、迁移与恢复

本文针对当前单机 Docker Compose：mysql、server、nginx。默认使用 HTTPS；明确接受风险的无证书演示另看 [IP HTTP 指南](./IP-HTTP部署.md)。这是配置与操作指南，不是对最新线上状态或本次测试通过的声明。

## 1. 部署方式与前提

| 方式 | Compose 文件 | 说明 |
| --- | --- | --- |
| 基础 / 本地 | docker-compose.yml | 不应直接当成已完成生产安全配置 |
| HTTPS | 基础 + docker-compose.prod.yml | 域名、证书、80/443；适合正常公开服务 |
| HTTP 演示 | 基础 + docker-compose.prod-http.yml | IPv4、80、显式接受明文风险；不可叠加 HTTPS 覆盖 |

准备 Linux、Docker Engine / Compose、构建及预检所需 Node.js 24。后端镜像安装 FFmpeg / ffprobe，前端镜像只复制预构建 dist。MySQL 与应用端口不直接映射公网；另在云安全组 / 主机防火墙配置实际需要的 HTTP/HTTPS 与受限 SSH。

基础配置有固定容器名，不适合未经调整就在同主机并行启动多套。2GiB 主机的内存上限、低磁盘阈值和转码并发是保护措施，不是容量保证。

## 2. 首次部署：环境与前端构建

在仓库根目录操作。若已有 .env 或数据卷，先转到第 5 节，不覆盖原配置。

```bash
cp .env.example .env
npm ci --prefix client
npm run build --prefix client
```

填写根目录 .env，替换全部 CHANGE_ME：

- MYSQL_ROOT_PASSWORD：数据库初始化、健康检查和维护用，不注入应用作为 DB_PASSWORD。
- MYSQL_USER / MYSQL_PASSWORD：默认 souls_guide_app，仅对业务库授予所需权限；当前应用启动执行迁移，因此需要数据库范围的 DDL + DML，并未完全分离运行与迁移账号。
- JWT_SECRET / ANALYTICS_SALT：分别至少 32 字符，独立随机，不互相复用；应用数据库密码至少 16 字符。生产校验还会拒绝明显示例 / 弱值。
- SITE_HOST / PUBLIC_ORIGIN：填写自己的真实域名及匹配的 https 源地址，不带路径或凭证。
- ADMIN_INITIAL_PASSWORD：首次创建管理员时临时提供，12-72 字符，包含大小写、数字和特殊字符。成功创建后移除并按需重新创建应用容器，使环境变更生效。
- MIN_UPLOAD_FREE_MB：默认预留 2048MiB，生产校验不允许低于 512MiB；这是磁盘保护阈值，不是用户配额。
- LOG_RETENTION_DAYS：默认运行日志保留天数。

.env、证书私钥、日志、上传目录和备份不进入 Git。前端构建不能包含服务器 JWT / DB 密钥。

## 3. HTTPS 配置、预检和启动

放置自己的证书和私钥，注意权限：

```text
nginx/certs/fullchain.pem
nginx/certs/privkey.pem
```

在 Linux Shell 设置一致的项目 / 配置组合：

```bash
export COMPOSE_PROJECT_NAME=soulsguide
export COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml
node ops/preflight.cjs
docker compose config --quiet
docker compose up -d --build
docker compose ps
sh ops/check.sh
```

preflight 只解析配置并检查域名、密钥要求、账号映射、公开端口、证书有效期和密钥匹配，不启动服务，不输出密钥。证书解析使用 Node 内置 crypto；相关证书测试夹具另需 OpenSSL。预检不能代替 DNS、CA 信任、公网可达、防火墙、旧卷真实账号与恢复验收。

Nginx 对外提供 dist、SPA fallback、API 与媒体代理。/uploads 先走后端可见性 / 所有权校验，不因为挂载共享卷就无条件直出。HTTPS 覆盖有 TLS / 跳转等指令；只有实际选用该组合才算启用。

证书自动续期、外部监控和通知须另行设置，不是运行 Compose 后自动具备的能力。

## 4. 数据持久化与验收

命名卷分别保存 MySQL、uploads、运行日志。不要把 docker compose down -v 当作重启或升级，它会删除卷。

启动后至少验证：

1. 三个容器状态、应用 readiness 与日志；/health/ready 仅供内网，Nginx 不公开。
2. 公开列表 / 详情、登录身份和角色限制、草稿不可公开。
3. 创作、提交审核、已发布修订及媒体访问。
4. 真实视频的上传、探测 / 转码、Range 播放，以及重启后的分片恢复。
5. 备份归档完整性，并在隔离环境演练恢复。

healthcheck healthy 不能替代业务验收；Docker 不会因容器仅变为 unhealthy 就自动完成全部恢复。

## 5. 已有环境升级

先只读确认原项目名、Compose 组合、端口、容器和数据卷，保留原 .env、上传资源和数据库。仓库中的历史一次性发布脚本有固定镜像和路径，不可直接套用。

建议顺序：

1. 为数据库、uploads、私有配置创建可校验备份，保留旧源码 / 镜像与回退信息。
2. 审阅迁移和契约变化，先在隔离环境验证，不重新导入完整 schema 到已有业务库。
3. 构建候选前端与应用镜像，确认依赖和代理配置。
4. 在维护窗口按相同项目名 / 卷切换，应用启动执行尚未登记的 migration。
5. 验证健康、接口、权限与媒体，再结束维护。不要自动恢复旧数据库覆盖升级后新写入。

旧 MySQL 数据卷不会因更改 MYSQL_USER / MYSQL_PASSWORD 自动重新创建或改密账号，需先通过受控数据库维护流程创建 / 授权 / 验证。

数据库 DDL 不保证整批回滚；每个迁移负责重入保护，成功版本写入 schema_migrations。应用升级回退与数据库结构 / 数据回退不是同一操作。

## 6. 备份

以下脚本会暂停 server/nginx，阻止应用写入并复制一致的数据库和媒体；存在停站窗口。不得有其他程序同时写入数据库或卷。

保持第 3 节的项目名及 Compose 组合，在仓库根目录执行：

```bash
ALLOW_BACKUP_DOWNTIME=YES sh ops/backup.sh ./backups
```

脚本保存 SQL、uploads 和私有配置，验证归档并生成校验值，完成后恢复服务；默认保留 14 天。私有备份不能作为静态资源公开，也不能提交 Git。

定时单元是可安装模板，不代表服务器已自动启用。安装、时区、执行用户、目录权限、异地副本与失败通知都需要在目标环境设置。

## 7. 恢复

**恢复会覆盖当前数据库和媒体，仅在明确选择目标备份后执行。先另存当前状态，并先做隔离演练。**

保持相同项目名 / Compose，在仓库根目录把下面路径换成已核验的备份目录：

```bash
I_UNDERSTAND_DATA_WILL_BE_OVERWRITTEN=YES sh ops/restore.sh ./backups/YYYYMMDD-HHMMSS
```

恢复失败应按脚本保护保持停服，先排查，不把半恢复状态开放。夹具测试检查安全流程，但不等同真实灾备演练或已证明的 RPO/RTO。

## 8. 验证与已知边界

- 运行 [测试指南](./testing.md) 中适合当前环境的检查，再确认当前提交的 CI。
- 单进程上传锁、转码队列、限流内存状态不覆盖多实例；当前不是高可用集群。
- 基础镜像标签和系统包并非全部 digest 固定，依赖锁文件不等于所有层完全不可变。
- 不在长期指南放“本轮全部通过”或旧机器状态；历史报告见 [文档索引](./README.md)。
