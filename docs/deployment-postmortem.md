# 部署故障复盘（2026-12-01）

## 背景

项目从"本地 Docker 跑通"到"上线腾讯云轻量 4C4G 广州服务器"，使用 Caddy 作为 HTTPS 反向代理。最终架构：

```
chishafan.zhengjj.cn  →  Nuxt app（吃啥饭主站）
zhengjj.cn            →  Caddy 直接 serve 静态页（个人主页占位）
www.zhengjj.cn        →  301 跳 zhengjj.cn
```

**涉及组件**：Docker Compose + Caddy 2 + Nuxt 4 (Nitro) + PostgreSQL + pgvector

---

## 故障链（按时间顺序）

### 故障 1：`git pull` 报本地改动冲突

**现象**：
```
error: Your local changes to the following files would be overwritten by merge:
        package-lock.json
        scripts/backup-db.sh
```

**根因**：之前为了绕过 GitHub 拉取超时，手动在服务器上上传了 `package-lock.json`（修复 npm ci 校验失败），以及 `chmod +x backup-db.sh`。这些改动在服务器本地存在，但没提交。

**修复**：
```bash
git stash    # 临时收起来
git pull
git stash drop
```

**教训**：
- 服务器上的临时改动要及时 stash，否则每次 pull 都卡
- 能在本地修好 push 的，不要在服务器上直接改

---

### 故障 2：`docker compose down -v` 删掉所有数据

**现象**：数据库数据全部丢失，演示用户和菜品都没了。

**根因**：为了清 Caddy 的 `autosave.json`（Caddy 运行时自动保存的配置快照），执行了 `docker compose down -v`。但 `-v` 会把**所有具名卷**都删掉：
- `chishafan_pgdata`（PostgreSQL 数据）→ 没了
- `chishafan_uploads`（上传的菜品图）→ 没了
- `chishafan_caddy_data`（证书）→ 没了
- `chishafan_caddy_config`（Caddy 配置快照）→ 没了

**修复**：重新 `docker compose run --rm seed` 灌入演示数据。

**正确做法**：
```bash
# 清 Caddy 配置快照：只清它自己的卷
docker compose stop caddy
docker volume rm chishafan_caddy_config
# 或者只删文件
docker compose exec caddy rm -f /config/caddy/autosave.json
```

**教训**：
- `docker compose down -v` 是核弹，不是手术刀
- 执行前一定要有备份（凌晨 3 点定时备份已经配好，但当时还没到时间）

---

### 故障 3：Caddyfile 里的反引号（折腾最久）

**现象**：
- Caddy 容器里 `cat /etc/caddy/Caddyfile` 显示 redir 行有反引号
- 比如 `redir \`https://zhengjj.cn{uri}\` 301`，而不是干净的 `redir https://zhengjj.cn{uri} 301`
- 导致 www 跳转时 Location 头里也带反引号

**尝试过的修复（都失败了）**：

| 方法 | 命令 | 为什么没用 |
|---|---|---|
| heredoc | `cat > file <<'EOF' ... EOF` | 用户复制粘贴时把反引号带进了 heredoc 内容 |
| printf | `printf '%s\n' ...` | Python heredoc 里也带了反引号 |
| sed | `sed -i 's/`//g' file` | 语法对，但文件里**根本没反引号**（xxd 证明干净）——反引号来自别处 |
| base64 编码 | 编码后解码写入 | 用户粘贴解码命令时带反引号导致 `invalid input` |
| `docker compose exec caddy sh -c 'cat > ...'` | 容器内写 Caddyfile | sh 的字符串处理也受粘贴内容影响 |

**真正的根因**：
服务器上的 Caddyfile 有两个叠加问题：
1. **compose 的 volumes 挂载行缺失**：服务器上 compose 里 caddy 服务没有 `- ./Caddyfile:/etc/caddy/Caddyfile:ro`，容器一直用镜像自带的默认 Caddyfile（默认 Caddyfile 里有反引号）
2. **Caddy 的 autosave.json**：即使 Caddyfile 写对了，Caddy 启动后会把运行时配置存到 `/config/caddy/autosave.json`，下次启动优先读它。删了 compose 挂载行又删了 autosave 卷，才真正让 Caddy 读宿主机文件

**怎么发现的**：
```bash
# 关键对比命令
xxd /opt/chishafan/Caddyfile | head -40                    # 宿主机文件：干净无反引号
docker compose exec caddy cat /etc/caddy/Caddyfile         # 容器内文件：有反引号
docker inspect chishafan-caddy-1 | grep Mounts             # 发现没有 type: bind
grep -A12 'caddy:' docker-compose.yml | grep volumes       # compose 里确实没挂载行
```

**正确修复**：
1. 在服务器上 `nano docker-compose.yml` 手动补上挂载行
2. `docker compose down -v`（这次是必要的，因为要重建 Caddy 卷 + compose 配置）
3. `docker compose up -d`

**教训**：
- **遇到"文件看起来对但程序行为不对"，立刻看容器内的真实文件**，不要猜
- compose 的 volumes 挂载行缺失 = Caddy 用默认配置，和宿主机文件无关
- shell 的 heredoc、printf、sed 在处理反引号时**非常不可靠**，尤其是复制粘贴场景。最稳的方式：**本地用 Python 写好文件，git push，服务器 git pull**
- `docker compose exec caddy cat /etc/caddy/Caddyfile` 和 `xxd` 是排这个问题的黄金组合

---

### 故障 4：个人主页抢占 Nuxt SSR 首页（最隐蔽）

**现象**：
- Caddy 反向代理配置完全正确（`reverse_proxy app:3000`）
- Caddy adapt 输出正确
- 但 `chishafan.zhengjj.cn` 始终显示个人主页静态页
- `curl https://chishafan.zhengjj.cn | grep title` → 个人主页的 title

**排查路径**：
```bash
# 1. Caddy 看起来对 → 跳过 Caddy 配置
# 2. 从 Caddy 容器内部请求 app（绕过 Caddy）
docker compose exec caddy wget -qO- http://app:3000/ | head -5
→ 还是个人主页！说明 Caddy→app 链路是对的，问题在 app 自己

# 3. 服务器直连 app 容器（彻底绕过 Caddy）
curl -s http://127.0.0.1:3000/ | head -5
→ 还是个人主页！确认问题在 Nuxt/Nitro 层

# 4. 检查 Nuxt build 产物
docker compose exec app ls -la .output/public/
# 发现有 index.html！
```

**根因**：
个人主页 HTML 放在了项目的 `public/index.html`。但 Nuxt 的 `public/` 目录有**双重身份**：

```
public/
├── dishes/          ← Nuxt 静态资源（图片等），build 时复制到 .output/public/
├── favicon.ico      ← 同上
├── index.html       ← ⚠️ 个人主页 HTML 也被一起复制到 .output/public/index.html！
└── img/             ← 同上
```

Nitro（Nuxt 的运行时）发现 `.output/public/index.html` 存在，就**直接 serve 它作为根路径静态文件**，完全跳过 SSR。无论 Caddy 怎么反代，反代到的 app 根路径已经被静态文件抢占了。

**修复**：
```bash
# 把个人主页移到独立目录
mv public/index.html static-homepage/index.html

# compose 挂载改指向新目录
# docker-compose.yml caddy volumes:
#   - ./static-homepage:/var/www/zhengjj:ro
```

修复后的目录结构：
```
项目根目录/
├── public/              ← Nuxt 静态资源（只放图片、favicon）
├── static-homepage/     ← 个人主页占位 HTML（独立，Nuxt build 不碰）
│   └── index.html
└── docker-compose.yml
```

**教训**：
- Nuxt 的 `public/` 目录**只能放静态资源**（图片、字体、favicon），不能放会被 Nitro 当根路径的 `index.html`
- AI 生成配置时容易忽略这个机制——AI 只会考虑"Caddy 挂这个目录就能 serve 静态页"，没考虑到**同一份文件也会被 Nuxt build 处理**
- 排查反向代理问题时，**先绕过代理直连后端**，能立刻把问题定位到"Caddy 层"还是"应用层"

---

## 运维操作安全清单（从这次事故总结）

| 操作 | 安全命令 | 绝对别用 |
|---|---|---|
| 改了代码重新构建 | `docker compose up -d --build` | |
| 改了 compose 的 volumes | `docker compose up -d --force-recreate` | |
| 改了 Caddyfile | `docker compose restart caddy` | |
| 改了 app 环境变量 | `docker compose up -d`（compose 会注入新 env） | |
| 重启某个服务 | `docker compose restart <服务名>` | |
| 清 Caddy 配置快照 | `docker compose exec caddy rm -f /config/caddy/autosave.json` | |
| 清 Caddy 数据卷 | `docker compose stop caddy && docker volume rm chishafan_caddy_config` | |
| 关机保留数据 | `docker compose down` | |
| 清空所有数据卷 | 备份确认 → `docker compose down -v` | ❌ 日常操作 |

---

## 备份验证（事故后补的安全垫）

```bash
# 手动触发一次备份
cd /opt/chishafan
./scripts/backup-db.sh
ls -lh backups/
# 下载到本地存好（第一份生产安全垫）

# 以后自动备份（crontab 已配）
# 0 3 * * * cd /opt/chishafan && ./scripts/backup-db.sh >> ./backups/backup.log 2>&1
```

恢复流程（万一再炸）：
```bash
# 确保 app 和 db 都在运行
docker compose up -d
# 用某个时间点的 dump 恢复
./scripts/restore-db.sh backups/chishafan-YYYYMMDD-HHMMSS.dump
```
