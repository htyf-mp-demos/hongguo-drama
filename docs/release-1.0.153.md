# HTYF 1.0.153 协议复核与资源发布

本轮拉取上游 `c33ab40743583222c9ff6bc3fa6a50f1da5b2b06`，与 1.0.152 数据基线相同；红果协议无新代码变化，保留现有 V5 实现。详见 [协议复核](hongguo-data-update-2026-11-19-recheck.md)。

- 本轮媒体测试 222 项、Jest 84 项及 TypeScript 通过；iOS、Android 小程序资源构建成功，ZIP、包内配置及 15 项 UI 引用导出通过检查。构建仍有共享模块版本及可选 `@shopify/flash-list` 未解析等警告。
- Node 只读检查从 App 真人目录随机选中《高调离婚，叶太太她又狠又硬》，取得 74 集目录和第 19 集 HEVC 播放模型；未下载或播放视频，不等同手机宿主验收。
- iOS 资源已发布至 [demo 提交 beefa7e](https://github.com/htyf-mp-community/demo/commit/beefa7e1b82f7772166f31a0350b11a018578d90)。固定提交和缓存刷新的 main 地址中配置、包、清单、二维码均与本地逐字节一致。iOS 包 SHA-256：`d2c912241cd8af3fb590672bb64a6399c7961ed6c2ddde7bd91dd443b3c6f95d`。
- Android 仅构建，未发布到单一 iOS 资源地址；包 SHA-256：`ce0533a0b842535d666f7147bbb2820f89c8735470f1eaa8cf7150f28305a6af`。产物分别位于 `dist/release-1.0.153/ios/` 与 `dist/release-1.0.153/android/`。本轮未构建原生宿主。
- 分享二维码按构建配置独立重建逐字节一致，未独立扫码。兼容宿主、真机播放及移动网络逐跳重定向/DNS 等价检查未在本轮验证。
