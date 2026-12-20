# HTYF 1.0.163 数据获取优化

按上游 9.0 复核，红果协议无新增变更；本版修复 App 分类、上新、演员作品长编号精度及上新并发预算／缓存问题。真实目录服务不稳定，详情见 [数据复核](hongguo-data-update-2026-12-09.md)。

iOS 和 Android 小程序资源构建、ZIP 检查通过；iOS 包 SHA-256 `f1ca6e2260cab152472dff3ab53b899e0fb117e322ee20995883959ab00c7ce0`，Android 包 SHA-256 `ba6c3251445e4dbc55ba5af3ed6ccc633ecd4aa3723845fa920af0c6081613b6`。两端产物保存在 `dist/release-1.0.163/`；既有 demo 单一托管入口使用 iOS 包，Android 仅本地构建。

媒体测试 279 项、Jest 85 项、TypeScript 及二维码重建检查通过。未验证兼容手机宿主、扫码、播放或逐跳网络安全；SDK、自定义来源和部分备用码流仍未完成。

iOS 资源已推送 [demo 提交 772f469](https://github.com/htyf-mp-community/demo/commit/772f4692eb39856a98f4a8cc19016fccbc2ca068)；固定提交与 main 的 README、应用列表和四份资源逐字节回读一致。
