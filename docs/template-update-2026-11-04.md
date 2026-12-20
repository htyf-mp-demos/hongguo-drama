# HTYF 官方模板更新 / Official template update

本轮仅更新现有 direct React Native 目标的模板工具链，不重新初始化应用，也不发布资源。 / This update refreshes the existing direct React Native toolchain without reinitializing or publishing the application.

## 来源与检查表 / Source and checklist

- 官方仓库：<https://github.com/htyf-mp-community/htyf-cli>。
- 核对时间：2026-11-04（Asia/Shanghai）。
- 模板路径：`packages/cli/_apps_temp_`。
- `main` 提交：`8c6fc84077470bee05af97d6cf04682a0977c210`（2026-11-03 23:43:33 +08:00，`fix: align template React test renderer`）。
- [x] 比较模板所有文件，备份现有目标并记录更新前文件摘要。
- [x] 同步已有模板依赖与 Node 版本要求；保留应用专用依赖、脚本和稳定 App ID。
- [x] 更新 Yarn 锁文件并离线安装；`yarn check --integrity` 通过。
- [x] 类型检查、62 项 UI 测试、83 项媒体测试及 iOS/Android 小程序资源构建通过。
- [x] 两端构建包、15 项 UI 导出、二维码解码及源文件摘要检查通过。

## 合并范围 / Merge scope

React Native `0.86.3 → 0.88.1`，React `19.2.8 → 19.3.1`，CLI `0.7.9 → 0.7.14`，JS SDK `0.2.26 → 0.2.28`，RN SDK `0.0.1 → 0.0.3`。`react-test-renderer` 与 React 同为 `19.3.1`；TypeScript 按模板改为 `6.0.3`；Node 要求为 `>=22.13.0`。完整版本以 `package.json` 与 `yarn.lock` 为准。 / Versions follow the pinned official template, including matching React and test renderer versions and Node `>=22.13.0`.

现有业务代码、入口、App ID、版本、托管地址、独立 MMKV、Jest 的 Node 环境、TypeScript `allowJs`、Webpack 包解析补充和 UI 导出检查继续保留。官方模板的 AsyncStorage 与默认示例组件测试不引入本项目。 / Application code, identity, hosting, isolated MMKV storage and project-specific build/test settings are retained. The template's AsyncStorage dependency and demo component test are excluded.

实际构建验证发现上游模板需要以下最小适配，均在目标内完成： / Actual builds required these local toolchain adaptations:

1. 模板将 Re.Pack 主包固定为 `5.4.0`，两个插件却要求 `^5.4.2`；构建报 `babel-plugin-syntax-react-native` 未导出。主包改为 `5.4.2` 与插件配套，锁文件同步。 / Align Re.Pack with its `5.4.2` plugins to provide the required Babel plugin export.
2. `Repack.getResolveOptions(platform, { enablePackageExports: true })` 启用包导出解析，否则 RN `0.88.1` 的 `@react-native/asset-utils`、`react-native/react-private-interface` 和 `react-native/setup-env` 无法解析。 / Enable package exports for the new RN runtime entry points.
3. 补充 RN SDK 声明但模板未列出的 `@sayem314/react-native-keep-awake@2.0.0`，版本与官方宿主共享表一致。 / Install the RN SDK's declared keep-awake peer at the host's pinned version.

**依赖同步注意：** 当前 CLI `0.7.14` 的 `htyf sync-deps` 会把本项目的 Re.Pack `5.4.2` 降回共享表的 `5.4.0`。本轮已实测并恢复 `5.4.2`；上游修正前不要直接保留该降级结果。最终资源清单中 38 个原生标记包，只有 Re.Pack 与 CLI 共享表版本不同，其他 37 个精确匹配；宿主运行兼容性仍需设备验证。 / The current CLI's `sync-deps` downgrades Re.Pack to `5.4.0`; retain this documented `5.4.2` exception until upstream resolves the inconsistency. The other 37 native-marked manifest packages match the CLI shared map exactly. This static comparison does not establish host compatibility.

原生工程保持原状。上游 `android/build.gradle` 另有 `compileSdkVersion 36 → 37`、`kotlinVersion 2.1.20 → 2.3.0` 两项变化；本项目构建的是小程序资源，由宿主提供原生运行时。若以后构建独立 Android App，需单独同步并验证这些原生设置。 / Native projects remain unchanged. Standalone Android builds still require the upstream compile SDK 37 and Kotlin 2.3.0 changes and native acceptance.

## 验证 / Verification

| 检查 / Check | 结果 / Result |
| --- | --- |
| 安装 / Install | 使用现有 Yarn 缓存离线安装成功；未修改全局代理配置。 / Offline install succeeded using the existing cache, without changing proxy settings. |
| 锁文件 / Lockfile | `yarn check --integrity --offline` 通过。 / Passed. |
| 类型 / Types | `./node_modules/.bin/tsc --noEmit --pretty false` 通过。 / Passed. |
| UI 回归 / UI regressions | `./node_modules/.bin/jest --runInBand --no-watchman`：5 个测试集、62 项通过。 / 5 suites, 62 tests passed. |
| 媒体回归 / Media regressions | `node --test packages/hongguo-media/test/*.test.js`：83 项通过。 / 83 tests passed. |
| 两端资源 / Platform resources | 在独立临时目录各执行 `htyf build --non-interactive --project <staging> --platform ios/android`；两端通过，未构建原生宿主。 / Both isolated resource builds passed; no native host build. |
| UI 导出 / UI exports | 两端均通过 `scripts/verify-ui-bundle.cjs <bundle>`，全部 15 项导出存在。 / All 15 imports are exported in both bundles. |
| ZIP | CRC、内含配置、版本与 bundle 文件名核对通过，无 `.map`。 / CRC, configuration, version and bundle checks passed; no source maps. |
| 分享 / Sharing | macOS Core Image 实际解码 README 二维码，与两个分享链接一致；两端构建二维码与之逐字节一致。 / Native QR decoding matched both README links; both build images match byte for byte. |
| 既有线上资源 / Existing hosting | `app.json` GET 与 `dist.dgz` HEAD 均 HTTP 200；版本 `1.0.140`，公开启动字段与本地配置一致。 / Both endpoints respond with HTTP 200; existing version is `1.0.140`. |
| 源码保留 / Preservation | 更新前 385 个 HTYF 外源文件摘要完全一致；目标业务代码、媒体包、`ios/` 和 `android/` 保持不变。 / All 385 source-file hashes match; target business and native source are unchanged. |

最终产物与构建日志保存在 `dist/template-update-2026-11-04/ios/`、`dist/template-update-2026-11-04/android/`；未覆盖根调试输出或此前发行产物。模板 56 个文件的 SHA-256 清单、依赖变化及产物摘要记录在 `.htyf-migration/template-state.json`。此前业务迁移的源基线保持原样。 / Isolated artifacts and logs are retained under the dated platform directories. The template manifest and verification state are in `.htyf-migration/template-state.json`; the previous feature-migration baseline is unchanged.

| 产物 / Artifact | 字节数 / Bytes | SHA-256 |
| --- | ---: | --- |
| iOS `dist.dgz` | 1,123,166 | `e294a16a507907290f9a720b127f3363fac3afcb2506a5490a1a327f0b7b0c5c` |
| Android `dist.dgz` | 1,125,915 | `6346678591ba901bdd2a2e2df23fad0d403d32bbe8dff48c8dbfaf2109da4241` |

两端各保留 2 条依赖警告：Reanimated 测试辅助模块的动态 `require`，以及 bottom-sheet 可选的 `@shopify/flash-list` 缺失。本项目未使用 FlashList，未为消除警告引入额外 UI 库。安装也保留上游若干 peer 声明警告，例如 ESLint 10 与 RN 配置的范围差异。 / Each build retains two dependency warnings: a dynamic require in Reanimated's test helper and bottom-sheet's optional FlashList integration. The application does not use FlashList. Upstream peer warnings also remain, including the RN ESLint configuration's supported version range.

本轮没有发布、提高应用版本或安装到宿主，也没有执行视频播放、画中画、连播或自动删除验收。设备扫码、RN `0.88.1` 宿主加载及真实播放仍待验证；后续播放验收须使用独立目录中的真实下载素材并全程静音。 / This update is local and unpublished, retains the existing application version, and has not been installed in a host. Scan/open and real playback on a compatible RN `0.88.1` host remain pending. Subsequent playback acceptance must use isolated real downloads and remain muted.
