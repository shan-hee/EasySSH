# EasySSH 后端维护指南

本文件适用于 `server/`。只改本任务涉及的后端代码；不要顺手修改前端、覆盖已有改动、连接生产服务或提交密钥、令牌、连接串和业务数据。

## 代码放在哪里

- [cmd/api](cmd/api/)：`main.go` 负责入口与数据库初始化，`application.go` 装配服务，`router.go` 挂载公共中间件，`serve.go` 管理监听、激活与退出。
- [internal/api/routes](internal/api/routes/)：按业务注册路由和访问策略；[internal/api/rest](internal/api/rest/) 与 [internal/api/ws](internal/api/ws/) 负责协议适配，不承载领域规则。
- [internal/domain](internal/domain/)：业务规则、状态转换和仓储接口；[internal/infra](internal/infra/) 与 [internal/storage](internal/storage/) 管理部署配置、数据库和迁移。运行与部署说明见 [README](README.md)。

## 必须保留的行为

- 接口以 [OpenAPI](../contracts/http/openapi.yaml) 为准。新增或调整接口时同步契约、路由策略和测试；不要绕开策略登记，也不要把所有者、访客、执行身份或临时票据混用。
- 托管实例确认激活前，HTTP 请求返回 503，队列和调度不派发工作。启动失败要释放已取得的资源；退出时先停止接收和处理 HTTP 请求，再停止依赖服务。
- 持久化任务的状态和派发记录应在同一事务写入。远端变更结果未知时，不自动重放或标成成功。传输过期与物理清理分开；只删除当前实例管理的文件，并保留仍被引用的产物。
- 数据库变更走现有迁移流程，参照[备份与迁移](../docs/backup-and-migrations.md)。不要把测试指向业务库；凭据走现有加密机制，不写入日志或错误响应。

## 日常检查

在 `server/` 运行。Go 源码先用 `gofmt` 格式化；日常先测试受影响的包，跨模块改动再跑全量。路由或契约变更需运行 OpenAPI 核对。

```sh
go test -mod=readonly ./internal/api/...
go test -mod=readonly ./...
go vet -mod=readonly ./...
node ../scripts/check-openapi-routes.mjs
git diff --check
```

默认用本地测试数据。仅在明确准备了独立测试数据库时才设置 `EASYSSH_TEST_POSTGRES_DSN` 或 `EASYSSH_TEST_MYSQL_DSN`。纯文档改动检查链接、命令和差异即可。
