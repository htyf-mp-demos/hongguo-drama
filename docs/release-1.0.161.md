# HTYF 1.0.161 红果目录优先级调整

最新上游 `2c47deac08c1684607749c08f316bd63d235e7d2` 相对 1.0.160 的对照版本仅有 README 变化，未新增红果协议源码。本轮按上游可用于移动端的目录顺序，优先签名 App 详情，失败再使用完整官网目录和旧 App 接口，让备用片源有机会获得分集时长。完整对照见 [数据审计](hongguo-data-update-2026-12-07.md)。

- iOS 小程序资源已推送 [demo 提交 b157644](https://github.com/htyf-mp-community/demo/commit/b157644117ce5e6ad55e69224203f2f7f5f241e3)。固定提交和刷新后的 main 的 README、应用列表、配置、资源包、清单及二维码与本地逐字节一致。iOS 包 SHA-256：`fbc924a5fb4225e2d812b1e4403f9a3861c9f67ed0689e67e79f40d9c9eab2a9`。
- Android 仅本地构建，未发布到现有单一 iOS 托管地址；SHA-256：`23b30f9683077d299fa0ae68dc97b994e0317d56749a0f53fb51d2fde89cc214`。产物位于 `dist/release-1.0.161/{ios,android}/`。
- 媒体测试 264 项、Jest 85 项、TypeScript、两端 ZIP、UI 导出、配置与二维码重建检查通过；构建有共享依赖和可选 FlashList 警告。扫码、手机宿主及手机播放未验。
- 一部随机红果短剧未取到目录；另一部取得 80 集 App 目录及第 2 集 1080p HEVC 片源模型，但两次下载均在 CDN TLS 连接阶段中断。没有播放或发声，不将片源解析当作完整下载或播放通过。
- openhongguo / 桌面 SDK 与动态签名来源包仍未移植；其他分集可能受上游限制，RN 网络逐跳安全等价尚未验证。
