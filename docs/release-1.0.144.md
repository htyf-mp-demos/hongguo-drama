# 红果视频 HTYF 1.0.144 发布记录

2026-11-05，按本地 `HTYF/app.json` 的 `1.0.144` 构建并发布小程序资源至 `htyf-mp-community/demo`，提交 [`af506f1`](https://github.com/htyf-mp-community/demo/commit/af506f11c9f81818ff8e10b57215bc02b25b8b9b)。仓库中只更新红果视频的分享入口和 `v2/plugin_honggou/latest/` 下的配置、资源包、清单与分享二维码。原 Demo 工作区未修改。

本轮包含此前本地红果数据接口更新：官网目录和搜索分页、上新补搜、官方弹幕、明确未加密标记、ByteVC2 元数据和取源拒绝保护；代码范围与限制见 [数据接口核对](hongguo-data-update-2026-11-05.md) 和 [此前接口核对](hongguo-data-audit-2026-11-04.md)。

## 构建与验证

- 媒体测试 155 项、Jest 77 项、TypeScript 检查通过。
- iOS、Android 分别在独立临时目录构建成功，UI 导出检查、ZIP 校验及包内/包外配置清单核对通过。两端各有 16 条依赖及共享模块警告，主要涉及 Reanimated、可选 FlashList、VLC 与 React/RN 共享版本。
- 沿用现有单一 `zipUrl` 的发布方式，**线上发布的是 iOS 资源包**；Android 资源仅完成独立构建和文件检查，没有发布或完成宿主运行验证。
- iOS 包 SHA-256：`bde45aced1e9723f004ae6acbb4def199ed7710ce5bbd81312d98b1f18ea4e67`。固定提交与 `main` 的五个线上文件均 HTTP 200，下载内容与本地逐字节一致。
- 分享链接从最终 `app.json` 生成，二维码与按同一配置独立重建的 PNG 逐字节一致；尚未通过独立解码器或实际扫码验证。

## 使用边界

这次只更新小程序资源，没有构建或发布红糖云服原生宿主，也没有安装测试或播放视频。ByteVC2 依赖定制 VLC 原生宿主；当前公开宿主是否包含该能力、完整小程序出帧、真机、Android 和二维码扫码均未验收。iOS 与 Android 不能因为两个资源构建成功就视为同一线上包均已验证。
