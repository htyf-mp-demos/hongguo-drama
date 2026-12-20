# HTYF 1.0.164 上游 9.1 部分同步

上游 9.1 的匿名播放协议没有变化；本版片源选择层识别 540p、360p 最低尺寸，手机播放 UI 与缓存隔离尚未实现；账号云收藏、SDK、自定义来源等仍未迁移。详情见 [数据复核](hongguo-data-update-2026-12-13.md)。

iOS 和 Android 小程序资源构建、ZIP 检查通过；iOS 包 SHA-256 `43292cde164bd0ae29b94fe809ce71bcffe45eea20f02683b6cefd2d09d8af59`，Android 包 SHA-256 `079f2403f01430ea5fd50b7de16b2bc57d1c43f464b8185813628f0517e41c74`。两端产物保存在 `dist/release-1.0.164/`；既有 demo 单一托管入口使用 iOS 包，Android 仅本地构建。

媒体测试 280 项、Jest 85 项、TypeScript、iOS 二维码重建通过。一部随机红果短剧取得 79 集目录，随机第 3 集下载解密后，1080p 视频前 5 秒以 `-an -f null` 无声解码通过；540p 与 360p 最低尺寸请求均返回同一 1080p 模型。未验证兼容手机宿主、扫码、实播、账号收藏与逐跳网络安全。

iOS 资源已推送 [demo 提交 63aa828](https://github.com/htyf-mp-community/demo/commit/63aa828870b2fe8150452733d2958325f75e79bd)；固定提交与 main 的 README、应用列表和四份资源逐字节回读一致。
