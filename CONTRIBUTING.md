# 贡献与开发约定

感谢阅读和反馈。提交修改前请先查看 [开发指南](./docs/development.md)、[架构边界](./docs/architecture.md) 和 [测试说明](./docs/testing.md)。仓库暂未指定开源许可证；外部代码贡献的授权安排请先与维护者确认，不默认视为 MIT 或其他许可。

## 问题反馈

- Bug：使用 Issue 模板，说明操作步骤、期望 / 实际结果、设备与浏览器、复现范围。
- 功能：先说明要解决的问题和现有行为，不直接以新增依赖或重构作为目标。
- 安全问题：先看 [SECURITY.md](./SECURITY.md)，不要公开密码、token、私钥或可直接利用的敏感细节。
- 日志、截图和请求示例请脱敏，不提供真实用户数据或服务器环境文件。

## 修改流程

1. 从当前默认分支建立范围清晰的分支，先讨论较大的接口 / 数据结构变化。
2. 保持现有业务行为；修复缺陷时添加能覆盖原问题的回归。
3. 接口变化同步 `docs/openapi.json`、前端类型和调用方法、后端测试；迁移新增版本，不修改线上已执行迁移来冒充新版本。
4. 沿用现有 TypeScript / Vue / JS / CSS 风格及 ESLint。不要为小变更全量格式化无关代码，不额外引入根级格式系统。
5. Shell、Dockerfile、Nginx、YAML 按 `.gitattributes` 保持 LF；不要提交构建输出、依赖目录或个人生成元数据。

## 本地验证

在仓库根目录按修改范围运行：

```bash
npm test --prefix client
npm run lint --prefix client
npm run build --prefix client
npm run test:unit --prefix server
```

后端业务回归需独立 MySQL 环境，详情见测试指南。`npm test --prefix server` 不是只读检查，会创建并销毁本轮拥有的测试库；不要对生产运行或给生产账号扩权来绕过测试限制。

PR 请写清变更原因、影响范围、实际执行命令和结果、未覆盖事项。不要把“配置了 CI”写成“CI 已通过”，也不要把随机字节上传测试等同真实编码端到端验证。

## 提交与评审

- 建议使用明确的提交主题，例如 `docs: clarify local database setup`、`fix: reject stale review decisions`。
- 避免把无关 UI、SQL、依赖升级混进一个修复。
- 涉及公开 / 私有内容、权限、资产回收、计数和审核时，解释并发、失败和回退边界。
- 不提交 `.env`、数据库备份、uploads、日志、证书、个人联系方式或可用账号口令。

本仓库的 CI 只做验证，不自动部署生产。`ops/` 中固定日期的维护脚本不是通用发布工具，不能为了验证 PR 直接运行到真实服务器。
