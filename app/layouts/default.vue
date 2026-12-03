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
 * 自带底部固定栏的页面：聊天输入条、菜品详情操作栏、口味偏好保存栏。
 * 这些页面的固定栏已经占住视口底部，备案号再加进来只会多出一截文档高度，
 * 移动端往下拖（overscroll）时就会把备案号从固定栏下面拽出来，看起来像 UI 漏了一块。
 * 所以这几页不渲染备案号。
 */
const OWN_BOTTOM_BAR_PATHS = ['/chat', '/preferences']
const hasOwnBottomBar = computed(
  () => OWN_BOTTOM_BAR_PATHS.includes(route.path) || /^\/dishes\/[^/]+$/.test(route.path),
)

// 备案号只在「没有 tabbar 也没有自己的底部固定栏」的二级页展示
const showFooter = computed(() => !hideTabbar.value && !hasOwnBottomBar.value)
</script>

<template>
  <div class="app-shell">
    <main class="app-main" :class="{ 'app-main--full': hideTabbar }">
      <slot />
    </main>

    <!-- 导航色与全局设计令牌保持一致的手工值：Vant 的 active-color 只接受颜色字符串，读不到 CSS 变量 -->
    <van-tabbar v-if="!hideTabbar" route active-color="#e4681f" inactive-color="#8b6a47">
      <van-tabbar-item to="/" icon="smile-o">吃啥饭</van-tabbar-item>
      <van-tabbar-item to="/dishes" icon="orders-o">菜品库</van-tabbar-item>
      <van-tabbar-item to="/favorites" icon="star-o">收藏</van-tabbar-item>
      <van-tabbar-item to="/me" icon="user-o">我的</van-tabbar-item>
    </van-tabbar>

    <!-- ICP 备案号：只在没有 tabbar、也没有自带底部固定栏的二级页展示。
         用 margin-top: auto 让它成为 sticky footer：内容不满一页时被推到视口底部，
         内容超出时跟随内容结束。主 tab 页底部已有 tabbar，备案号多余且占空间。 -->
    <footer v-if="showFooter" class="app-footer">
      <a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">
        粤ICP备2026194507号-1
      </a>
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

  // 给底部 tabbar 留出空间，否则最后一行内容会被盖住；备案号在 tab 页不显示，
  // 所以 tab 页（非 full）只算 tabbar 高度 + safe-area。
  padding-bottom: calc(50px + env(safe-area-inset-bottom));

  // 非 tab 页（full）：没有 tabbar，备案号会被 flex 推到底部，不需要额外 padding。
  &--full {
    padding-bottom: 0;
  }
}

.app-footer {
  flex-shrink: 0;
  // margin-top:auto 实现 sticky footer 的关键：flex 容器里 auto margin
  // 会吃掉所有可用剩余空间，把自身推到最末端。
  margin-top: auto;
  padding: 6px 16px 10px;
  text-align: center;
  font-size: 11px;
  color: var(--app-color-text-muted);
  line-height: 1.4;

  a {
    color: inherit;
    text-decoration: none;
    &:hover {
      color: var(--app-color-primary);
    }
  }
}
</style>
