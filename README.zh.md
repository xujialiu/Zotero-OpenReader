<!-- translated-from: README.md sha256:503015f5a55c -->
<p align="center"><img src="assets/icon.png" width="80" alt="Zotero-OpenReader 图标"></p>
<h1 align="center">Zotero-OpenReader</h1>

<p align="center"><em>Zotero 10 和 11 的文字转语音插件。听论文、电子书和网页快照，读到哪里，文字就高亮到哪里。</em></p>

<p align="center">
  <a href="https://www.zotero.org"><img src="https://img.shields.io/badge/Zotero-10%2C%2011-green?style=flat-square&logo=zotero&logoColor=CC2936" alt="Zotero 10, 11"></a>
  <a href="https://github.com/xujialiu/Zotero-OpenReader/releases/latest"><img src="https://img.shields.io/github/v/release/xujialiu/Zotero-OpenReader?style=flat-square&label=Release" alt="最新发行版"></a>
  <a href="https://github.com/xujialiu/Zotero-OpenReader/releases"><img src="https://img.shields.io/github/downloads/xujialiu/Zotero-OpenReader/total?style=flat-square&label=Downloads" alt="下载量"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-blue?style=flat-square" alt="许可证"></a>
</p>

<p align="center"><a href="README.md">English</a> · <b>简体中文</b></p>

<p align="center"><a href="https://github.com/xujialiu/Zotero-OpenReader/releases/latest"><b>下载插件</b></a> · <a href="tutorials/reading-guide.zh.md">使用指南</a></p>

<p align="center"><img src="assets/word-highlight.gif" width="720" alt="朗读正在读一段文字：正在读的词是蓝色，它所在的句子是黄色"></p>

<p align="center">如果你喜欢 Zotero-OpenReader，欢迎到 <a href="https://github.com/xujialiu/Zotero-OpenReader">GitHub</a> 给它点个 ⭐——让更多人发现它。</p>

## 安装

1. 从[最新发行版](https://github.com/xujialiu/Zotero-OpenReader/releases/latest)下载 **Zotero-OpenReader.xpi**。如果用 Firefox，右键点击文件，选择**链接另存为…**。
2. 打开电脑上的 Zotero，点击**工具 → 插件 → ⚙ → Install Plugin From File…**，选中刚下载的文件。重启 Zotero 后，在设置里找到 **OpenReader**。

[从旧版升级前，请先看这里](tutorials/reading-guide.zh.md#从旧版升级)

## 新手推荐用 OpenRouter

第一次使用，推荐试试 **OpenRouter 上的 Fish Audio**。只需一个 OpenRouter 密钥，就能使用下面两款支持逐词高亮的免费模型，无需另外注册 Fish Audio。

1. [创建 OpenRouter API 密钥](https://openrouter.ai/settings/keys)。
2. 在**设置 → OpenReader → OpenRouter** 中粘贴密钥。打开**模型**菜单，选择 [**Fish Audio: S3 Pro (免费)**](https://openrouter.ai/fish-audio/s3-pro:free) 或 [**Fish Audio: S2.1 Pro Free (免费)**](https://openrouter.ai/fish-audio/s2.1-pro-free:free)。保持**官方语音**勾选状态，点击**启用**。
3. 在**语音浏览器**里选 **OpenRouter** 和语言。点击 **▶** 试听，喜欢哪个声音，就点击它的名字设为默认语音。
4. 打开论文或电子书，点击**红色耳机**开始朗读。想从某句话开始听，选中它，按 **Shift+Space** 即可。

试听前请认准 **(免费)** 标记，其他模型的试听和朗读可能收费。在线服务会收到要朗读的文字。想离线收听，可以在 Windows 或 macOS 上启用**系统语音**。

## 朗读时能做什么

- 🔖 **从上次停下的地方继续听**，只需重新打开文档，在没有选中文字时按 **Shift+Space**。每篇文档都会记住自己的声音。
- ✨ **跟着高亮读**，在*设置 → OpenReader → 高亮*里分别选择单词和句子的颜色。语音不支持逐词高亮时，会高亮整句。
- 🎧 **按自己的习惯调整语速和停顿**，跳过脚注或表格，还可以[指定人名的读音](tutorials/replacements.zh.md)。
- 🔄 **换个设备继续听**，用自己的 WebDAV 文件夹把朗读位置同步到另一台电脑或 iPhone 上的 [OpenReader App](https://github.com/xujialiu/OpenReader)。

<p align="center"><img src="assets/player.png" width="720" alt="文档上方的 OpenReader 播放器，可选择声音、调节语速和音量"></p>

## 常用快捷键

| 按键 | 操作 |
| --- | --- |
| **Shift+Space** | 开始、暂停或继续朗读 |
| **← / →** | 上一句 / 下一句 |
| **Shift+X / Shift+C** | 减速 / 加速 |
| **Shift+Enter** | 回到正在朗读的句子并自动跟随 |
| **Shift+W** | 开关逐词高亮 |
| **Shift+S** | 停止所有标签页的朗读 |

## 服务商

| 想做什么 | 可以选 |
| --- | --- |
| 免费在线朗读 | **OpenRouter** 上的 S3 Pro 免费版或 S2.1 Pro 免费版 |
| 离线收听 | **系统语音**或 [Kokoro-FastAPI](tutorials/kokoro-fastapi.zh.md) |
| 用自己的录音创建声音 | [Fish Audio](tutorials/fish-audio.zh.md) 或 [Fish Speech](tutorials/fish-speech-server.zh.md) |
| 使用已有账号 | [Azure Speech](tutorials/azure-speech-free-tier.zh.md)、[Cloudflare Workers AI](tutorials/cloudflare-workers-ai.zh.md)、Speechify、Xiaomi MiMo、Zotero 标准或高级 |
| 连接自己的服务器 | 用 **OpenAI Compatible** 连接 [Chatterbox](tutorials/chatterbox-tts-server.zh.md) · [远程访问](tutorials/remote-access-cloudflare.zh.md) |

## 帮助

[使用指南](tutorials/reading-guide.zh.md) · [切换模型](tutorials/reading-guide.zh.md#切换模型) · [备份与同步](tutorials/reading-guide.zh.md#备份与同步) · [反馈问题](https://github.com/xujialiu/Zotero-OpenReader/issues)

请妥善保管 API 密钥和设置备份。Zotero 偏好设置和设置备份都会以明文保存密钥。

[关于项目](docs/PHILOSOPHY.zh.md) · [AGPL-3.0](LICENSE) · [贡献条款（英文）](CONTRIBUTING.md) · [开发笔记（英文）](notes/NOTES.md)

Zotero-OpenReader 是独立项目，与 Zotero 官方无隶属关系。感谢 [vovakyan](https://github.com/vovakyan) 和匿名赞助者。[请我喝杯咖啡](https://buymeacoffee.com/xujialiu) · [联系我添加赞助署名](mailto:xujialiuphd@gmail.com)
