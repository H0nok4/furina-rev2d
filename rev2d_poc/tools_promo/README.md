# 芙宁娜免费配布宣传片

成片放在项目根目录的 `promo_v14`。两个 MP4 均为 24 秒、60 fps，使用 H.264 和 48 kHz 立体声 AAC。横版与竖版有独立机位、片名和动作字幕布局。同名的 `_cover.png` 是眨眼时的封面。无旁白。音轨 `work/music.wav` 由 `music.py` 直接合成。

| 时间 | 画面 |
| --- | --- |
| 0–4 秒 | 芙宁娜亮相，转头、眨眼和片名 |
| 4–12 秒 | 全身迎宾、得意、思考、惊讶 |
| 12–20 秒 | 害羞、生气、掩嘴笑、星星眼 |
| 20–24 秒 | 伸手致意，免费配布落版 |

## 重新导出

在项目根目录运行。工作环境为 Windows、Node 24、Python 3.12、NumPy、SciPy 和 FFmpeg。保留已有 Rev2D 的 node_modules。首次在新机器上使用需先运行 `npm ci --prefix rev2d_poc/tools_promo`。字体文件来自本机 Windows 字体目录。动画使用 v14 的 Rev2D 模型及项目自带的剧院背景。

```powershell
python rev2d_poc/tools_promo/music.py
node rev2d_poc/Rev2D/node_modules/tsx/dist/cli.mjs rev2d_poc/tools_promo/perform.ts
node rev2d_poc/tools_promo/export.mjs
```

`perform.ts` 按 60 Hz 驱动骨骼、网格和物理，生成约 4.5 GB 的临时透明帧。修改表演时从此步开始。只改字幕或运镜且已有临时帧时，重跑最后一行即可，可追加 `wide` 或 `phone` 单独导出一个版本。导出使用相同文件名，会替换本目录对应的成片和封面。
