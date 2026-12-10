<script setup lang="ts">
// ICP 备案号必须全站可核验：文字要与工信部备案信息完全一致，链接指向备案管理系统。
// 抽成组件而不是在各页面复制一份字符串，是因为备案号一旦改动（换号 / 加 -2 站点），
// 靠人肉同步多个文件很容易改漏，而「展示的编号与备案不一致」会被备案审核直接打回。
</script>

<template>
  <a class="icp-record" href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">
    粤ICP备2026194507号-1
  </a>
</template>

<style lang="scss" scoped>
.icp-record {
  // 颜色/字号交给外层容器决定（布局底部是 12px 灰、聊天页是 11px 灰），这里只保证可点击且不抢视觉
  color: inherit;
  text-decoration: none;

  &:hover {
    color: var(--app-color-primary);
  }
}
</style>
