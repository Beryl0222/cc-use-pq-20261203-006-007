# 展签语义核对台

策展人员可以把一册展览的中文、法文讲述按展区整理，核对译稿有没有认错作品、丢掉材料或作者的说法，以及哪些未解决问题会影响出刊。随附的目录为虚构示例。

使用 Node.js 22 和锁定的 TypeScript 工具链。安装依赖后运行 `npm run build`。

```sh
npm start -- help
npm start -- inspect examples/catalogue.json /tmp/label-report.json /tmp/label-journal.json examples/fixed-pairs.json
npm start -- release examples/catalogue.json /tmp/label-journal.json examples/complete-stone.json /tmp/stone-edition.json examples/fixed-pairs.json
npm start -- replay examples/catalogue.json /tmp/label-journal.json /tmp/stone-edition.json examples/fixed-pairs.json
npm start -- voice examples/voice-catalogue.json examples/voice-glossary.json /tmp/voice-annotate.json
npm start -- voicerelease examples/voice-catalogue.json examples/voice-glossary.json examples/voice-request.json /tmp/voice-edition.json
npm start -- voicereplay examples/voice-catalogue.json examples/voice-glossary.json /tmp/voice-edition.json
npm run acceptance
npm run voice-acceptance
```

## 输入和语义范围

册内的展区、文段、实体、来源使用稳定编号。文段按每种语言的讲述顺序输入，同展区必须连续。每个已登记的作者、材质或形制说法关联一个来源版次、一段引文和明确极性；同一属性的不同值允许并存。属性识别使用明确的中法短语，示例包括“作者为”及 `gravé par`。服务支持保留词典之外的普通文字，对已触发但无法唯一定位的说法保留待核，跨句回指和隐含属性不在本版的自动解释范围内。

名称匹配使用展区限定、重音折叠及最长词项；报告中的 `start`、`end` 是原字符串的 UTF-16 半开区间。`quote` 保留原文。引语和推测不当作目录事实。对照允许一对一、一对二、二对一和缺译段。固定配对按段编号给出，不能交叉或跨展区。替代路径差距用于提示人工复核，无替代路径时差距为 `null`。

## 复核和出刊

`inspect` 写出每处问题的编号、证据指纹、状态、文段原文和展区可交付情况。`decide` 接受一个记录头和一组动作。

```json
{"expectedHead":null,"actions":[{"issue":"报告给出的编号","evidence":"报告给出的证据指纹","action":"hold","reviewer":"editor-1","reason":"随展登记卡仍待确认"}]}
```

动作可选 `hold`、`accept` 或 `withdraw`。必收段缺译、两边明确指向不同作品、原始证据直接否定说法等需要修订原稿。刊发前锁定的复核头可用于重放，后续编辑或撤回不会改变旧版读本。异常退出留下的 `JOURNAL.lock` 需要管理员在确认写入进程确实退出后处理。日志链用于检查记录一致性，发布记录可由同一输入和原复核日志独立重算。

`complete` 请求所选展区均具备出刊资格。`selected-ready` 输出当前可发的子集。缺译的可选文段列在内部报告，不进入读本。输出需要单独路径。可用 `compare` 查看同一册两个版次的影响范围，`assess` 用人工给定的配对、原文位置和说法样本核对识别结果。未核定的数据单独列出。

## 讲解员与语音合成的读音核对

同一份双语稿同时供给讲解员（`docent`）和语音合成器（`tts`）。读音不按屏幕字符串替换，而按「实际作者/作品/引文身份 + 播出线 + 语境」决议，因此同一个法文词面在人名与作品名两种身份下可以采用不同读法。词表 `voice-glossary.json` 的每条读音绑定名录实体编号、播出线、`running`/`title` 语境、读音记号、批准状态和确证出处（册内 `sources`）。

- **身份判定**：别名索引先按展区与题名号定位；同词面的作者与作品（如 `Roland`）无法仅凭字符串区分时，回到已登记的作者说法，用作品/作者身份补全，而不是按字符串替换。
- **批准隔离**：`approved` 读音必须带确证出处；策展团队只给一条线批准的特别读法，另一条线不能借用。只有大概读音、缺出处的条目记为 `tentative`，保留为待核，不进入音轨文案。
- **连音与题名拼读**：`running` 保留正常法语连音（`les Aubes` 读 `/le.z‿ob/`），`title` 按展签题名逐词拼读（`/le ob/`）。被书名号/引号包裹或出自引语口径的提及按题名处理。
- **原文区间**：每个决议保留半开 UTF-16 的 `span` 与 `quote`，写法与读音的对应始终可回查原文。
- **书面改名漂移**：词表写法必须与名录登记的展签原文在折叠重音后逐字相等；增删字母（如把 `Les Aubes` 改成 `Les Aube` 去贴近不连音读法）判为 `drift`，列入重开复核，不会被模糊匹配悄悄接回原实体。稿面本身被改字时，该侧片段被漂移闸门挡住，另一侧按未识别处理。
- **语音提示边界**：提示可跨过一个短语（分句）边界，但作品名是受保护边界，任何提示都不会吞进两个不同作品名，含两个作品名的短语在作品区间之间切开，书名号随作品名保留。
- **合并片段可追溯**：两段合并为一个语音片段时，仍逐段保留它本来确认的原文区间和讲述段编号，人工固定的译段能查回本来的文字对应。
- **发布闸门**：`voicerelease` 只在法文片段的每个读音都可采用（已批准且有原展签证据）且无漂移时才发出；缺展签证据、待核、未批准、漂移一律单列 `blocked` 并给出原因。中文文字读本不设法文闸门，照常发布。`voicereplay` 用同一册与词表独立重算并核对内容指纹。
