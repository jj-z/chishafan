# 部署笔记

> 记录本项目在腾讯云轻量服务器上的部署方式、已完成步骤和后续待办。
> 本文件不包含任何密码、密钥；实际值见服务器 `/opt/chishafan/.env`。

## 1. 为什么“拉了代码就部署好了”

Git 只是把**源码**放到服务器上，真正让服务跑起来的是 `docker compose up -d --build`：

1. Compose 读取 `docker-compose.yml`
2. 按 `Dockerfile` 在**服务器上现场构建** app 镜像：安装依赖 → `prisma generate` → `nuxt build` → 打包运行层
3. 从镜像源拉取 `pgvector/pgvector:pg16` 作为数据库
4. 启动顺序：`db`（健康检查通过）→ `migrate`（执行 `prisma migrate deploy` 建表，跑完退出）→ `app`
5. 数据通过 Docker 卷持久化：`pgdata`（数据库）、`uploads`（菜品图片）

所以不需要在本地打包镜像再上传，这叫“源码 + 服务器构建”模式。
另一种模式是本地构建镜像 → 推送到镜像仓库 → 服务器拉取，本项目没有采用。

## 2. 部署架构

| 组件 | 说明 |
|---|---|
| `app` | Nuxt/Nitro 应用，容器内监听 3000 |
| `db` | PostgreSQL 16 + pgvector，数据在 `pgdata` 卷 |
| `migrate` | 一次性容器，执行数据库迁移后退出 |
| `uploads` 卷 | 上传的菜品图片 |
| 对外端口 | 当前只在本机 3000，未对公网开放 |

## 3. 服务器信息

- 厂商/规格：腾讯云轻量应用服务器，4 核 4G，40G 磁盘
- 系统：Ubuntu 24.04 LTS
- 代码目录：`/opt/chishafan`（shallow clone，分支 `main`）
- Docker：29.x，Compose v2（含 `docker-compose-v2` 插件）
- 时区：`Asia/Shanghai`
- 防火墙：仅 22 / 80 / 443
- 公网 IP：见腾讯云控制台（不在仓库中记录）

## 4. 首次部署步骤（已执行）

```bash
# 1. 准备目录并拉代码
sudo mkdir -p /opt/chishafan && sudo chown $USER:$USER /opt/chishafan
git clone --depth 1 https://github.com/jj-z/chishafan.git /opt/chishafan

# 2. 生产环境变量
cd /opt/chishafan
cp .env.example .env
openssl rand -base64 32   # 填入 NUXT_APP_SECRET
nano .env

# 3. 构建并启动
docker compose up -d --build
docker compose ps
curl -s http://127.0.0.1:3000/api/health; echo

# 4. 灌演示数据（仅首次，之后不要再跑）
docker compose run --rm seed
```

## 5. `.env` 必填项（值不入库）

| 变量 | 说明 |
|---|---|
| `DATABASE_URL` | `postgresql://postgres:<密码>@db:5432/chishafan?schema=public`，host 必须是 `db` |
| `POSTGRES_PASSWORD` | 与 `DATABASE_URL` 中的密码一致 |
| `NUXT_APP_SECRET` | ≥32 字符随机串，生成后固定不变 |
| `NUXT_APP_URL` | 正式站点地址，如 `https://zhengjj.cn` |
| `NUXT_LLM_BASE_URL` | 必须包含 `/chat/completions` |
| `NUXT_LLM_MODEL` | 如 `glm-4-flash` |
| `NUXT_LLM_API_KEY` | 生产专用 Key |
| `NUXT_EMBEDDING_API_KEY` | 向量化 Key（可与 LLM 同一个智谱 Key，已验证 `embedding-3` 返回 1024 维）；**不配则知识库检索降级为关键词匹配** |
| `NUXT_EMBEDDING_MODEL` | 默认 `embedding-3`，维度必须与 `vector(1024)` 一致 |

> 补齐向量化后要回填一次历史数据：`docker compose run --rm embed`（已嵌入的片段会自动跳过，加 `npm run db:embed -- --force` 才全量重算）。
>
> 注意：**不能用 `docker compose exec app` 执行**——runner 镜像只有 `.output`，没有 `package.json` 和 `scripts/`，会报 `ENOENT: /app/package.json`。`embed` 服务复用 migrator 镜像（含 devDependencies 的 `tsx`），用完即删。

## 6. 日常更新

```bash
cd /opt/chishafan
git pull
docker compose up -d --build   # 会先跑 migrate，再重启 app
```

注意：数据库迁移只前进不回滚，回滚代码前先确认没有不可逆迁移。

## 7. 备份与恢复

- 脚本：`scripts/backup-db.sh`、`scripts/restore-db.sh`
- 宿主机没有 `pg_dump` 时，脚本自动通过 `docker compose exec db` 执行
- 已配置 crontab：每天 03:00 备份到 `backups/`
- 恢复演练：`./scripts/restore-db.sh backups/<文件>.dump`

```bash
crontab -l
ls -lh /opt/chishafan/backups/
```

图片备份可另行打包 `uploads` 卷。

## 8. 待办

- [ ] 域名实名认证通过
- [ ] DNSPod 添加 A 记录（`@`、`www`）指向服务器 IP
- [ ] ICP 备案通过
- [ ] 添加 Caddy 反向代理，配置 HTTPS
- [ ] app 端口改为仅监听 `127.0.0.1:3000`，db 改为 `127.0.0.1:5434:5432`
- [ ] seed 后立即修改管理员密码，禁用/删除演示账号
- [ ] 配置 Resend 并验证域名（找回密码邮件）
- [ ] 上线验收：登录保持、AI 推荐、上传重启后仍在、sitemap/robots
- [ ] 本地两个提交待推送：`1cba403`（lockfile 修复）、`c6673a1`（脚本执行权限）

## 9. 已遇到的问题与处理

| 现象 | 原因 | 处理 |
|---|---|---|
| `docker.io` 拉取超时 | Docker Hub 被网络拦截 | `/etc/docker/daemon.json` 配置国内镜像加速器后重启 docker |
| 构建报 `npm ci` 与 lock 不同步（Missing: crossws） | 本机 npm 11 生成的 lock 与镜像内 npm 10 不兼容 | 用 npm 10 重新生成 lockfile |
| IP 访问登录后又变未登录 | 生产环境 Cookie 带 `Secure`，HTTP 下被浏览器丢弃 | 必须配置 HTTPS（Caddy） |
| 页面能打开但没有数据 | 迁移只建表，不灌数据 | 执行一次 `docker compose run --rm seed` |
| 首页时间/备份时间不对 | 服务器默认时区不是北京时间 | `timedatectl set-timezone Asia/Shanghai` |

## 10. 日志、监控与告警

分三层：项目自带业务能力、服务器/Docker、腾讯云平台。

### 10.1 项目自带

| 能力 | 位置 | 说明 |
|---|---|---|
| 管理操作审计 | 后台 `/admin/audit-logs` | 记录禁用/启用用户、改角色、重置密码、菜品和分类的增删改，存于 `admin_audit_logs` |
| 数据概览 | 后台 `/admin` | 用户数、菜品数、推荐统计等 |
| 健康检查 | `GET /api/health` | 返回数据库状态、运行时长、探活延迟；数据库不可用返回 503 |
| 错误日志 | `docker compose logs app` | 5xx 错误以单行 JSON 输出，含 `requestId`、方法、路径、状态码、堆栈 |
| 启动自检 | 应用启动日志 | 生产环境缺必填变量直接启动失败；LLM/邮件/向量化按组校验 |

限制：

- 错误日志只记录 5xx，4xx 属于预期客户端错误，不记录
- 容器日志驱动为 `json-file`，上限 3 × 10MB，滚动后旧日志会丢失，不是长期存储

### 10.2 服务器与 Docker

```bash
docker compose ps                     # 容器状态、启动时间
docker compose logs -f app            # 实时应用日志
docker compose logs --tail=100 app    # 最近 100 行
docker compose logs migrate           # 迁移执行记录
docker compose stats                  # CPU / 内存 / 网络实时占用
free -h && df -h /                    # 内存和磁盘
sudo journalctl -u docker --no-pager -n 50   # Docker 守护进程日志
tail -50 /opt/chishafan/backups/backup.log   # 备份执行记录
```

按 requestId 串联一次请求：

```bash
docker compose logs app | grep '"level":"error"'
```

### 10.3 腾讯云平台（预警在此配置）

1. 轻量控制台 → 监控：查看 CPU、内存、带宽、流量曲线
2. 云监控 → 告警策略：CPU 持续 5 分钟 > 80%、内存 > 85%、磁盘 > 80%、月流量达 80%
3. 云监控 → 拨测：对 `https://<域名>/api/health` 做 HTTP 拨测，非 200 即告警
4. 绑定告警接收人的手机号和邮箱

### 10.4 当前缺口

| 缺口 | 影响 | 后续方案 |
|---|---|---|
| 集中式日志 | 容器日志滚动丢失，无法按天查询 | 腾讯云日志服务 CLS |
| 前端错误上报 | 浏览器报错不可见 | 接入 Sentry |
| 主动告警 | 服务器故障无人通知 | 上文云监控 + 拨测 |
| 链路追踪 | 慢请求难以定位 | 量级上来后再考虑 APM |
| 限流/配额历史 | 内存实现，重启清零，无记录 | 改为数据库或 Redis |

### 10.5 排查顺序

1. `docker compose ps` 确认容器是否在跑
2. `docker compose logs --tail=100 app` 看报错
3. `curl -s http://127.0.0.1:3000/api/health` 确认数据库是否可用
4. `free -h` / `df -h /` 排除内存和磁盘问题
5. 以上正常则看腾讯云监控的 CPU、带宽、流量曲线

## 11. 常用命令速查

```bash
docker compose ps                      # 容器状态
docker compose logs -f app             # 应用日志
docker compose logs --tail=50 migrate  # 迁移日志
docker compose restart app             # 重启应用
docker compose down                    # 停止（不删数据）
docker compose down -v                 # 停止并删除数据卷（危险）
curl -s http://127.0.0.1:3000/api/health
```
