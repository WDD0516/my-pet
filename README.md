# my-pet

轻量桌面宠物应用（Electron，支持 Windows 与 macOS）。

## 功能

- **透明置顶桌宠**：VP9-Alpha 透明动画循环播放、点击穿透、多屏适配、拖拽甩抛、多宠碰撞、睡觉模式（`Z`）。
- **宠物包管理**：支持导入符合统一标准的本地宠物包（导入前校验预览、支持覆盖更新），支持多开与自定义头像、尺寸、人设。
- **AI 对话与碎碎念**：接入 OpenAI 兼容与 Anthropic 接口，支持独立聊天窗（置顶、多轮历史、图片/截屏、语音朗读、勾选管理）与宠物旁快捷对话（`T`）。
- **语音**：内置 Edge TTS 语音朗读，支持配置 DeepSeek TTS / ASR 语音识别。
- **桌面小工具**：头顶气泡待办清单（`D`，含到期系统通知）、Markdown 笔记（`N`）与免 Key 天气查询。
- **数据存储**：默认存储在系统 `userData` 目录，设置页支持切换便携模式（程序同级 `./data/`）与开机自启。

## 快速开始

环境要求：Node.js `>= 22.12.0`。

```powershell
# 安装依赖（可选国内 Electron 镜像）
$env:ELECTRON_MIRROR='https://npmmirror.com/mirrors/electron/'
npm install

# 构建并启动
npm run dev
```

首次启动会自动打开设置窗，点击 **「+ 导入本地宠物包」** 选择本地素材目录即可在桌面显示宠物。

## 常用脚本

| 命令 | 说明 |
|---|---|
| `npm run build` | 构建主进程、Preload 与渲染端产物至 `dist/` |
| `npm run dev` | 构建并启动应用 |
| `npm run typecheck` | 运行 TypeScript 类型检查 |
| `npm test` | 运行单元测试 |
| `npm run lint` | 运行 ESLint 检查 |
| `npm run dist:win` | 打包 Windows 绿色解包目录（`dist-app/win-unpacked/`） |
| `npm run dist:mac` | 打包 macOS 应用包（`dist-app/mac*/`） |

## 标准宠物包结构

```text
<pack-dir>/
├── pack.json       # 必填：宠物包清单（UTF-8 JSON）
├── avatar.png      # 可选：默认头像（png / webp / jpg，也可在 pack.json 中指定文件名）
├── webm/           # 必填：透明通道 .webm 动画（Windows 与 macOS 共用）
└── memes/          # 可选：表情包图片（png / webp / jpg / gif）
```

`pack.json` 必填字段为 `name` 与 `animations.idle`（至少 1 个存在于 `webm/` 的动画名），完整示例：

```json
{
  "id": "xiaodi",
  "name": "小滴",
  "avatar": "avatar.png",
  "defaultSize": 300,
  "defaultCorner": "bottom-right",
  "whisperPrompt": "角色人设提示词",
  "sleepStartTexts": ["困了……"],
  "sleepEndTexts": ["醒啦！"],
  "sleepRefuseTexts": ["别吵……"],
  "animations": {
    "idle": ["待机呼吸"],
    "drag": ["拖拽悬空"],
    "click": ["歪头回应"],
    "collide": [],
    "say": ["歪头回应"],
    "moves": {
      "speed": 95,
      "minDist": 80,
      "maxDist": 200,
      "margin": 20,
      "actions": [{ "name": "朝左慢走", "weight": 1 }]
    },
    "sleep": [
      { "start": ["睡觉-开始"], "loop": ["睡觉-循环"], "end": ["睡觉-起来"] }
    ],
    "categories": [
      { "name": "日常", "weight": 20, "actions": ["伸懒腰"] }
    ],
    "weights": { "idle": 70, "move": 10 }
  },
  "memes": {
    "表情名": "适用场景描述"
  }
}
```

本地开发或打包如需内置宠物包，可放置于 `assets/packs/<packId>/`（已加入 `.gitignore`）。

## 许可

MIT。代码衍生自 [dsh-pet](https://github.com/PC2005-cloud/dsh-pet)。
