# 运维脚本说明

此目录同时保留日常运维工具和固定版本的历史发布记录。**不要把所有脚本依次运行，也不要将历史发布脚本当作新环境安装入口。** 首次使用请从[项目说明](../README.md)和[部署说明](../docs/deployment.md)开始。

## 日常工具

以下命令均从仓库根目录执行；Node 工具要求项目约定的 Node 24，Docker 工具还需要可用的 Compose 和与目标环境匹配的私有配置。

| 文件 | 用途 | 执行影响与前提 |
| --- | --- | --- |
| `preflight.cjs` | 校验解析后的生产 Compose、环境约束和适用时的证书 | 只做静态检查，不启动服务，不代表公网部署或业务验收成功。默认检查 HTTPS；`--http` 检查 HTTP 演示配置。 |
| `check.sh` | 检查已运行应用的就绪状态及上传磁盘余量 | 只读；需正确的 Compose 文件和已运行的服务。 |
| `storage-check.sh` | 检查文件系统和数据库容量阈值 | 只读，数据库行数来自估算；默认路径/容器名须符合实际环境。不会自动清理磁盘。 |
| `backup.sh` | 一致备份数据库、上传资源和私有配置 | 会短暂停止应用访问与写入，必须安排维护窗口并显式确认；备份含密钥，不得提交或公开下载。 |
| `restore.sh` | 从完整备份恢复数据库与上传资源 | **会覆盖目标数据**；有明确确认开关、批次及校验检查，但仍必须先检查目标和另做当前备份。 |
| `create-release.cjs` | 对指定源码集合和前端产物生成版本指纹 | 会写 `.artifacts/release-manifest.json` 和 `client/dist/release.json`；不等于构建、部署或数据库备份。 |

静态预检示例：

```sh
# 有域名和证书的生产配置
node ops/preflight.cjs

# 显式接受明文风险的 IP + HTTP 演示配置
node ops/preflight.cjs --http
```

`check.sh`、`backup.sh`、`restore.sh` 默认使用基础 Compose 加 HTTPS 覆盖配置。HTTP 环境需明确选择 `docker-compose.yml:docker-compose.prod-http.yml`，不能同时叠加两种生产覆盖文件。例如已运行 HTTP 环境的只读检查：

```sh
COMPOSE_FILE=docker-compose.yml:docker-compose.prod-http.yml sh ops/check.sh
```

备份与恢复的具体确认变量、维护步骤见脚本及部署文档，本页不提供可被误复制的一键覆盖命令。`soulsguide-*.service` 和 `.timer` 是 Linux systemd 示例，需要检查工作目录、执行用户和配置后再安装，不会因仓库存在而自动生效。

## 固定版本与专用环境脚本

以下内容保留用于追溯，不属于通用快速开始：

- `deploy-*.sh`：固定发布的源目录、镜像指纹、版本或站点地址；可能执行备份、目录切换和容器重建。旧版本脚本即使能够运行，也不应原样再次发布。
- `verify-*.cjs`、`video-badge-recheck.cjs`、`recheck-video-badge.sh`：特定阶段的检查入口，可能依赖当时数据、容器、资源路径或发布产物；使用前逐个核对，不对整组承诺为无副作用。
- `test-isolated.sh`：特定服务器审查目录的隔离回归工具，有固定的暂存目录保护及容器/数据库前提；不是本地常规 `npm test` 的替代。
- `revision-release-20261005/`：固定修订功能发布的检查材料。
- `content-20261004/`、`article-illustrations-20261004/`、`account-refresh-20261005/`：示例内容、插图和账号头像的历史准备/发布工具；其中 `publish.cjs` 会访问并修改目标数据，**不会作为应用正常启动步骤运行**。

重新发布应重新核对配置、数据库迁移、镜像和源码指纹，先验证候选版本与备份，再使用本次审核过的发布流程。不要用历史脚本中的硬编码值替换自己的环境，也不要向 Issue/日志粘贴 `.env`、访问令牌或完整 Compose 环境输出。

## 本机生成记录

内容准备脚本可依赖本机图片源文件、生成记录和 `.artifacts/` 快照。这些不是启动网站或运行现有业务测试的必要数据，也不保证新克隆可直接重跑：

- `content-20261004/prepare.cjs` 读取本地 `generated.json`，其中的源图片路径必须实际存在。
- `article-illustrations-20261004/prepare.cjs` 读取本地 `generated/post-*.json` 及 `.artifacts/` 中的文章快照。
- 已整理的示例 WebP 素材在 [`assets/`](../assets/README.md)，素材与生产上传卷不是同一目录。

需要重新制作素材时，应先准备自己的源图片和对应记录；不要仅为运行准备脚本而恢复他人的电脑绝对路径。生成元数据可不纳入版本控制，但本地需要时应保留；移出索引不应删除已制作的素材或线上文件。
