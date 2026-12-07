# 九号行程看板（Ninebot Trips）

非官方、轻量的九号出行行程看板：用自己的账号登录后，在手机上查看历史行程的最高速、平均速、速度曲线与轨迹。

> **免责声明**：本项目与九号（Ninebot）官方无关，不是官方 App，也不修改官方客户端。仅建议用于**本人账号自用**。使用本工具即表示你自行承担账号与合规风险。请勿用于未授权账号或任何破解/篡改官方软件的用途。

## 下载 APK

最新 Debug 安装包：[ninebot-trips-debug.apk](https://github.com/cat-mini/ninebot-trips-app/releases/download/v0.1.0/ninebot-trips-debug.apk)（[Release 页面](https://github.com/cat-mini/ninebot-trips-app/releases/tag/v0.1.0)）

```bash
adb install -r ninebot-trips-debug.apk
```

## 功能

- 手机号 + 密码登录（Passport + 业务加密接口，与公开协议分析一致）
- 按「最近一周 / 一月 / 一年 / 自定义区间」同步与筛选
- 列表：里程、时长、最高速、平均速
- 详情：速度曲线、轨迹（高德底图，WGS-84→GCJ-02 纠偏）
- 本地缓存：Preferences（登录态）+ IndexedDB（行程）

## 技术栈

- Vite + TypeScript
- Capacitor（Android WebView 壳）
- `@capacitor/preferences`、`CapacitorHttp`（绕过 WebView CORS）

## 本地开发

```bash
npm install
npm run dev
```

## 构建 Android Debug APK

需本机已安装：JDK 21、Android SDK（含 platform 37 或按工程配置）。

```bash
npm run build
npx cap sync android
cd android
# Windows
.\gradlew.bat assembleDebug
```

产物：`android/app/build/outputs/apk/debug/app-debug.apk`

安装到手机：

```bash
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

或使用仓库内脚本：`scripts/install-apk.ps1`（需已配置 `adb`）。

## 自检

```bash
npx tsx scripts/selfcheck.ts
```

## 隐私

- 密码与 token 只保存在本机（Capacitor Preferences / 本地存储）
- 仓库不包含账号、token、行程缓存；见 `.gitignore`

## License

MIT
