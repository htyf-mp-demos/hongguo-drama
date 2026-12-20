# HTYF 1.0.152 协议复核与资源发布

本轮核对上游 `c33ab40743583222c9ff6bc3fa6a50f1da5b2b06` 与 1.0.151 数据基线，红果协议源码无变化，保留现有 V5 实现。具体范围、桌面 DNS 差异和 Node 真实检查见 [协议复核](hongguo-data-update-2026-11-19.md)。

- 2026-11-19 媒体测试 222 项、Jest 84 项及 TypeScript 通过；iOS、Android 小程序资源重新构建，ZIP、包内配置和 15 项 UI 引用导出通过检查。构建仍有共享模块版本及可选 `@shopify/flash-list` 未解析等警告。
- iOS 资源已推送至 [demo 提交 3f23f44](https://github.com/htyf-mp-community/demo/commit/3f23f44a9388a47d7520fca99f669c5f9b23a009)，固定提交和缓存刷新的 main 地址的配置、包、清单、二维码均与本地逐字节一致。iOS 包 SHA-256：`52c515240e0c05df84b00e8328e843b8df3fa0bc79f281902d7157e5851b36c2`。
- Android 仅构建，未发布到单一 iOS 资源地址；包 SHA-256：`9b2840b731c185d368631bec1edfcb9410b828be7910cf2e3673624581a618fa`。产物分别位于 `dist/release-1.0.152-20261119/ios/` 与 `dist/release-1.0.152-20261119/android/`。本轮未构建原生宿主。
- 分享二维码与相同配置独立重建的图片逐字节一致，未独立扫码。兼容宿主、真机播放及移动网络逐跳重定向/DNS 等价检查未在本轮验证。上次因 TLS 失败未推送的候选提交 `f93964b` 及旧构建未发布，本次基于最新 demo 重新构建并发布。
