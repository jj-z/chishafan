# =============================================================================
# 生产镜像构建脚本
#
# 为什么要分阶段（multi-stage build）：
#   构建时需要完整源码、devDependencies、编译器；运行时只需要打包产物。
#   分阶段可以让最终镜像只保留 .output，体积更小、启动更快、攻击面更小。
#
# 阶段顺序：deps（装依赖）→ build（生成 Prisma Client + Nitro 产物）
#          → migrator（迁移工具）→ runner（最终运行镜像）
#
# 迁移为什么不放启动脚本：
#   多实例同时执行 `prisma migrate deploy` 会争抢数据库迁移锁，
#   因此迁移交给 compose 的一次性 migrate 服务或发布流水线单独执行。
# =============================================================================

# ---------- 阶段 1：deps，只负责安装依赖 ----------
FROM node:22-bookworm-slim AS deps

# 选 bookworm-slim（Debian 12 精简版）而不是 alpine：
#   - slim 体积已经很小，且使用 glibc，Prisma 引擎、sharp 等原生依赖无需额外适配；
#   - alpine 使用 musl libc，部分原生模块需要重新编译或安装兼容包，容易踩坑。
WORKDIR /app

# 只拷依赖清单，不拷源码：
#   Docker 按“文件内容是否变化”决定是否复用缓存。
#   只要 package.json / package-lock.json 没变，下面的 npm ci 就能命中缓存，
#   修改业务代码不会导致重新安装依赖，构建速度会快很多。
COPY package.json package-lock.json ./

# npm ci 严格按 lockfile 安装，保证本地、CI、生产三处依赖版本完全一致；
# 它还会校验 package.json 与 lock 是否同步，不同步直接失败，避免“悄悄装错版本”。
# --ignore-scripts：npm ci 默认会执行 postinstall（本项目的 nuxt prepare），
#   但此时源码还没拷进来，prepare 会失败，所以先跳过；
#   真正的生成动作放到 build 阶段、源码就位之后再执行。
RUN npm ci --ignore-scripts

# ---------- 阶段 2：build，生成 Prisma Client 与 Nitro 产物 ----------
FROM node:22-bookworm-slim AS build
WORKDIR /app

# 直接复用 deps 阶段装好的 node_modules，避免重复下载安装。
COPY --from=deps /app/node_modules ./node_modules

# 拷入完整源码。
# .dockerignore 已排除 node_modules、.env、.git、.data 等无需进入镜像的内容，
# 既减小构建上下文，也避免把本地密钥打进镜像层。
COPY . .

# 两步必须按顺序执行：
#   1. prisma generate：业务代码 import 的是生成的 Prisma Client，
#      不先生成，构建阶段会报“找不到模块”。生成目录在 shared/generated，
#      Nitro 打包时会把它一起带入 .output。
#   2. npm run build：即 nuxt build，产出可独立运行的 .output 目录。
RUN npx prisma generate && npm run build

# ---------- 阶段 3：migrator，数据库迁移工具镜像 ----------
# 继承 build 而不是 runner：迁移需要 prisma CLI 和 tsx（在 devDependencies 里），
# 而最终 runner 镜像为了体积不会包含这些开发依赖。
FROM build AS migrator

# 一次性容器：启动后执行迁移，执行完退出。
# 用 deploy 而不是 dev：
#   - deploy 只应用仓库里已提交的迁移文件，幂等，适合生产；
#   - dev 会在运行时对比 schema 并生成新迁移，生产环境禁用。
CMD ["npx", "prisma", "migrate", "deploy"]

# ---------- 阶段 4：runner，最终运行镜像 ----------
FROM node:22-bookworm-slim AS runner
WORKDIR /app

# NODE_ENV=production 会触发框架的生产行为：
#   - session Cookie 自动加 Secure（因此必须配 HTTPS，否则登录态写不进去）；
#   - 错误响应不返回堆栈细节；
#   - 启用生产优化。
ENV NODE_ENV=production

# 容器内必须监听 0.0.0.0：
#   若只监听 127.0.0.1，端口映射和同一网络中的其他容器都访问不到。
ENV HOST=0.0.0.0
ENV PORT=3000

# 以非 root 用户运行：
#   应用被攻破时，攻击者在容器内只有普通用户权限，
#   降低其篡改文件、利用挂载卷或内核漏洞的破坏面。
#   uid 固定为 1001，便于排查卷目录权限问题。
RUN useradd --system --uid 1001 nuxt

# 只拷构建产物，不拷源码和 node_modules：
#   Nitro 的 .output 已经包含运行所需依赖，
#   因此最终镜像更小、启动更快，也不暴露源码。
COPY --from=build /app/.output ./.output

# 上传目录必须先建好并修改属主：
#   compose 的具名卷第一次挂载到容器时，目录属主是 root；
#   而应用以 nuxt 用户运行，不提前 chown 就没有写权限，后台上传图片会直接 500。
RUN mkdir -p /app/.data/uploads && chown -R nuxt:nuxt /app/.data

# 切换到非 root 用户运行，之后的进程都不再拥有 root 权限。
USER nuxt

# 声明容器监听端口。注意：EXPOSE 只是文档说明，真正对外暴露靠 compose 的 ports。
EXPOSE 3000

# Nitro 构建产物的标准入口。
# 用 node 直接运行，不经过 npm，避免多一层进程和信号转发问题。
CMD ["node", ".output/server/index.mjs"]
