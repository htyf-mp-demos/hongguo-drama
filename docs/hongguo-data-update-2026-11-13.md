# HTYF 红果数据接口：7.1 源码增量核对

以 `~/code/github/hongguo-drama` 的 `da8e3d9a647ec5a1225d3d82f8f3a3a1039b81e4` 为只读源码，对照上次红果数据接口基线 `3909f30be026a98af353d7f01417d10dab2a43f5`，目标为既有的 `HTYF/` 直接 React Native 应用。此基线仅限红果数据接口，不替换 `.htyf-migration/source-state.json` 中其他源项目的完整迁移基线。

| 7.1 源码变化 | HTYF 核对结果 |
| --- | --- |
| 播放签名、匿名设备、红果搜索、发现、剧目和分集数据接口 | 相关源码自上次数据基线无改动，沿用 1.0.147 现有实现；没有凭空增加新协议。 |
| `follow-redirects` 1.16.1 → 1.16.3 | HTYF 的 `yarn.lock` 从 1.16.2 对齐至 1.16.3，使用官方包的 SHA-512 和 SHA-1。该包用于 Axios 的 Node 适配器，不在先前 iOS 小程序资源清单内，不等于修复手机 XHR 的跳转/DNS 限制。项目现有 `node_modules` 保持原样，重新执行 `yarn install --frozen-lockfile` 才会安装新锁定版本。 |
| 恢复下载的分集排序、临时文件 64 位身份 | 桌面下载任务队列及 Node 文件所有权管理；本轮数据接口范围不移植，不能视作手机端已覆盖。 |
| ByteVC2 高性能转换与桌面显卡编码 | 依赖桌面 FFmpeg、VideoToolbox/NVENC 及桌面设置；不适用于当前 HTYF 宿主，未移植或宣称手机硬解加速。 |
| 来源范围 | 沿用红果来源；未增加其他内容来源。 |

## 本轮验证

- 通过源码的 `scripts/check-redirect-security.cjs`，在隔离目录基于本次 `yarn.lock` 的 `--frozen-lockfile` 安装验证了 Axios 1.20.0 / follow-redirects 1.16.3：跨域跳转移除敏感头，同源跳转保留头。该测试使用本机模拟服务，仅验证 Node 适配器。
- 在上述隔离依赖下运行 HTYF 媒体测试：208 项通过；现有项目 Jest 84 项通过。未改写既有 `node_modules`。
- 2026-11-13 在 Node 运行时只读调用红果官网热榜，随机选择《末世重生七零，空间异能加持搬空搬空》，读取 596 集目录并随机请求第 274 集，获得 HEVC 播放模型。未下载或播放视频；未记录签名地址、密钥或登录凭据。这不代表手机宿主取源和出帧已验证。
- 本次没有适用于手机资源包的接口代码变化，因此未增加资源版本或重新发布；Demo 自动更新配置回读仍为 1.0.147，沿用 [上次发布记录](hongguo-data-update-2026-11-12.md)。手机宿主逐跳重定向和 DNS 校验、兼容宿主与真机播放仍未验证，见 `htyf-migration-gaps.md`。
