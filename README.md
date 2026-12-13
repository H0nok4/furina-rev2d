# 芙宁娜 · Furina Rev2D

![芙宁娜同人可动立绘](docs/cover.jpg)

一套可以直接运行、拆开研究和继续制作的芙宁娜同人工程。浏览器里可以切换七种动作、触摸互动、跟随视线、眨眼和播放中日语台词。仓库包含运行模型、原始分层、可编辑 PSD、网格绑定和录制工具。

**格式说明**　项目使用 [Rev2D](https://github.com/RevStudio/Rev2D) 的 `.r2d.json` 和 PNG 贴图。封面里的「Live2D」指可动立绘效果。这里没有 Cubism 的 `.cmo3` 或 `.moc3` 文件，不能把本模型直接导入 VTube Studio。需要在其他工具中重新绑定时，请从 PSD 开始。

[分层 PSD](art/furina_live2d_v14.psd) · [v14 模型与贴图](rev2d_poc/furina_model/v14) · [二次开发指南](docs/DEVELOPMENT.md) · [代码与素材授权范围](NOTICE.md)

## 跑起来

安装 Git、Node.js 24（带 npm）和支持 WebGL 2 的浏览器。在终端执行以下命令。

```sh
git clone --recurse-submodules https://github.com/H0nok4/furina-rev2d.git
cd furina-rev2d
npm run setup
npm test
npm run dev
```

打开 [http://127.0.0.1:4778/](http://127.0.0.1:4778/)。在右侧选「得意」或「思考」，试试输入「吃蛋糕」，再切换左上角的 v14 和 v13 比较同一动作下的发丝。输入框按关键词匹配本地台词，默认不连接聊天模型或语音服务。

首次安装需要联网拉取依赖。普通克隆或下载 ZIP 后也可以在解压目录执行 `npm run setup`，它会用 Git 补齐固定版本的引擎。只查看 PSD 可以直接点击上方文件，再选择 **Download raw file**。

![动作演示，得意、思考、惊讶、害羞、生气、掩嘴笑和星星眼](docs/motions.webp)

## 从哪里改

| 想做的事 | 入口 |
| --- | --- |
| 写台词、增加关键词、调整触摸反馈 | [lines.ts](rev2d_poc/ryzachat_demo/src/lines.ts) |
| 加动作、组合表情、控制视线和呼吸 | [performer.ts](rev2d_poc/ryzachat_demo/src/performer.ts) |
| 调整镜头、交互和舞台样式 | [main.ts](rev2d_poc/ryzachat_demo/src/main.ts) · [styles.css](rev2d_poc/ryzachat_demo/src/styles.css) |
| 修改头发和发卷 | [v14 图层](art/layers_v14) · [拆分脚本](rev2d_poc/tools_split/hair_v14.py) |
| 修改关节、绘制顺序和物理 | [build_furina_rev2d.py](rev2d_poc/build_furina_rev2d.py) |
| 导出宣传视频、封面和配乐 | [制作说明](rev2d_poc/tools_promo/README.md) |

## 重建与检查

运行演示只需要上面的 Node 环境。需要修改 PNG、重建模型或导出 PSD 时，建议在项目根目录使用 Python 3.12 虚拟环境。

```sh
python -m venv .venv
# Windows PowerShell
.venv/Scripts/Activate.ps1
# macOS / Linux 改用 source .venv/bin/activate
python -m pip install -r requirements.txt
npm run rebuild
npm run validate
npm run psd
```

`npm run rebuild` 从 `art/` 下的图层重新生成 v14 模型和贴图。`npm run psd` 输出到 `output/`，保留仓库里的原始 PSD。**手工修改发束后直接运行 rebuild**。只有需要从立绘重新拆分时才运行 `npm run hair`，它会重写 `art/layers_v14/`。这些命令均可使用已有素材，不需要生图 API。

## 参与开发

欢迎 Fork 后提交 Pull Request。开始前可以先看 [新增台词和动作示例](docs/DEVELOPMENT.md) 与 [贡献说明](CONTRIBUTING.md)。项目自有代码采用 [MIT](LICENSE)，角色、美术、模型及音视频的范围见 [NOTICE.md](NOTICE.md)。

### English

Fan-made Furina cutout rig and interactive stage. Use Node.js 24, Git and WebGL 2. Run the commands under **跑起来** above. The default demo uses local text-driven lip sync and requires no API keys. The rig is in Rev2D format. A layered PSD is included for re-rigging. The MIT license covers the project's own code and technical documentation. See [asset scope](NOTICE.md) for exclusions.
