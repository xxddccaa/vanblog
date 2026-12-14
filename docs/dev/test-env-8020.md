# 独立测试环境（8020，all-in-one 产物挂载）

> 本地无容器开发（`native:dev`）与混合宿主机开发（`host:dev`，统一入口 `18080`）见 [`docs/dev/local-dev.md`](./local-dev.md)；镜像发版规范见 [`docs/ops/release.md`](../ops/release.md)。

这台机器上有一套**独立的 all-in-one 测试环境**，用已发布的 all-in-one 镜像加上宿主机预编译产物 bind mount，在不影响两套生产栈的前提下快速验证未发版的源码改动（`/admin`、`/api`、主题、登录态、Markdown 渲染等）。

## 环境位置

- 仓库源码目录：`/root/vanblog/github_repo/vanblog`
- 测试环境目录：`/root/vanblog/test-env-vanblog`
- Compose 文件：`/root/vanblog/test-env-vanblog/docker-compose.all-in-one.latest.yml`（含四项挂载的本机专用副本）
- Compose project：`test-env-vanblog`
- 外部入口：`http://127.0.0.1:8020`
- 容器名：`test-env-vanblog-vanblog-1`

> 生产栈占用 `8019`（`vanblog`）与 `13080`（`vanblog-cc`）。测试环境必须保留独立目录、端口和 Compose project，不要操作两个生产目录，也不要用仓库原版 `deploy/docker-compose.all-in-one.latest.yml` 覆盖测试目录里的文件。

---

## 速查命令（日常迭代）

### 1. 多处改动一次编译、一次重启

```bash
cd /root/vanblog/github_repo/vanblog

pnpm build:server
pnpm build:website
# Next.js 不会自动把 static 放进 standalone。compose 单独挂载了 .next/static 时这两行可省略；
# 保留也无害，先删除旧目录是为了避免 static/static。
rm -rf packages/website/.next/standalone/packages/website/.next/static
cp -a packages/website/.next/static \
  packages/website/.next/standalone/packages/website/.next/static
pnpm build:admin

cd /root/vanblog/test-env-vanblog
docker compose -f docker-compose.all-in-one.latest.yml restart vanblog
```

### 2. 只改单个组件

```bash
# server（rebuild 会换 dist inode，必须 restart）
cd /root/vanblog/github_repo/vanblog && pnpm build:server && \
  cd /root/vanblog/test-env-vanblog && docker compose -f docker-compose.all-in-one.latest.yml restart vanblog

# website（Node 进程与 static 存在状态需重启刷新）
cd /root/vanblog/github_repo/vanblog && pnpm build:website && \
  rm -rf packages/website/.next/standalone/packages/website/.next/static && \
  cp -a packages/website/.next/static packages/website/.next/standalone/packages/website/.next/static && \
  cd /root/vanblog/test-env-vanblog && docker compose -f docker-compose.all-in-one.latest.yml restart vanblog

# admin（只读挂载供 nginx 实时读取，一般构建即生效；若遇到挂载陈旧同样 restart 即可）
cd /root/vanblog/github_repo/vanblog && pnpm build:admin
```

### 3. 等待健康状态并校验入口

```bash
until [ "$(docker inspect test-env-vanblog-vanblog-1 \
  --format '{{.State.Health.Status}}')" = 'healthy' ]; do
  sleep 5
done

curl --noproxy '*' -sS -o /dev/null -w 'front %{http_code}\n' http://127.0.0.1:8020/
curl --noproxy '*' -sS -o /dev/null -w 'admin %{http_code}\n' http://127.0.0.1:8020/admin/
curl --noproxy '*' -sS http://127.0.0.1:8020/api/admin/init/check
# -> 200；JSON 中 initialized=true 表示已初始化，false 表示需去 /admin/ 初始化
```

---

## 工作原理与挂载路径

测试环境在 `kevinchina/deeplearning:vanblog-all-in-one-latest` 镜像上挂载四组宿主机预编译产物（PostgreSQL / Redis 由容器内部托管），改完代码只需宿主机重编加重启（约 1 分钟），无需在镜像内重编（8–12 分钟）：

| 宿主机产物（来源） | 容器内挂载点 | 服务方式 | 改后是否需 restart |
| --- | --- | --- | --- |
| `packages/server/dist` | `/app/server/dist` | node 进程 | ✅ 必须（rebuild 会换 inode + 内存状态） |
| `packages/website/.next/standalone/packages/website/.next` | `/app/website/packages/website/.next` | Next.js standalone | ✅ 必须（内存加载） |
| `packages/website/.next/static`（`:ro`） | `/app/website/packages/website/.next/static` | Next.js standalone | ✅ 必须（rebuild 会换 inode，且 Next 启动时缓存 static 是否存在） |
| `packages/admin/dist`（`:ro`） | `/usr/share/nginx/html/admin/` | nginx | 通常无需（若挂载失效返回 403 则需 restart） |
| Caddyfile（镜像内置） | `/etc/caddy/Caddyfile` | caddy | ❌ 本方式不适用，需重建镜像 |

```yaml
volumes:
  - /root/vanblog/github_repo/vanblog/packages/server/dist:/app/server/dist
  - /root/vanblog/github_repo/vanblog/packages/website/.next/standalone/packages/website/.next:/app/website/packages/website/.next
  - /root/vanblog/github_repo/vanblog/packages/website/.next/static:/app/website/packages/website/.next/static:ro
  - /root/vanblog/github_repo/vanblog/packages/admin/dist:/usr/share/nginx/html/admin:ro
```

> 与生产发版的区别：生产发版时，4 个拆分镜像中的 `website` / `admin` 也是宿主机预编译产物直接打入镜像（见 `docker/website.Dockerfile`、`docker/admin.Dockerfile`）；而 **all-in-one 镜像是镜像内重编**。详见 [`docs/ops/release.md`](../ops/release.md)。

### 常见挂载与缓存陷阱

1. **inode 失效导致后端/后台不生效**：`pnpm build:server` 或 `pnpm build:admin` 会重建输出目录并改变 inode。若容器内出现 `docker exec test-env-vanblog-vanblog-1 ls /app/server/dist/` 为空或 `/admin` 返回 `403`（`/usr/share/nginx/html/admin` 为空），执行 `restart vanblog` 重新绑定即可。
2. **Next.js `.next/static` 404 导致前台无样式/乱码**：运行中的 Next.js 在启动时缓存 `.next/static` 是否存在；未重启容器直接替换静态目录会导致页面返回 `200` HTML 但所有 `/_next/static/**` 资源 `404`。用 `curl --noproxy '*' -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8020/<asset-from-view-source>` 可快速定位。
3. **修改 `.env` 时不能只 restart**：`docker compose restart` 不会重新解析 `.env`，必须重建容器：
   ```bash
   cd /root/vanblog/test-env-vanblog
   docker compose -f docker-compose.all-in-one.latest.yml \
     up -d --force-recreate --no-deps vanblog
   ```

---

## 账号管理与首次搭建

### 登录账号

8020 后台的账号密码保存在仓库根目录的 `.env.credentials`（已加入 `.gitignore`，仅存于本机），调试令牌在测试目录的 `.env`。忘记密码时不必直接改库：可用调试令牌换取 JWT 后调 `PUT /api/admin/auth` 修改（请求体密码需先按 `packages/admin/src/services/van-blog/encryptPwd.js` 规则计算），改完后同步更新 `.env.credentials`。

### 首次搭建与重置

已有测试目录直接使用现有 compose 文件即可；首次搭建时须确保 compose 已包含上述四项 bind mount 后再写入 `.env`：

```bash
TESTDIR=/root/vanblog/test-env-vanblog
mkdir -p "$TESTDIR" && cd "$TESTDIR"

cat > "$TESTDIR/.env" <<'ENV'
VANBLOG_HTTP_PORT=8020
POSTGRES_SHARED_BUFFERS=256MB
POSTGRES_WORK_MEM=8MB
POSTGRES_MAINTENANCE_WORK_MEM=64MB
POSTGRES_EFFECTIVE_CACHE_SIZE=1GB
POSTGRES_MAX_CONNECTIONS=50
POSTGRES_MAX_WAL_SIZE=1GB
REDIS_MAXMEMORY=256mb
ENV
# POSTGRES_PASSWORD / REDIS_PASSWORD 留空 -> entrypoint 自动生成强密钥到 ./secrets/

docker compose -f docker-compose.all-in-one.latest.yml pull
docker compose -f docker-compose.all-in-one.latest.yml up -d
```

停止与清理：

```bash
cd /root/vanblog/test-env-vanblog
docker compose -f docker-compose.all-in-one.latest.yml stop     # 停止但保留容器
docker compose -f docker-compose.all-in-one.latest.yml down     # 停止并删除容器/网络
# 连测试数据一起清掉：
rm -rf /root/vanblog/test-env-vanblog/{data,log,caddy,aliyunpan,secrets}
```

---

## `/api/admin/auth/debug-token` 启用与使用

该接口默认关闭，仅在 `server` 容器配置调试超级密钥后对受信任请求开放：

1. 在测试环境目录 `.env` 末尾追加密钥：
   ```bash
   cd /root/vanblog/test-env-vanblog
   echo 'VAN_BLOG_DEBUG_SUPER_TOKEN=换成你自己的随机值' >> .env
   ```
2. 使用 `--force-recreate` 使环境变量生效：
   ```bash
   docker compose -f docker-compose.all-in-one.latest.yml \
     up -d --force-recreate --no-deps vanblog
   ```
3. 确认变量已注入容器：
   ```bash
   docker compose -f docker-compose.all-in-one.latest.yml exec -T vanblog /bin/sh -lc 'printenv | grep VAN_BLOG_DEBUG_SUPER_TOKEN'
   ```
4. 通过请求头 `x-debug-super-token` 换取令牌（禁止放进 query string）：
   ```bash
   curl --noproxy '*' -sS -H 'x-debug-super-token: 你的随机值' http://127.0.0.1:8020/api/admin/auth/debug-token
   ```
   - 返回 `200` 即成功；`debug token disabled` 表示容器未读取到密钥；`debug token invalid` 表示请求头与容器密钥不一致。
   - 拿到 token 后可写入浏览器 `localStorage.token`，或在后续 `/api/admin/*` 请求中带 `token:` 请求头；调试结束后记得清理对应 origin 的 site storage。

---

## 适用范围、方式对比与自动化校验

| 改动类型 | 8020 挂载方式是否适用 | 处理方式 |
| --- | --- | --- |
| `packages/server` 普通代码 | ✅ | 宿主机 `pnpm build:server` + restart |
| `packages/website` 普通代码 | ✅ | 宿主机 `pnpm build:website` + restart（同时注意 `.next/static`） |
| `packages/admin` 普通代码 | ✅ | 宿主机 `pnpm build:admin`（挂载陈旧时 restart） |
| 新增或升级 npm 依赖 | ❌ | `node_modules` 在镜像内，需重建 all-in-one 镜像 |
| Dockerfile / Caddy / entrypoint 改动 | ❌ | 需重建 all-in-one 镜像 |
| 数据库结构或容器拓扑 | ❌ | 按完整测试与迁移流程处理 |

> 补充说明：原生评论替换 Waline 时 `server` 新增了 npm 依赖（如 `nodemailer`、`ip2region`），入口脚本、Caddy 路由和系统包（`cwebp`）也都有变动；若测试目录运行的是旧镜像，仅挂载新产物无法启动，需先重建或拉取最新 all-in-one 镜像。

| 调试方式 | 入口 | 适用场景 |
| --- | --- | --- |
| `native:dev` / `host:dev` | `18080` | 日常开发，前后端热更新最快 |
| 本文 8020 挂载方式 | `8020` | 用 all-in-one 运行形态快速验证宿主机编译产物 |
| split Docker 源码构建 | `18080` 或自定义端口 | Caddy、依赖、Dockerfile、拆分服务链路验收 |
| 完整 all-in-one 重建 | 自定义端口 | 发版前验证 all-in-one Dockerfile 与依赖图 |

### 排障与自动化测试

- 前台长时间 `502` 时排查日志：`docker logs test-env-vanblog-vanblog-1 --tail 30`（启动期一次性的 `ISRProvider ... ECONNRESET` 属于无害启动竞争）。
- 8020 人工验收不能替代仓库自动化校验：
  - 改部署文档、compose 或路由约束后：`pnpm test:deploy`
  - 改拆分或单镜像运行链路后：`pnpm test:blog-flow` / `pnpm test:blog-flow:all-in-one`
  - 发版前全量回归：`pnpm test:full`
