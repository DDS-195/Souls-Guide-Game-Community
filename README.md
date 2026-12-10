<div align="center">

<img src="./client/public/favicon.svg" width="64" height="64" alt="SoulsGuide 标志" />

# SoulsGuide

面向魂类与类魂游戏玩家的图文 / 视频攻略社区

[![CI](https://github.com/DDS-195/Souls-Guide-Game-Community/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/DDS-195/Souls-Guide-Game-Community/actions/workflows/ci.yml)
![Vue 3](https://img.shields.io/badge/Vue-3-42b883)
![TypeScript](https://img.shields.io/badge/TypeScript-6-3178c6)
![Node.js 24](https://img.shields.io/badge/Node.js-24-5fa04e)
![MySQL 8](https://img.shields.io/badge/MySQL-8-4479a1)

[界面预览](#界面预览) · [功能概览](#功能概览) · [快速开始](#快速开始) · [项目文档](./docs/README.md) · [部署指南](./docs/deployment.md) · [OpenAPI](./docs/openapi.json)

</div>

SoulsGuide 围绕“创作 → 审核 → 发布 → 阅读与互动”组织业务，包含 Vue 响应式前端、Express API、MySQL 数据一致性和媒体上传处理，以及 Docker Compose 单机部署。项目用于全栈开发实践与技术展示，不宣称多机高可用或零停机发布。

## 界面预览

![SoulsGuide 社区首页与攻略列表](./docs/images/home-desktop.png)

| 攻略图文视频详情 | 正文阅读与多级评论互动 |
| :---: | :---: |
| ![攻略图文视频详情页](./docs/images/post-detail.png) | ![攻略正文与多级评论页](./docs/images/post-comments.png) |
| **攻略创作与视频分片上传** | **内容审核工作台（新稿 / 修订）** |
| ![攻略创作与视频分片上传发布页](./docs/images/creator-write.png) | ![后台内容审核工作台](./docs/images/admin-pending.png) |

<details>
<summary>查看移动端预览</summary>

<img src="./docs/images/home-mobile.png" width="300" alt="SoulsGuide 移动端首页" />

</details>

桌面端截图采集于 2026-12-10（`1440×900` 视口，基于本地运行环境与示例数据实拍，不含真实凭证或敏感信息；移动端预览保留 2026-10-09 验收记录）。全新数据库只初始化游戏，不自动导入截图中的文章、账号或媒体。

[在线演示（HTTP）](http://116.62.158.251/)：仅供演示，访问情况取决于服务器状态。当前未启用传输加密，请勿提交真实个人资料或复用其他网站的密码。

## 功能概览

| 模块 | 已实现内容 |
| --- | --- |
| 阅读与发现 | 游戏 / 分类筛选、关键词搜索、最新 / 热门排序、响应式分页、文章目录与视频时间点 |
| 创作与审核 | TinyMCE 图文编辑、主视频、按账号隔离的本地草稿、创建幂等键、版本冲突检查、公开文章的私有修订 |
| 社区互动 | 点赞、收藏、关注、分页评论与回复、举报、通知分类及已读状态 |
| 创作者中心 | 我的作品、区间数据与趋势、当前累计量；区分事实事件与当前关系数据 |
| 后台管理 | 内容审核、创作者申请、游戏、用户、公告、系统通知与操作日志 |
| 双端体验 | PC 侧边栏、移动端顶栏 / 底栏，共用业务页面；浅色 / 深色主题与受控动效 |

### 工程实现

- **权限**：前端导航与路由守卫配合后端 `auth + authorize`；后端重新查询账号状态、角色和 token 版本，并额外检查资源归属。
- **视频上传**：SparkMD5 增量整文件指纹、5MiB 分片、最多 3 路请求、缺片补传；后端流式合并后验证 MD5，经 ffprobe 检测后按需 FFmpeg 转码。
- **内容一致性**：事务、唯一约束、行锁与部分场景的有界死锁重试；已发布文章修改走私有修订，审核通过前不覆盖公开正文。
- **资源与性能**：上传资产引用及过期回收、图片文件头校验、Canvas/WebP 压缩、响应式派生图、路由 / 编辑器异步加载、ECharts 模块注册与构建体积预算。
- **交付与验证**：OpenAPI 路由契约、独立测试库、GitHub Actions、请求关联日志、备份与恢复脚本。

边界：没有逐片 chunkHash、Redis、分布式上传锁、WebSocket 实时通知或独立持久化转码队列。支持受限 HTTP 演示与 HTTPS 配置，二者不能混用，也不能把存在 HTTPS 模板当作演示站已启用 HTTPS。

## 技术栈

| 层次 | 主要技术 |
| --- | --- |
| 前端 | Vue 3、TypeScript、Vite、Vue Router、Pinia、Axios |
| 编辑与展示 | TinyMCE、ECharts、DOMPurify、SparkMD5、自建组件与 CSS |
| 后端 | Node.js 24、Express 4、mysql2、bcrypt、JWT、Multer、sharp |
| 存储与媒体 | MySQL 8、文件系统、FFmpeg / ffprobe |
| 部署 | Docker Compose、Nginx |

前端使用 ESM，后端使用 JavaScript / CommonJS。精确依赖版本以各目录的 `package-lock.json` 为准。

## 快速开始

### 1. 准备环境并获取代码

需要 Node.js 24、npm、MySQL 8；完整视频处理还需可执行的 `ffmpeg` 和 `ffprobe`。

```bash
git clone https://github.com/DDS-195/Souls-Guide-Game-Community.git
cd Souls-Guide-Game-Community
cp server/.env.example server/.env
```

### 2. 初始化数据库和环境变量

按 [本地开发指南](./docs/development.md) 导入 schema / seed，创建有业务库迁移权限的本地账号，并填写 `server/.env` 的数据库连接、JWT 等配置。

**不能直接用示例密码启动生产，也没有默认管理员登录密码。** 如需后台，在首次启动时临时设置符合强度要求的 `ADMIN_INITIAL_PASSWORD`，创建成功后移除。

### 3. 启动前后端

终端 A，在仓库根目录：

```bash
npm ci --prefix server
npm run dev --prefix server
```

终端 B，同样在仓库根目录：

```bash
npm ci --prefix client
npm run dev --prefix client
```

前端默认 [http://localhost:5173](http://localhost:5173)，后端默认 [http://localhost:3000](http://localhost:3000)。Vite 将 `/api`、`/uploads` 代理到后端；端口被占用时以终端输出为准。

Windows 的 SQL 导入与账号权限步骤见开发指南，不要把 Bash 的输入重定向原样用于 PowerShell。

## 验证

无需连接数据库的检查：

```bash
npm test --prefix client
npm run lint --prefix client
npm run build --prefix client
npm run test:unit --prefix server
```

后端 HTTP / MySQL 回归另执行 `npm test --prefix server`，**会创建、写入并销毁本轮独立测试库**。先按 [测试指南](./docs/testing.md) 配置隔离账号与数据库权限，不在生产环境运行。

CI 定义类型、测试、Lint、构建预算与镜像配置检查；是否通过请查看对应提交的 [Actions](https://github.com/DDS-195/Souls-Guide-Game-Community/actions)。仓库不内置自动生产发布流程，不用固定旧测试数量充当当前执行结果。

## 架构与目录

```text
Browser
  └─ Vue 页面 / Pinia / Axios
        └─ Nginx：dist、SPA fallback、/api 与媒体代理
              └─ Express：Router → Middleware → Controller → Service
                    ├─ MySQL
                    ├─ uploads / 资产与恢复记录
                    └─ ffprobe / FFmpeg 子进程
```

```text
client/                    前端页面、组件、复用逻辑与检查
server/src/                API、业务服务、中间件与工具
server/db/                 schema、seed 和增量迁移
server/test/               单元与隔离 HTTP/MySQL 回归
nginx/                     基础 / HTTP / HTTPS 代理配置
docs/                      自包含的公共开发文档、契约与历史记录
ops/                       运维工具及标注用途的历史发布脚本
assets/                    示例素材及来源说明
.github/                   CI、Issue 与 PR 模板
docker-compose*.yml        三服务基础及部署覆盖配置
```

## 部署

先构建 `client/dist`，再构建前后端镜像。Compose 包含 mysql、server、nginx，数据库、上传和日志使用命名卷；公开媒体也先经过后端可见性检查，而非绕过权限直接公开整个上传目录。

- [部署、迁移与恢复](./docs/deployment.md)：HTTPS、新安装与已有环境升级。
- [IP + HTTP 受限演示](./docs/IP-HTTP部署.md)：没有域名 / 证书时的风险与独立配置。
- [运维脚本说明](./ops/README.md)：只读检查、备份恢复与固定版本脚本边界。

不要直接重跑带历史日期、生产路径或镜像指纹的发布脚本；不要把 `docker compose down -v` 当作升级操作。

## 文档与协作

- [文档索引](./docs/README.md)
- [架构与工程边界](./docs/architecture.md)
- [贡献说明](./CONTRIBUTING.md)
- [安全说明](./SECURITY.md)
- [更新记录](./CHANGELOG.md)
- [示例素材说明](./assets/README.md)

本仓库暂未指定代码开源许可证，也未为全部素材授予统一许可；第三方依赖与素材应分别核对其许可，不默认视为 MIT 项目。
