# HTYF 红果视频 1.0.165

[demo 提交 dc0c4a5](https://github.com/htyf-mp-community/demo/commit/dc0c4a5c94c6b1d632b1ed570c7d4ee4ed2873b8) · [分享二维码](assets/htyf-share-qr.png) · [配置文件](https://raw.githubusercontent.com/htyf-mp-community/demo/main/v2/plugin_honggou/latest/app.json)

## 上游与本地取舍

对照 [9.1 至 9.5 源码差异](https://github.com/jackotom/hongguo-drama/compare/b85fb6eccc892cdaed1473df350f638dab3edae7...7db9e81d382ba5ed01fe13559fb1c29c45694b34)。本轮独立拉取 main 至 `7db9e81d382ba5ed01fe13559fb1c29c45694b34`，9.5 发行冻结点为 `46e0cd766ed25cfb96c34b11905394cf311c6111`。保留原仓库已分叉的本地提交。HTYF 源码在本地忽略目录，demo 只托管小程序资源。

| 流程 | 问题与处理 |
| --- | --- |
| 搜索 | 官网直连出现 HTTP 444，App 首选节点出现连接重置。按上游 9.3 的官网同源搜索流程，在隔离的临时 WebView 里由官网页面请求，校验页面、请求编号、响应大小和大整数。移动端默认先查 App，可切换官网。只读搜索遇到暂时性网络错误或 502、503、504 才尝试一次备用节点，保留游标。该策略借鉴 9.5 只读接口恢复方式，未接入账号读写。 |
| 目录与补搜 | 首次结果决定分页通道。换词、切分类、离页时取消过时请求，重复点击复用在途任务。切换搜索通道失败保留原结果。上新补搜保留成功分类，最近两分钟最多 400 条目录记录只用于精确同名补充，接口失败不显示为零结果。榜单保留上游顺序。 |
| 分集 | App 详情、官网两个页面、旧版 App 目录依次回退。总预算 19 秒，官网只取先完成且完整的目录。详情上限 8 MiB。按上游保留长编号，校验剧集身份、数量和分集序号，拒绝重复和缺号。续播优先匹配已存视频编号。 |
| 播放 | 自动档保留同一分辨率的候选顺序，前台慢连接在 350 毫秒后可尝试同编码、同档的备用地址，先成功的一路继续，预加载不并发抢占。手选 1080p、720p、540p、360p 表示最低尺寸，本次播放生效。不同画质分开缓存和预加载，切换保留位置及暂停状态。 |
| 失败恢复 | 整集下载无首字节 5.5 秒或传输无进展 15 秒时停止该任务，各候选共享 24 秒的启动预算，健康传输可以继续。超时提供重试和手动尝试 360p 入口。明确拒绝不会触发相同片源的整集重试。公开评论缺页和暂时失败分开提示。 |
| 本机文件 | “我的”续播遇到目录失败时，按历史中的完整视频编号读取本机完成缓存。缓存页可点按播放、暂停、定位和从头播放。只接受本机缓存编号，播放器持有文件期间保留清理保护。本机播放默认静音，只播放所选这一集。 |

## 交互与实测

推荐流默认静音，点按可开声。剧场增加来源选择、榜单标记和换批反馈。搜索支持取消、历史记录与来源切换。剧星资料和作品分别加载。选集与设置使用原生弹层，避免宿主 Worklets 版本冲突。手柄下拉、点击遮罩或完成按钮可收起面板。

[剧场](assets/release-1.0.165/catalogFinal.png) · [App 结果](assets/release-1.0.165/app-results.png) · [官网结果](assets/release-1.0.165/site-results.png) · [演员作品](assets/release-1.0.165/actor-detail-2.png) · [详情](assets/release-1.0.165/detail.png) · [选集](assets/release-1.0.165/final-panel.png) · [播放设置](assets/release-1.0.165/switch.png) · [缓存列表](assets/release-1.0.165/local-cache.png)

- 隔离 iPhone 16、iOS 26.5 模拟器，使用既有调试宿主和临时 Metro 入口。测试副本的两种播放器在启动前都强制静音且音量为零。没有修改用户的正式应用、模拟器资料或系统音量。截图来自本轮调试阶段，无签名地址与登录资料。
- 目录抽查覆盖 App 和官网各四个分类、热榜第二页、演员榜单、演员详情与作品。模拟器检索“重生”，App 返回 3 条、官网 10 条，结果数量随来源变化。《南初向晴》和《公路求生榜一第四季》曾遇到目录拒绝，后续独立检查分别取回 64 和 191 集。公开评论实测遇到 404 和页面缺少目录数据。
- 从红果实际目录随机抽到《异域新序第二季》，106 集。随机第 67 集[播放 4 秒](assets/release-1.0.165/ep67.png)至[13 秒](assets/release-1.0.165/ep67b.png)。[暂停](assets/release-1.0.165/paused.png)并切到 540p，[仍停在 44 秒](assets/release-1.0.165/switched.png)。自动档与手动档完整缓存分别为 1280×720、960×540，均为 HEVC，时长 62.87 秒。ffprobe 核对并用 FFmpeg 禁用音轨完整解码到空输出。复测从第 67 集续播并自动进入[第 68 集](assets/release-1.0.165/after-auto.png)。
- 在 61 至 90 集中随机选第 81 集，自动档和 540p 均曾超时。[超时反馈](assets/release-1.0.165/ep81-end.png)出现后从设置手动选择 360p，实际下载 ByteVC2 视频 1,377,460 字节，时长 62.53 秒。截图记录[第 8 秒](assets/release-1.0.165/qa-360-81.png)和[第 14 秒](assets/release-1.0.165/qa-360-81b.png)。之后补充的超时页快捷按钮已检查双端打包内容，未单独点击该按钮复测。
- 最终代码复测“我的”续播。第 82 集历史位于[第 6 秒](assets/release-1.0.165/local-history.png)，在线目录失败后自动打开相同编号的本机缓存，进度[第 12 秒](assets/release-1.0.165/local-resume.png)至[第 16 秒](assets/release-1.0.165/local-later.png)。从缓存列表直接[打开第 81 集](assets/release-1.0.165/direct-cache.png)和[暂停](assets/release-1.0.165/direct-pause.png)也通过。

## 包与校验

媒体测试 298 项通过，Jest 14 组 102 项通过，TypeScript 无错误。iOS、Android 资源包均通过归档校验，15 个 UI 导出齐全。两端配置相同、依赖清单内容相同，分别校验了包内下载码和包外分享二维码。

| 平台 | 本地资源 | SHA-256 |
| --- | --- | --- |
| iOS | `dist/release-1.0.165/ios/dist.dgz` | `41294ebb3bbd0a9a9e07ca835a39ff5c953c9b76b69c2d6ad282602d5f81de50` |
| Android | `dist/release-1.0.165/android/dist.dgz` | `751a72caa629eae7f777992d535706310d5ecd2fc039332ca671f15c8f13a53e` |

demo 索引版本 2.0.19。保持原 appid 和配置入口，按现有宿主的 `resolvePlatformAssetUrl` 解析 `dist.[PLATFORM].dgz`，并保留直接下载的旧 `dist.dgz` 为 iOS 副本。远端 main 和固定提交各回读 8 个文件，README、apps.json、app.json、manifest.json、qrcode.png 及三个包逐字节一致。

## 验证范围

未用实体手机扫码安装，未在 Android 设备实播，旧宿主需要支持平台占位符。上游目录拒绝、媒体连接重置和评论缺失仍可能发生。登录、云收藏、云进度写入、openhongguo 桌面 SDK、自定义 CMS 和逐跳 DNS 验证没有移植。历史和收藏继续保存在本机。
