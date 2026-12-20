# HTYF 1.0.150 数据方案复核与资源交付

本次以本地源码 `da8e3d9a647ec5a1225d3d82f8f3a3a1039b81e4` 为基线复核红果数据获取；与上次 7.0 数据接口基线相比，7.1 没有适用于手机端的新接口变化，保留 1.0.149 现有业务实现，使用递增版本重新打包。映射、既有差异和上游 7.4 待同步项见 [数据方案复核](hongguo-data-update-2026-11-16.md)。本次不是 7.4 移植。

- 媒体测试 208 项、Jest 84 项及 TypeScript 通过。隔离 iOS、Android 构建均通过，UI 的 15 项引用导出与 ZIP 内配置通过检查。构建有共享模块版本提示及可选 `@shopify/flash-list` 未解析等警告，未声称警告全部消除。
- iOS 资源发布于 [Demo 提交 b4ff21c](https://github.com/htyf-mp-community/demo/commit/b4ff21cb7fc906cfcf033c20a6b76c176c239e26)。固定提交及缓存刷新后的 main 地址的配置、包、清单和分享二维码四项均与本地逐字节一致。iOS 包 SHA-256：`4ffbcbfddba7fe4a86bb56f65fcf17cc1a69686d47853a173a6b907d79b04721`。
- Android 仅构建，未发布到此单一资源地址；Android 包 SHA-256：`de3db06b3420f9a72ce90ce86b3a5fb166c268f8901db255c5fb534f4609a6c3`。资源位于 `dist/release-1.0.150/{ios,android}/`，没有构建原生宿主。
- 分享二维码按构建配置和 CLI 相同选项独立重建后逐字节一致；未独立扫码识别。未对本轮包进行真实接口、兼容宿主、设备播放或扫码验收；原生网络逐跳跳转及 DNS 安全限制仍未解决。
