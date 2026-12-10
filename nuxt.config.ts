// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: false },

  // 模块注册顺序即加载顺序。Vant 与 Element Plus 都依赖组件自动导入，
  // 两者组件前缀不同（VanButton / ElButton），可以共存，但禁止在同一页面混用样式。
  modules: ['@pinia/nuxt', '@vant/nuxt', '@element-plus/nuxt', 'nuxt-auth-utils', '@nuxt/eslint'],

  // eslint 模块只负责生成 .nuxt/eslint.config.mjs 供 eslint.config.mjs 复用，
  // 不开启 stylistic（格式化交给 Prettier），避免两套规则互相打架。
  eslint: {
    config: {
      stylistic: false,
    },
  },

  // 全局样式只在这一处引入，组件内不要再 import，避免样式重复打包。
  css: ['~/assets/styles/main.scss'],

  // 开发服务器默认只监听 localhost，同一局域网的手机无法用本机内网 IP 打开。
  // 监听 0.0.0.0 表示接受所有网卡的连接，手机访问 http://<本机IPv4>:3000 即可；
  // 只在 `nuxt dev` 生效，不影响 build/preview 的产物。
  devServer: {
    host: '0.0.0.0',
    port: 3000,
  },

  // 会话配置，最终会作为 h3 useSession 的 config 使用。
  //
  // maxAge（AUTH-05：会话有效期 7 天）：
  //   h3 只有拿到 maxAge 才会做两件事：给 Cookie 写 expires，并给 iron seal 带 ttl；
  //   服务端解封时还会校验会话年龄。不配的话 Cookie 没有 expires（关浏览器即失效），
  //   封印也没有服务端过期校验，与规范不一致。
  //   注意这是「从会话创建时间起算」的绝对 7 天，不是每次请求续期（h3 不会刷新 createdAt），
  //   到期后浏览器不再发送 Cookie，用户必须重新登录。改这个值要同步 docs/domain.md 的 AUTH-05。
  //
  // cookie.secure：h3 的 useSession 默认带 Secure 标记。浏览器只允许在 HTTPS
  //   或 localhost 这种「安全上下文」里写入 Secure Cookie，手机用 http://<内网IP>:3000
  //   访问时会直接丢弃它，表现为「登录接口返回成功，但页面仍然是未登录」。
  //   所以只在开发环境关闭 Secure；NODE_ENV=production 时保持默认 true，线上必须走 HTTPS。
  runtimeConfig: {
    session: {
      maxAge: 60 * 60 * 24 * 7,
      cookie: {
        secure: process.env.NODE_ENV === 'production',
      },
    },
  },
})
