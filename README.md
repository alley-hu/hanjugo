# hanjugo 模块骨架说明

按 `hanjugo.com` 站点结构写出的 MACCMS 影视站模块骨架。只实现结构解析，不搬运内容。

## 文件

- `hanjugo/manifest.json`、`hanjugo/main.js`、`hanjugo.zip`（安装包）

## 路由映射

| 函数 | 站点路由 | 解析 |
|---|---|---|
| `categories` | 固定 | 韩剧/电视剧/电影/综艺/短剧/动漫/爱情剧（拼音 slug）|
| `catalogPage` | `/list/{slug}.html`、`/list/{slug}-{page}.html` | `.myui-vodlist__box` 卡片，标题取 a 的 title，封面取 data-original |
| `search` | `/s/{关键词}-------------.html` | 同上 |
| `detail` | `/k/{id}.html` | 标题 + `/b/{id}-{line}-{ep}.html` 分集 |
| `resolveMedia` | `/b/{id}-{line}-{ep}.html` | 内联 `var player_data={...}` 的 `url`（m3u8）|

## 无资源剧集屏蔽

MACCMS 站里部分剧集只有 1 集、且该集播放页 `player_data.url` 为空字符串（如 id 113534/114044），点了必然播放失败。模块在 `detail()` 里做了屏蔽：

- 详情页解析出 0 集 → 直接抛 `sourceUnavailable`
- 取前 3 集，逐个请求播放页读 `player_data.url`；**只要有一集有 url 就正常返回**；若成功读到（非网络失败）的 url 全为空 → 抛 `sourceUnavailable`
- 网络失败（`fetch` 抛错或读不到 `player_data`）返回 `null` 并跳过，**不会误屏蔽**有资源剧集

抛错写法（项目标准方式，Go 核心能识别）：

```js
const error = new Error("该剧暂无可播放资源");
error.sourceUnavailable = true;
throw error;
```

Go 核心把它转成 `code: "source_unavailable"`，App 详情页显示「剧集已下架或不存在」且不显示重试按钮（`lib/ui/detail/detail_page.dart`）。

### 列表阶段也过滤（不显示无资源剧）

`catalogPage`/`search` 在返回列表前会调 `filterAvailable()` 逐部过滤，无资源剧直接不出现在发现页/搜索结果里：

- `resourceAvailable(sourceId)`：先查缓存 → 无缓存则请求详情页数分集数
  - **多集**(>1) → 判定有资源（这类不会是空壳），只需 1 个详情请求
  - **单集**(=1) → 再探测该集播放页 `url`，空串才判无资源
  - **0 集 / 网络失败** → 保守判有资源，避免误杀（0 集更可能是请求失败而非真空壳）
- 结果用 `host.cacheSet` 缓存 24 小时（key `res:<id>`），再次进入不用重复探测

**代价**：首次打开发现页，每部剧要额外请求详情页（单集剧再多 1 个播放页），本批 ~18-48 部即多几十个请求，可能延迟几秒到十几秒；缓存生效后恢复快。这是"列表不显示"的必然成本——站点卡片角标是虚标集数（无资源剧也写"更新第80集"），无法从列表数据直接判断。

**双保险**：`detail()` 里的屏蔽仍在（即使缓存未命中直接点进详情，无资源剧也显示"已下架"）。

## 与 xkong5 模块的区别

| 项 | xkong5 | hanjugo |
|---|---|---|
| 分类路由 | `/fenlei/{数字id}` | `/list/{拼音slug}.html` |
| 详情路由 | `/xing/{id}` | `/k/{id}.html` |
| 播放路由 | `/kong/{id}/{line}/{ep}` | `/b/{id}-{line}-{ep}.html` |
| 卡片类 | `.t13-card` | `.myui-vodlist__box` |
| 播放变量 | `var player_aaaa` | `var player_data` |

两者同为 MACCMS 二开，套路一致，只是路由命名和类名不同——这正是模块适配站点时要改的地方。

## 已验证

| 项 | 结果 |
|---|---|
| JS 语法 / goja 加载 | 通过 |
| 5 个导出函数齐全 | 通过 |
| 解析选择器与真实 DOM 匹配 | 通过：48 张 `.myui-vodlist__box`、封面在 data-original、分页 1-5/41 |

## 未验证：端到端网络请求

moduletool 里 Go 核心访问该站**卡住超时**（curl 直连 200）。这与 xkong5 的 403 同属 Go 核心网络层与该站的兼容问题（HTTP/2 + TLS 指纹），模块层无法解决。按你定的"不兼容不修改"原则，未改 Go 核心。

真实 App 里若要使用，方向同 xkong5：走代理出口，或改 Go 核心网络层。

## 关键坑

- 必须导出 `validCategory`，否则报"内容分类无效"。
- `browserFingerprint: true` 要生效，manifest 必须同时有 `aliases` 和 `baseUrl` 含目标域名（只写 `hosts` 不够）。
- 播放变量是 `player_data`，别写成 xkong5 的 `player_aaaa`。
- **`resolveMedia` 的 task 没有 `pageUrl`/`videoUrl` 顶层字段**：播放页地址要自己塞进 detail 分集的 `chapter.videoUrl`，再从 `task.chapter.videoUrl` 取；返回字段是 `{ url, referer }`（不是 `videoUrl`）。之前写错导致"缺少播放页地址"，已修。
- **`player_data` 变量后没有分号**：页面是 `var player_data={...}</script>`，正则若写成 `(\{[\s\S]*?\})\s*;` 会因强制匹配分号而失败。已改为 `(\{[\s\S]*?\})\s*(?:;|<|\s|$)`，用 goja 实测能解析出 url。之前写错导致"播放地址解析失败"，已修。
- 封面取 `data-original`（懒加载），不是 `src`。
- 剧集/分集 ID 用 `host.dramaId`/`host.chapterId` 生成，发布后格式不能改。

## 合规提醒

免费影视聚合站，内容多无授权。此模块仅作技术结构练手，实际使用请遵守当地法律法规与站点服务条款。
