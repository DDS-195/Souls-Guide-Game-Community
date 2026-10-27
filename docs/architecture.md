# 架构与工程边界

本文描述当前仓库实际实现，不把部署备选配置、历史验收或企业级扩展当成已有运行能力。启动与检查步骤分别见[本地开发](./development.md)、[测试](./testing.md)及[部署](./deployment.md)。

## 运行结构与模块边界

```text
Browser
  Vue 页面 / 共享组件 / Pinia / Vue Router
    Axios API 请求
      ↓
  本地：Vite proxy                 部署：Nginx 静态站点与同源代理
      ↓                                      ↓
  Express：全局中间件 → Router → Controller → Service
      ├─ mysql2 连接池或事务 connection → MySQL
      ├─ 文件系统：上传、分片、恢复日志、运行日志
      └─ spawn：ffprobe / FFmpeg 外部进程
```

- 前端采用 Vue 3、TypeScript 和组合式 API，目录按 `views`、`components`、`composables`、`api`、`stores`、`utils` 分工。后端为 JavaScript/CommonJS，不是全栈 TypeScript。
- 后端存在 Router、Middleware、Controller、Service；SQL 主要位于 Service，部分中间件和启动检查也访问数据库，没有独立 ORM/DAO/Repository 层。
- 开发代理与生产代理职责不同。生产 HTTP 配置和 HTTPS 配置是互斥部署方案；仓库有 TLS 模板不等于当前网站已经使用 HTTPS。
- Nginx 提供构建后的前端文件和 history fallback，并代理 `/api/`、`/uploads/`。当前媒体请求先经过后端鉴权，不因 Compose 仍挂载上传卷就绕过 Node 直接公开。

主要入口：[前端启动](../client/src/main.ts)、[App](../client/src/App.vue)、[路由](../client/src/router/index.ts)、[后端启动](../server/server.js)、[HTTP Nginx](../nginx/nginx.prod-http.conf)。

## 前端布局与状态

App 中以 `matchMedia('(min-width: 768px)')` 和 Vue `ref` 判断主导航结构：桌面侧栏、移动顶栏和底部导航通过 `v-if` 挂载。只有首页、通知、我的三个主 Tab 使用该导航；其他路由两端共用子页返回顶栏。

两端使用同一 `RouterView` 和业务页面，不维护两套 Desktop/Mobile 页面。CSS 调整排列和尺寸；首页用 `resize`、`ResizeObserver`、`requestAnimationFrame` 测量容器并协调网格/分页，统计图表观察容器后 `resize`，卸载时 `disconnect`/`dispose`。TinyMCE 为写作页按需加载的同一组件，并配置移动工具栏，不随导航断点复制两份实例。

当前 user store 保存 token、完整身份与未读数。token 经安全存储封装持久化到 localStorage；受保护导航等待 `ensureUserInfo` 恢复完整用户资料，同会话在途请求复用并防旧会话回写。身份缓存不代替后端鉴权，也不是 refresh-token 协议。

## 身份、角色与资源归属

| 角色 | 主要能力 |
| --- | --- |
| `user` | 阅读、互动、关注、举报、申请创作者。 |
| `creator` | 上传资产、创建和编辑自己的文章。 |
| `admin` | 审核、用户、游戏、公告、举报、通知与日志管理。 |

导航按角色显示入口，Vue Router 根据 meta 控制页面访问；最终安全边界是后端 `auth`、`authorize` 及资源归属校验。文章作者和资产所有者检查分布在 Controller/Service/媒体中间件，不是一个通用 Middleware 包办。

- 主 API 使用 Authorization Bearer JWT。`auth` 验签后重新查询用户 status、role、token_version，覆盖 token 的旧角色；封禁、删除、改密或降级会影响下一次受保护请求。
- 普通退出主要清本地状态，不等于服务端撤销所有已复制 token；修改密码会递增 token_version。没有 refresh-token 流程。
- 公开攻略列表/详情只读取 `published`，非公开编辑走受保护的 `/api/posts/manage/{id}`。公开 GET 不因携带 token 就自动变成强制鉴权接口。
- 原生 img/video 不经过 Axios，私有媒体另有短期、只读、用途隔离的媒体 Cookie。后端逐次检查公开引用或用户权限，包括 Range 与条件请求；不能说项目完全没有 Cookie。

实现：[auth](../server/src/middlewares/auth.js)、[authorize](../server/src/middlewares/authorize.js)、[文章 Controller](../server/src/controllers/postController.js)、[媒体访问](../server/src/middlewares/mediaAccess.js)。

## 文章状态与私有修订

初次发布主线：

```text
创建 → draft → 提交 → pending → 审核通过 → published
                        └→ 驳回 → rejected → 再提交 → pending
```

新建接口强制 draft，作者身份来自 `req.user`，不能接受前端直接传 published 绕过审核。提交和审核分别验证状态，编辑/审核还用 content_version 检查内容是否过时。

**已发布文章不会因为编辑就直接改写公开正文或把公开文章降回 pending。** 当前采用公开记录与私有修订分离：

```text
公开 posts 保持 published 和旧正文
    └─ 编辑 → post_revisions：payload + pending
                  ├─ 通过：事务内应用修订，更新标签/媒体/资产引用，删除修订
                  └─ 驳回：修订标记 rejected，原文章继续公开
                              └─ 修改后重新提交 → pending
```

- 作者管理入口与审核入口可叠加修订内容，公开入口仍读原 posts。
- 当前每篇文章至多有一条工作修订，不是保存无限历史版本的文档系统。被驳回修订再次编辑会保留其 rejected 状态，需要重新提交。
- 审核事务先锁文章行，再验证 pending 和版本，写入审核快照、状态/修订结果、通知和审计。并发旧决策返回冲突，不能仅靠前端禁用按钮。
- 私有修订有独立资产引用，清理时同时保护公开文章与修订使用的文件。

实现：[文章 Service](../server/src/services/postService.js)、[修订 Service](../server/src/services/postRevisionService.js)、[审核 Service](../server/src/services/adminService.js)。

## 事务与一致性

文章及引用更新、审核、互动关系/计数、申请和若干管理写入等复合业务使用 MySQL 事务。事务回调复用同一 connection，成功 commit、失败 rollback，finally 释放连接；不能中途换成连接池另一个连接写入。

点赞/收藏等先锁文章，再操作关系；关注按用户 id 升序锁定双方，配合唯一约束和原子计数 SQL 降低冲突。`withTransaction` 仅对主动启用的 `ER_LOCK_DEADLOCK` 做有界完整重试，不是所有事务自动重试，也不能保证无死锁。toggle 语义本身不是“设置已点赞”的幂等接口。

文件写入、物理删除和外部进程不属于 MySQL 可回滚范围。不可把这些副作用无条件放入可重试回调，也不宣称文件与数据库具备跨系统原子事务。

实现：[事务工具](../server/src/utils/withTransaction.js)、[互动 Service](../server/src/services/interactService.js)。

## 上传与媒体资产

- 前端 SparkMD5 每次读取 2MiB，增量计算整文件指纹；上传使用 5MiB 分片、最多 3 个异步 worker。它们不是 Web Worker，没有 chunk 级 Hash。
- status 按用户会话查询已落盘片号；刷新/换浏览器需同账号重选同文件，服务端片仍存在时才能补传，不会自动恢复浏览器 File。
- 分片由 Multer 接收后按用户与 Hash 隔离、原子落盘。后端核对片号/大小，按序流式合并，转码前重新验证整文件 MD5。
- ffprobe 根据真实封装、编码、尺寸、帧率和音频判定，必要时 FFmpeg 转为受限 H.264/AAC MP4。生产处理需要工具时会报错，不静默保留未经必要处理的文件；并非启动时全局探测所有视频。
- 合并 Promise、写入链和转码队列是单进程状态，有容量/超时保护，不是分布式上传系统。文件恢复日志协调处理/发布/资产登记，重启可恢复或保留片重试，但不构成跨系统原子事务。
- 上传先登记 temporary 资产，文章保存时校验 owner 并维护引用；公开文章和私有修订都参与引用保护。解绑后只有全局无引用、满足回收条件的资源才可物理清理，不能根据任意 URL 直接删除。

实现：[前端上传](../client/src/components/VideoUploader.vue)、[视频处理](../server/src/services/videoService.js)、[恢复日志](../server/src/utils/videoRecovery.js)、[资产](../server/src/services/assetService.js)、[清理](../server/src/services/cleanupService.js)。

## 其他业务与运行边界

公告采用冻结发布版本：草稿按版本编辑，发布后归档或复制为新草稿。global 发布槽串行化发布；事件快照随业务事务保存。见[公告契约](./announcements.md)。

创作者统计区分当前关系、行为事实与日聚合；周期 UV 不能简单累加每日 UV，旧数据也不能凭空还原。见[统计口径](./analytics.md)。通知使用普通拉取/前台刷新，不是 WebSocket/SSE 实时推送。

请求关联 ID 用于访问日志与错误日志；管理操作另写数据库审计。文件日志有维护策略，不能据此宣称已接入集中日志、全链路 tracing 或零丢日志系统。容量保护与健康检查也不等于多机高可用。

搜索采用参数化 LIKE，未实现独立全文检索服务。当前没有 Redis、ORM、分布式锁、对象存储/CDN 或独立持久化转码消费者；这些是规模扩展时可评估的方向，不是已完成成果。

数据结构以 [schema 基线](../server/db/schema.sql)加[增量迁移](../server/db/migrations/)为准，HTTP 路由见[OpenAPI](./openapi.json)。不固定维护容易过时的表数或测试通过数字；命令及验证边界见[测试指南](./testing.md)。
