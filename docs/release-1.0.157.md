# HTYF 1.0.157 协议复核与资源更新

最新上游 `9177ed785b1a258d178b0a3113d3d80700229d96` 仅新增 8.5 暂停维护公告，红果协议源码相对 1.0.156 的对照版本没有变化。本轮补齐此前遗留的官网搜索并发合并与响应限制；完整审计及仍未迁移的 SDK 和签名来源策略见 [协议复核](hongguo-data-update-2026-11-28.md)。

- iOS 资源已推送 [demo 提交 9286826](https://github.com/htyf-mp-community/demo/commit/92868260617868edf9a6ef8b89a5d6c9eb0f8ee0)，同时把应用列表里的红果版本从 1.0.151 更新到 1.0.157。固定提交与刷新后的 main 的 README、应用列表、配置、资源包、清单及二维码均与本地逐字节一致。iOS 包 SHA-256：`d3ac34888bc2e707e2b3d9e7bcc1305dd39b26d91259a8afa217f67e52e2d2d8`。
- Android 资源仅本地构建，未发布到单一 iOS 托管地址；SHA-256：`bfbeb9b4ddbecc310aef8afdf476bccfcc019efb4adf738a30e8df094abdb3b3`。产物位于 `dist/release-1.0.157/{ios,android}/`。
- 媒体测试 244 项、Jest 84 项、TypeScript、两端 ZIP、UI 导出、配置和二维码重建检查通过；实际扫码及手机宿主播放未验。构建保留共享依赖与可选 FlashList 警告。
- 红果随机剧集《暗光》第 3 集真实下载并以 `ffprobe` 核对官方 96 秒时长，结果约 96.28 秒、360p H.264；没有播放或发声。其他分集仍可能受上游限制。
