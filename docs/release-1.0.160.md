# HTYF 1.0.160 红果目录方案优化

最新上游仍为 `fd8785844b39bd1553c77d7145279b7cde9d9169`，没有新增协议源码。本轮按上游的完整目录原则优化移动方案：官网目录声明的集数未齐时继续尝试 App 详情，并保护官网和旧 App 接口的长编号精度。完整对照见 [数据审计](hongguo-data-update-2026-12-06b.md)。

- iOS 小程序资源已推送 [demo 提交 a791bee](https://github.com/htyf-mp-community/demo/commit/a791beea046934c24168c1149878866c9d10aff5)。固定提交和刷新后的 main 的 README、应用列表、配置、资源包、清单及二维码与本地逐字节一致。iOS 包 SHA-256：`79741193d63ada1dbda32a811703673adf93d2e48e12b101f9d541ea24de099a`。
- Android 仅本地构建，未发布到现有单一 iOS 托管地址；SHA-256：`92a3971e3f6bf2fdd5246e97ea7bff65b8be08fb3f5d7f03d8ffcb57bada3be7`。产物位于 `dist/release-1.0.160/{ios,android}/`。
- 媒体测试 263 项、Jest 85 项、TypeScript、两端 ZIP、UI 导出、配置与二维码重建检查通过；构建有共享依赖和可选 FlashList 警告。扫码、手机宿主及手机播放未验。
- 随机红果短剧取得 97 集 App 目录，第 1 集真实下载并解密；文件约 156.5 秒、1080p HEVC，前三秒 `ffmpeg -an` 无声解码通过。未实际播放或发声；单个样本不代表全部剧集可用。
- openhongguo / 桌面 SDK 与动态签名来源包仍未移植；其他分集可能受上游限制，RN 网络逐跳安全等价尚未验证。
