# @hongguo/mobile-media

从原播放器抽出的取源与 MP4 处理包。协议层包含匿名设备注册、搜索和目录签名、严格匹配的单集播放模型、Spade URL/密钥解码；媒体层包含 CENC AES-CTR 样本解密与 `moov` 重写。源码遵循 GPL-3.0-only。

## React Native / HTYF

将本目录复制到目标工程并作为本地依赖安装，例如在目标工程运行 `yarn add file:./packages/hongguo-media`。宿主需提供 `react-native-quick-crypto@1.1.7`、`@dr.pogodin/react-native-fs@2.40.3` 和 `react-native-nitro-http-server@1.10.0`。通过包的 `./react-native` 入口加载运行时，不需要后端：

```js
import media from '@hongguo/mobile-media/react-native';

const detail = await media.fetchEpisodeList(seriesId);
const options = {
  signal: abortController.signal,
  label: '剧名 · 第 1 集', // 可选，用于缓存管理列表
  onProgress: ({ stage, done, total }) => console.log(stage, done, total),
};
const vid = detail.episodes[0].vid;
const playable = await media.prepareStreamingEpisode(vid, options)
  .catch(() => media.prepareEpisode(vid, options));
// 将 playable.uri 传入 react-native-video 的 source.uri。
await playable.dispose();
```

`prepareStreamingEpisode` 在小程序内启动独立的 `127.0.0.1` HTTP 服务，以随机令牌保护单集 URL。它读取 MP4 索引，按播放器请求的 Range 从 CDN 获取密文、解密并返回二进制。iOS AVPlayer 首次请求的是整集 Range，必须完整应答才能播放；因此单集限定 32 MiB，开始播放前通常仍需等整集数据在内存中读取和解密。超过上限或服务失败时应回退到 `prepareEpisode`。这不是无等待的边下边播，也不使用宿主的 HTTP 处理器。

`prepareEpisode` 会先查本地视频缓存；未命中时依次试用返回的 CDN 变体，下载完整一集并分块解密为 MP4。未加密的源直接移动到本地 MP4。成功文件会保存在小程序私有缓存，默认上限 512 MB，可选 256/512/1024 MB，按最近使用时间淘汰；放不进缓存时仅保留到本次播放结束。独立 HTTP 服务收到整集明文响应时也会异步保存。退出播放器仍须调用 `dispose()` 释放会话或缓存文件租约。缓存接口包括 `getVideoCacheInfo()`、`setVideoCacheLimit(bytes)`、`removeCachedVideo(vid)`、`clearVideoCache()`；播放器遇到损坏缓存时可调用 `invalidateCachedVideo(vid)` 后重新取源。取消时传入 `AbortSignal`。`fetchAppPlayUrl(vid)` 也可单独使用，但它返回的 `contentKey` 只应在应用内部传递，不应记录日志或上传。

## Node.js 验证

`require('@hongguo/mobile-media/node')` 使用 Node crypto/zlib，并暴露相同协议和纯媒体函数。`npm test` 运行 MP4 容器、分块解密及错误路径测试。包不依赖 Electron 或 Express。

支持常规非分片 MP4、完整样本 CENC 与 8 字节 IV。上游若改为分片 MP4、子样本加密或新签名协议，接口会明确报错，需要更新算法并重新验证。

## English

This package extracts the source player's anonymous device registration, signed discovery requests, exact episode matching, Spade URL/key decoding, CENC AES-CTR decryption, and MP4 metadata rewrite. It is GPL-3.0-only. The React Native entry can run its own loopback HTTP server and answer player byte ranges without using the host's HTTP handler. On iOS, AVPlayer requests the complete episode range at startup, so the in-memory path is capped at 32 MiB and usually waits for all bytes before playback. Callers should fall back to `prepareEpisode`, which downloads and decrypts a whole episode. Completed episodes are retained in a private, capacity-limited LRU cache; the default limit is 512 MB, configurable to 256 or 1024 MB. The React Native entry exports cache info, limit, removal, clear, and invalidation methods. Always call `dispose()` when leaving playback to release the media session or cache lease. The Node entry supports algorithm verification without Electron or Express. Fragmented MP4, subsample encryption, and 16-byte sample IVs are explicitly unsupported.
