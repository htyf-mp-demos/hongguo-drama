# HTYF 1.0.154 播放协议更新

依据上游 `6449bb1e0329dbe567ffa2db93e73d654bf36aba`，移植 V5 无正文签名、当前分集 `video_tab` 备用请求和有界匿名身份恢复；保留移动端取消、明确拒绝和片源校验。映射、来源与平台限制见 [协议复核](hongguo-data-update-2026-11-20.md)。

- 本轮媒体测试 228 项、Jest 84 项及 TypeScript 通过；iOS、Android 小程序资源构建成功，ZIP、包内配置及 15 项 UI 引用导出通过检查。构建仍有共享模块版本及可选 `@shopify/flash-list` 未解析等警告。
- Node 只读检查从 App 真人目录随机取得《侯爷临终扶庶子上位，圣旨赐下后他慌了》80 集目录及第 25 集 HEVC 播放模型；未下载或播放视频，不等同手机宿主验收。
- iOS 资源已发布至 [demo 提交 18df293](https://github.com/htyf-mp-community/demo/commit/18df2933ac71523d1f11f4ac6a83036371e8bdc5)。固定提交和缓存刷新的 main 地址中配置、包、清单、二维码均与本地逐字节一致。iOS 包 SHA-256：`b113b45dc5d445ab1c426f8a2101c5ef818cd6b80a7379474d211c4ec2e95d0a`。
- Android 仅构建，未发布到单一 iOS 资源地址；包 SHA-256：`e644e0aae7bb5f967787343b366e8c0db54033c8840ef4823b60301af3b3d851`。产物分别位于 `dist/release-1.0.154/ios/` 与 `dist/release-1.0.154/android/`。本轮未构建原生宿主。
- 分享二维码按构建配置独立重建逐字节一致，未独立扫码。兼容宿主、真机播放及移动网络逐跳重定向/DNS 等价检查未在本轮验证。
