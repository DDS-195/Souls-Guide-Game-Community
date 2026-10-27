# 示例素材说明

此目录保存项目演示内容使用的素材，不是应用实时上传目录。应用运行时的上传文件位于后端 `uploads/` 或 Docker 的上传卷，并由资产归属和引用关系管理；克隆本目录不会自动导入数据库，也不会自动发布示例文章。

## 内容与来源记录

| 目录 | 当前内容 | 可核对的准备记录 |
| --- | --- | --- |
| `account-avatars-20261005/` | 10 张示例账号头像 WebP | [`accounts.json`](../ops/account-refresh-20261005/accounts.json)、[`prepare.cjs`](../ops/account-refresh-20261005/prepare.cjs)、[`payload.json`](../ops/account-refresh-20261005/payload.json) |
| `content-20261004/` | 24 张游戏主题示例文章封面 WebP | [`prepare.cjs`](../ops/content-20261004/prepare.cjs)、[`posts-a.cjs`](../ops/content-20261004/posts-a.cjs)、[`posts-b.cjs`](../ops/content-20261004/posts-b.cjs) |
| `article-illustrations-20261004/` | 36 张示例文章正文插图 WebP | [`briefs.json`](../ops/article-illustrations-20261004/briefs.json)、[`prepare.cjs`](../ops/article-illustrations-20261004/prepare.cjs)、[`payload.json`](../ops/article-illustrations-20261004/payload.json) |

头像准备脚本从 [DiceBear](https://www.dicebear.com/) 的样式接口读取 SVG，再转为本地 WebP；对应 payload 记录了各素材的来源页面、文件指纹及 `CC0 1.0` 字段。这里陈述的是仓库已有来源记录，不把该字段解释为对本仓库全部素材的统一授权。

封面与正文插图是为演示攻略内容准备的 AI 生成游戏主题图，不能当作官方宣传图、实机截图或攻略操作时机的证据。相关游戏名称、角色和品牌不代表与官方存在关联。

## 使用与许可边界

本仓库目前暂未选择或附带开源许可证；本说明**不向外授予代码或素材的统一开源许可**。代码、生成插图、第三方头像的来源与许可范围应分别核对，不能用其中一种材料的说明替代其他材料的授权。

本机图片源路径及生成工具记录不属于通用安装依赖。历史内容脚本是否能够重跑，取决于源文件、本地快照和目标数据；请先阅读 [`ops/README.md`](../ops/README.md)，不要为了查看素材而执行任何 `publish.cjs`。
