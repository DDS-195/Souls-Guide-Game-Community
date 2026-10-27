# IP + HTTP 受限演示部署

本指南是明确接受明文风险的演示方案，不与 HTTPS 等价。密码、token 和内容可能被窃听或篡改；只使用示例数据和独立密码，限制访问来源，不用于真实敏感数据。正常公开服务优先使用 [HTTPS 指南](./deployment.md)。

## 1. 新安装前提

需要 Linux、Docker Compose、Node.js 24。先确认没有同名容器 / 项目、80 端口不被冲突服务占用；基础配置有固定容器名，另选端口也不能解决所有冲突。

如果已经部署过，先按部署指南的“已有环境升级”确认数据卷并备份，不覆盖 .env 或重新初始化业务库。

## 2. 配置

在新克隆的仓库根目录：

```bash
cp .env.http.example .env
```

替换全部 CHANGE_ME；至少确认：

```dotenv
ALLOW_INSECURE_HTTP=true
SITE_HOST=192.0.2.1
PUBLIC_ORIGIN=http://192.0.2.1
HTTP_PORT=80
```

192.0.2.1 是文档示例，必须换成自己的服务器 IPv4。若公开端口选 8080，则 HTTP_PORT=8080，PUBLIC_ORIGIN 也须包含 :8080；SITE_HOST 仍只填 IP。

数据库、JWT、统计 salt、管理员初始化和磁盘保护要求与 HTTPS 方案相同。HTTP 例外只允许传输模式，不跳过生产密钥、账号和媒体校验。

## 3. 构建、预检、启动

```bash
npm ci --prefix client
npm run build --prefix client
export COMPOSE_PROJECT_NAME=soulsguide
export COMPOSE_FILE=docker-compose.yml:docker-compose.prod-http.yml
node ops/preflight.cjs --http
docker compose config --quiet
docker compose up -d --build
docker compose ps
sh ops/check.sh
```

此组合使用 nginx/Dockerfile.prod-http，不读取 TLS 证书、不监听 443、不自动跳 HTTPS、不发送 HSTS。**不要再叠加 docker-compose.prod.yml。**

preflight 是静态检查，不证明服务器业务可用；启动后要验证公开阅读、身份 / 权限、创作审核、私有媒体、真实视频、重启持久化和备份恢复。

## 4. 维护与回退

新 SSH 会话和定时任务也要明确设置相同 COMPOSE_PROJECT_NAME / COMPOSE_FILE。备份、恢复和检查脚本的默认组合可能为 HTTPS，不能只依赖上次终端环境。

- [备份与恢复说明](./deployment.md#6-备份)：存在停站窗口，恢复会覆盖数据。
- [脚本分类](../ops/README.md)：固定日期 / 路径 / 镜像指纹的历史发布不可直接重跑。

HTTP 下部分浏览器安全上下文功能可能受限；已有 UUID/剪贴板兼容处理不意味着 HTTP 变得安全。

未来启用 HTTPS 时调整公开源和 SITE_HOST、移除 HTTP 例外并配置证书，沿用已有数据卷；不要为换协议删除数据库或 uploads。
