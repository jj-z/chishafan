<script setup lang="ts">
// 用户端统一布局：内容区 + 底部导航。管理端会使用另一套 Element Plus 布局，不复用这里。
const route = useRoute()

/**
 * 只有四个主 tab 页显示底部导航；二级页（聊天 / 就餐记录 / 口味偏好 / 菜品详情 / 登录注册）
 * 有自己的顶部返回栏，再叠一条 tabbar 会占掉 50px 且两个导航语义打架。
 * 用路由白名单判断而不是新建一套 layout：两者的区别只有「有没有 tabbar」，不值得拆布局。
 */
const TAB_PATHS = ['/', '/dishes', '/favorites', '/me']
const hideTabbar = computed(() => !TAB_PATHS.includes(route.path))

/**
 * 自带底部固定操作栏的页面：口味偏好保存栏、菜品详情操作栏。
 * 这两页的操作栏 fixed 在视口底部，备案号必须让出这段高度（约 66px + 安全区），
 * 否则会被压在操作栏下面，等于没展示。
 */
const ACTION_BAR_PATHS = ['/preferences']
const hasActionBar = computed(
  () => ACTION_BAR_PATHS.includes(route.path) || /^\/dishes\/[^/]+$/.test(route.path),
)

/**
 * 认证页（登录 / 注册 / 找回密码 / 重置密码 / 确认邮箱）是「标题 + 表单正好一屏」的独立视觉，
 * 布局层的 footer 会多顶出一条滚动、把照片背景与表单推出视口，破坏原来的排版；
 * 所以这几页的备案号由 AuthShell 自己在底部绝对定位渲染。
 */
const AUTH_PATHS = ['/login', '/register', '/forgot-password', '/reset-password', '/confirm-email']
const isAuthPage = computed(() => AUTH_PATHS.includes(route.path))

/**
 * 备案号在除聊天页、认证页之外的所有页面展示，四个主 tab 页（尤其是首页 /）必须在其中：
 * 工信部备案核查的第一条就是「网站主页需展示与备案一致、可核验的 ICP 编号」，
 * 首页不展示会被直接驳回。
 * 聊天页排除在外的原因：它是 100dvh 的整屏流式布局（输入条在文档流末尾），
 * 布局层再插一个 footer 会把整页顶出视口，备案号要往下滚才能看到；
 * 所以聊天页由页面自己在输入条上方渲染一份（见 pages/(meal)/chat.vue）。
 */
const showFooter = computed(() => route.path !== '/chat' && !isAuthPage.value)
</script>

<template>
  <div class="app-shell">
    <main class="app-main">
      <slot />
    </main>

    <!-- 导航色与全局设计令牌保持一致的手工值：Vant 的 active-color 只接受颜色字符串，读不到 CSS 变量 -->
    <van-tabbar v-if="!hideTabbar" route active-color="#e4681f" inactive-color="#8b6a47">
      <van-tabbar-item to="/" icon="smile-o">吃啥饭</van-tabbar-item>
      <van-tabbar-item to="/dishes" icon="orders-o">菜品库</van-tabbar-item>
      <van-tabbar-item to="/favorites" icon="star-o">收藏</van-tabbar-item>
      <van-tabbar-item to="/me" icon="user-o">我的</van-tabbar-item>
    </van-tabbar>

    <!-- ICP 备案号：除聊天页外全站展示，首页等主 tab 页必须有（备案核查项）。
         margin-top:auto 让它成为 sticky footer：内容不满一页时被推到视口底部，
         内容超出时跟随内容结束。底部有固定栏的页面（tabbar / 操作栏）要按各自高度让位。 -->
    <footer
      v-if="showFooter"
      class="app-footer"
      :class="{
        'app-footer--above-tabbar': !hideTabbar,
        'app-footer--above-action-bar': hasActionBar,
      }"
    >
      <IcpRecord />
    </footer>
  </div>
</template>

<style lang="scss" scoped>
// 这里不要再给 .app-shell 写 background：scoped 会编译成 .app-shell[data-v-x]，
// 权重高于 main.scss 里的 .app-shell，会把纸纹颗粒和上下暗角一起覆盖成平涂色。
// 底色与质感统一由全局 .app-shell 负责。
.app-shell {
  // flex column + min-height 100dvh 是实现 sticky footer 的核心：
  // 子项 main flex:1 吃满剩余空间，footer 用 margin-top:auto 被推到底部
  // —— 无论内容多少，footer 要么贴视口底、要么贴内容底。
  display: flex;
  flex-direction: column;
}

.app-main {
  // flex:1 让内容区吃掉所有剩余高度，main 里的内容不满时自然留空白给 footer 贴底。
  flex: 1 0 auto;

  // 底部占位不再写在这里：tab 页由 .app-footer--above-tabbar 让出 tabbar 的高度，
  // 避免「内容区留白 + footer 留白」重复计算导致页面多出半屏空白。
  padding-bottom: 0;
}

.app-footer {
  flex-shrink: 0;
  // margin-top:auto 实现 sticky footer 的关键：flex 容器里 auto margin
  // 会吃掉所有可用剩余空间，把自身推到最末端。
  margin-top: auto;
  padding: 6px 16px 10px;
  text-align: center;
  font-size: 12px;
  // 备案号是核查项，不能用最浅的一档灰，保证在纸色底上清晰可读
  color: var(--app-color-text-secondary);
  line-height: 1.4;

  // 主 tab 页：底部有 50px 的固定 tabbar，备案号必须让出这段高度才能完整露出来
  &--above-tabbar {
    padding-bottom: calc(58px + env(safe-area-inset-bottom));
  }

  // 口味偏好 / 菜品详情：底部是约 66px 的固定操作栏（46px 按钮 + 上下 10px 内边距），
  // 再多留 8px 间隙，备案号才不会被操作栏的上边框压住
  &--above-action-bar {
    padding-bottom: calc(74px + env(safe-area-inset-bottom));
  }
}
</style>
