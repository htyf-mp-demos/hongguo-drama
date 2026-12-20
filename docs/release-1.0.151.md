# HTYF 1.0.151 V5 协议更新

依据上游 `8f5db7f00e710e2db2642aeddd8afd8452735283`，移植红果 V5 播放模型签名、POST 请求、分集响应以及空响应的双主机与旧接口有界恢复。完整映射、来源和平台限制见 [协议复核](hongguo-data-update-2026-11-17.md)。

- 媒体自动化 222 项、Jest 84 项与 TypeScript 通过；包含 32 组 F13、4 组载体合成向量、最终 gzip/query 绑定、`Uint8Array` 随机数、流式 gzip 限额、双主机恢复、取消、拒绝及移动片源校验。iOS 和 Android 小程序资源均构建成功，15 项 UI 导出、ZIP 与包内配置核对通过。构建保留共享模块版本及可选 `@shopify/flash-list` 未解析等警告。
- Node 只读随机抽取红果榜单《凡人百世书第九季》第 41 集，成功获得 HEVC 播放模型；没有下载或播放媒体。该检查不能证明手机宿主出帧或真机兼容。
- iOS 资源已发布至 [demo 提交 6f520ee](https://github.com/htyf-mp-community/demo/commit/6f520ee64dbf9ccf6437eff44f11c30be2709457)。固定提交与缓存刷新的 main 配置、包、清单、分享二维码均与本地逐字节一致。iOS 包 SHA-256：`6b00ca561abc47a1209513654a1f4c9c9c2381cbdaac1ac64b783b2a6896ea22`。
- Android 仅构建，未发布到单一 iOS 资源地址；包 SHA-256：`bf7bad776cac2d85826401fae56a084a352ee7495bac915cf24bdb0151e701c4`。资源分别位于 `dist/release-1.0.151/ios/` 与 `dist/release-1.0.151/android/`。本轮未构建原生宿主。
- 分享二维码与相同配置独立重建的图片逐字节一致，未独立扫码；兼容宿主、真机播放及原生网络逐跳重定向/DNS 防护仍待验证。
