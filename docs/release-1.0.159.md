# HTYF 1.0.159 红果 8.6 数据同步

对照最新上游 `fd8785844b39bd1553c77d7145279b7cde9d9169`，本轮移植 8.6 的封面 URL 规则：可信来源的 HEIC 或过期签名封面使用公开图片变体，覆盖搜索、目录、详情、合集及本机历史与收藏。播放签名与取源接口没有新增差异。完整审计见 [协议复核](hongguo-data-update-2026-12-06.md)。

- iOS 小程序资源已推送 [demo 提交 b27e6c5](https://github.com/htyf-mp-community/demo/commit/b27e6c5a7078f115e2a93a344abb9f16dedffd7d)。固定提交和刷新后的 main 的 README、应用列表、配置、资源包、清单及二维码与本地逐字节一致。iOS 包 SHA-256：`158b8002591707f1800ba94ab5e8f8c148dbbbeb7838a4c1303d60b25042daf9`。
- Android 仅本地构建，未发布到现有单一 iOS 托管地址；SHA-256：`0e0b87950457215b80a9311b7b242b9ad1db308877cd01ffd9dbbcff79ef8636`。产物位于 `dist/release-1.0.159/{ios,android}/`。
- 媒体测试 260 项、Jest 85 项、TypeScript、两端 ZIP、UI 导出、配置与二维码重建检查通过；构建有共享依赖和可选 FlashList 警告。扫码、手机宿主及播放未验。
- 随机红果短剧的封面实际返回 HTTP 200、JPEG；两部随机短剧的目录未获取成功。本轮未下载或播放视频，不能将图片成功视为播放通过。
- openhongguo / 桌面 SDK 与动态签名来源包仍未移植；其他分集可能受上游限制，RN 网络逐跳安全等价尚未验证。
