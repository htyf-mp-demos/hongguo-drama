# 红果协议增量同步（2026-11-17）

上游 `jackotom/hongguo-drama` 的 `main` 已拉取至独立审计副本，核对版本 `8f5db7f00e710e2db2642aeddd8afd8452735283`。相对本地源码及 1.0.150 接口基线 `da8e3d9a647ec5a1225d3d82f8f3a3a1039b81e4` 比较，当前工作区保留本地 5 个提交，未合并、覆盖或重置。此记录仅涵盖红果数据获取，不等于桌面其他功能全部移植。

| 项目 | HTYF 处理与边界 |
| --- | --- |
| 播放协议 V5 | 移植 `playback-v5.js` 的 V5 签名和 `player/v1` POST，按实际 gzip 字节及最终 query 计算 Medusa、Helios 和摘要；使用上游版本、设备字段与 `dr_scene`、`disable_video_relate_book`。支持 `data[1004][vid]`、旧嵌套与平铺响应，但只读取所请求分集。 |
| 空响应与拒绝 | 首选主机 HTTP 200 空响应时，使用同一匿名身份对备用官方主机重新签名；再次空响应时才遵守原有间隔和身份注册规则，最多一次签名旧接口。取消、业务拒绝、HTTP 403/429 不触发此类回退；现有串行队列与失败冷却保留。 |
| 设备身份 | 移除元数据共用身份中已废弃的“拒绝后主动换身份”分支；每次播放仍独立注册匿名身份，注册失败冷却和取消保留。 |
| 安全 | 片源初始 URL 已要求 HTTPS、白名单域名、无凭据及标准端口，比桌面公网 URL 检查更严格。桌面 DNS Fake-IP 与逐跳防护依赖 Node 网络栈，不能照搬到 RN XHR/RNFS；原有移动限制继续有效。 |
| 其他 | 未发现目录、搜索、分集或弹幕协议的相关源码差异；桌面下载重试、队列及显卡转换不当作手机协议移植，也未新增内容来源。 |

V5 移植沿用上游 GPL-3.0 实现及其标注的 N3urda/hongguoTV 公开合成测试向量；RN 使用既有 `react-native-quick-crypto`、`pako` 和 Buffer，不增加原生模块。gzip 验证使用限量流式解压，随机字节转为 Buffer，避免 RN `Uint8Array` 与 base64url 差异；继续不发送 RN 不支持的 `Connection` 头。向量来源和哈希见 `packages/hongguo-media/test/fixtures/playback-v5-vectors/v5-vector-readme.md`。

2026-11-17 Node 只读真实检查：红果热榜随机选择《凡人百世书第九季》，取回 117 集目录并随机请求第 41 集，得到 HEVC 播放模型。没有下载、播放视频或记录签名地址；此结果不代表 RN 宿主出帧或真机验证。
