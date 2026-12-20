# HTYF 1.0.162 签名播放策略与上下季查找

本轮针对上游 `77abfb49bd0e9919bfe4fa2b95dc49748f009ca3`（8.9）新增上下季查找，并将上游签名播放策略按移动能力适配，细节及安全收紧见 [数据审计](hongguo-data-update-2026-12-08.md)。尚未完成 SDK、自定义来源、部分备用码流和手机宿主验收，不代表完整等价。

iOS 与 Android 小程序资源构建及 ZIP 检查通过；iOS 包 SHA-256 `74fe96e9d45370bc77eafc5e1f46a48e143ef7a0a675e680c4b567f8295fca03`，Android 包 SHA-256 `4cf3a01ea2fd5c9aae4c8206419b3da2fc73fb6b90ded93b3b0cd051c10c6649`。两端产物保存在 `dist/release-1.0.162/`；既有 demo 单一托管入口使用 iOS 包，Android 仅本地构建。

媒体测试 273 项、Jest 85 项、TypeScript、iOS/Android 构建与 UI 导出、ZIP、iOS 分享二维码重建检查通过。随机红果短剧取得 73 集目录及一集 1080p 片源模型；CDN TLS 建连中断，未下载或播放。未进行手机宿主、扫码、签名校验在宿主的运行、播放和逐跳网络安全验收。

iOS 资源已推送 [demo 提交 49d0a77](https://github.com/htyf-mp-community/demo/commit/49d0a77e46474f74fcb437d80292b461f471d1ef)；固定提交的六项文件均逐字节回读一致。main 的 README 与四份资源已逐字节一致，应用列表 main 缓存初次回读仍为旧版本 1.0.161，待 CDN 刷新。
