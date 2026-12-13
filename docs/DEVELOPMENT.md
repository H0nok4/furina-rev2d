# 从一条台词到一个新动作

先在仓库根目录运行 `npm run setup`、`npm test` 和 `npm run dev`。建议用第二个终端执行测试。下面两个例子只改 TypeScript，可以直接在浏览器里看效果。

## 让她回应「谢幕」

把下面的对象放到 [lines.ts](../rev2d_poc/ryzachat_demo/src/lines.ts) 中 `REPLIES` 数组的前面。匹配按顺序进行，命中第一条就停止。

```ts
{
  stateId: 'welcome',
  test: /谢幕|安可|アンコール/,
  text: '{sparkle}还想再看一场？{laugh}那就再为你演一次吧！',
  ja: '{sparkle}もう一度？{laugh}それなら、もう一幕だけ！',
},
```

在舞台发送「安可」，角色应伸手迎宾，先露出星星眼，再掩嘴笑。`stateId` 控制整段姿态，花括号内的小写标签只在台词进行到该处时触发表情。标签可在 [performer.ts](../rev2d_poc/ryzachat_demo/src/performer.ts) 的 `EXPRESSIONS` 中查找。表情带动的手势和身体动作分别在 `EMOTE_ARMS` 和 `EMOTE_MOVES` 里。

## 做一个常驻的「谢幕」按钮

在同一份 `performer.ts` 中，找到 `export const FURINA_STATES`，在数组定义结束后、`STATE_BY_ID` 创建前插入以下代码。

```ts
const welcome = FURINA_STATES.find(s => s.id === 'welcome')!;
FURINA_STATES.push({
  ...welcome,
  id: 'encore',
  label: '谢幕',
  armL: 'chest',
  armR: 'open',
  head: { x: 0, y: -4, z: 3 },
  entry: [{ ch: 'bow', amp: 0.65, dur: 1.3, shape: 'bump' }],
  sampleLines: ['{happy}谢谢各位，这场演出到此落幕！'],
  sampleLinesJa: ['{happy}ありがとう、これにて終幕だよ！'],
});
```

[main.ts](../rev2d_poc/ryzachat_demo/src/main.ts) 根据状态数组生成按钮。把上个例子的 `stateId` 改为 `encore`，就能用聊天和按钮触发同一个谢幕动作。运行 `npm test` 检查状态 ID、标签、中日台词数量和姿势渲染。初版有独立的旧控制器，新增状态建议先在 v14 验证。

## 改图、绑定与导出

| 输入 | 维护内容 |
| --- | --- |
| [art/layers_dialogue_pro](../art/layers_dialogue_pro) 和 [layers_v4](../art/layers_v4) | 身体、五官、脸皮、耳朵、部分手臂与中间帧 |
| [layers_v5](../art/layers_v5)、[layers_v7](../art/layers_v7)、[layers_v10](../art/layers_v10) | 分段手臂、衣摆、帽饰、肩结、掩嘴与擦泪 |
| [layers_v8](../art/layers_v8) 和 [layers_v9](../art/layers_v9) | 半开口型、特殊眼睛、嘴形和情绪效果 |
| [layers_v14](../art/layers_v14) | 当前头发与发束元数据。带 `_visible` 的文件仅作可见区域参考 |
| [layers_v13](../art/layers_v13)、[_raw_v13](../art/_raw_v13) 和 [_raw_v14](../art/_raw_v14) | 重拆使用的分区、底稿和 Nano Banana 3 补画。只保留需要的历史输入 |

原图使用 756 × 1344 画布。替换一个发束时，用同尺寸透明 PNG 保持原始坐标。修改 [bangs_strands.json](../art/layers_v14/bangs_strands.json) 中的 `gain` 可调整发束弯曲幅度，`root` 与 `tip` 定义摆动方向。需要长期保留的拆分规则应改 [hair_v14.py](../rev2d_poc/tools_split/hair_v14.py) 里的 `PARTS` 和分区条件。

1. **只修改图层或绑定**时直接运行 `npm run rebuild`。构建脚本把透明图裁成贴图，同时生成部件、父子关系、网格、参数和物理。绘制顺序取决于 [构建脚本](../rev2d_poc/build_furina_rev2d.py) 的 `part_specs` 最终顺序。
2. **重新拆头发**时，先提交或另存手改图层，再运行 `npm run hair`、`npm run rebuild`。分区与补画按照这张立绘的轮廓和坐标配准，更换角色还需调整遮罩、枢轴、网格和关节。
3. **确认效果**时运行 `npm run validate`、`npm test`，刷新舞台。可用 `npm run render` 离线生成九方向与动作抽帧，在 `rev2d_poc/_split/v14_after/` 查看。改动眼眉、耳垂和手臂后可运行 `npm run check:layers` 做原始像素回归检查。
4. **导出 PSD** 时运行 `npm run psd`。结果为 `output/furina_live2d_v14.psd` 和 `output/proof/`。可见性和剪贴来自静态姿势，隐藏的替换件也会保留。直接修改 PSD 不会反写 PNG 或绑定数据。

### 头发回归测试

`npm run check:seams` 使用相同表演输入，比较 v13 和 v14 的九个固定姿势与七组动态姿势。结果在 `rev2d_poc/_split/v14_metrics/`。脚本会检查呆毛是否画在帽子与帽饰上方，并测量两版共同发区内部的透明度。覆盖率无法检出色差、外缘毛刺或重复描边，请配合 [抽帧](pair-270.png)、[呆毛对照](ahoge_compare.png) 和 [采样范围](sampling.png) 检查。

## 可选语音

演示默认仅使用文字计算口型和打字节奏。需要合成语音时，在运行服务器的终端里设置环境变量，重启 `npm run dev`，切换到对应语言，再点击语音按钮。

| 语言 | 启用条件 | 可选配置 |
| --- | --- | --- |
| 中文 | `FURINA_TTS_ZH=1` 和 `GEMINI_API_KEY` | 模型名与音色在 [speech.mjs](../rev2d_poc/ryzachat_demo/server/speech.mjs) |
| 日语 | `FURINA_TTS_JA=1` 和自备的 `GSV_MODEL` | `GSV_URL` 默认指向本机 8000 端口，另有 `GSV_VERSION`、`GSV_EMOTION`、`GSV_PYTHON`、`GSV_ROOT` |

中文服务会将待朗读文本发送给 Gemini，可能产生费用。日语使用配置的 GPT-SoVITS 服务。部分回复会复述输入，启用语音时请避免输入敏感信息。不要把密钥写进源码或使用 `VITE_` 前缀。切换语言会关闭配音，合成失败时仍可使用文本口型。仓库不附带语音缓存、声音模型或权重。

## 常见问题

- **找不到 Rev2D 或 tsx**　请回到仓库根目录运行 `npm run setup`。如果需要手动补齐子模块，请运行 `git submodule update --init --recursive`。
- **端口已占用**　运行 `npm run dev -- --port 4780`，打开终端显示的本地地址。开发服务器仅供本地使用。
- **更改贴图没生效**　确认修改的是 `art/` 中的构建输入，执行 `npm run rebuild` 后刷新浏览器，并确认当前展示 v14。
