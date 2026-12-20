# HTYF 1.0.155 协议复核与资源发布

本轮拉取上游 `fda2ccf4f5c51839cbe457d92fd11705904a953d`，对照 1.0.154 数据基线无红果协议源码变化，保留现有 V5 实现。详见 [协议复核](hongguo-data-update-2026-11-21.md)。

- 本轮媒体测试 228 项、Jest 84 项及 TypeScript 通过；iOS、Android 小程序资源构建成功，ZIP、包内配置及 15 项 UI 引用导出通过检查。构建仍有共享模块版本及可选 `@shopify/flash-list` 未解析等警告。
- Node 只读检查从 App 真人目录随机选中《做兄弟，在心中》，取得 62 集目录和第 26 集 HEVC 播放模型；未下载或播放视频，不等同手机宿主验收。
- iOS 资源已发布至 [demo 提交 3d519e2](https://github.com/htyf-mp-community/demo/commit/3d519e2e12bdbe072f908ee55b0dafd2a6a1ea2c)。固定提交和缓存刷新的 main 地址中配置、包、清单、二维码均与本地逐字节一致。iOS 包 SHA-256：`879baec2bb42779d7483924bcbfcaef0d81aa4b3830ca80679fd63a2a3b0106a`。
- Android 仅构建，未发布到单一 iOS 资源地址；包 SHA-256：`b1627d6b87ef64c9b710169e672c7471d7f24b88628219774c0d0bca83c49866`。产物分别位于 `dist/release-1.0.155/ios/` 与 `dist/release-1.0.155/android/`。本轮未构建原生宿主。
- 分享二维码按构建配置独立重建逐字节一致，未独立扫码。兼容宿主、真机播放及移动网络逐跳重定向/DNS 等价检查未在本轮验证。
