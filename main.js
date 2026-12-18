const SITE = "https://www.hanjugo.com";
const CATEGORIES = [
  { id: "hanju", name: "韩剧" },
  { id: "lianxuju", name: "电视剧" },
  { id: "dianying", name: "电影" },
  { id: "zongyi", name: "综艺" },
  { id: "duanju", name: "短剧" },
  { id: "dongman", name: "动漫" },
  { id: "aimanju", name: "爱情剧" },
];

function fetchDocument(url) {
  const response = host.fetch({
    url,
    method: "GET",
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36",
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    },
    timeoutMs: 15000,
    limit: 2 << 20,
  });
  return response.body;
}

function htmlTree(body) {
  const root = host.parseHtml(body);
  const pending = [root];
  while (pending.length > 0) {
    const node = pending.pop();
    for (const child of node.children || []) {
      child.parent = node;
      pending.push(child);
    }
  }
  return root;
}

function htmlNodes(root, match) {
  const found = [];
  if (!root) return found;
  const pending = [root];
  while (pending.length > 0) {
    const node = pending.pop();
    if (match(node)) found.push(node);
    const children = node.children || [];
    for (let index = children.length - 1; index >= 0; index--) {
      pending.push(children[index]);
    }
  }
  return found;
}

function htmlAttr(node, name) {
  return node && node.attrs && typeof node.attrs[name] === "string" ? node.attrs[name] : "";
}

function htmlClass(node, name) {
  return htmlAttr(node, "class").split(/\s+/).includes(name);
}

function nodeText(node) {
  if (!node) return "";
  let result = node.text || "";
  for (const child of node.children || []) result += nodeText(child);
  return result;
}

function trim(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function idFromHref(href) {
  const match = String(href || "").match(/\/k\/(\d+)\.html/);
  return match ? match[1] : "";
}

function parseCard(root, link) {
  const sourceId = idFromHref(htmlAttr(link, "href"));
  if (sourceId === "") return null;
  const title = trim(htmlAttr(link, "title")) || trim(nodeText(link));
  const image = htmlNodes(link, (node) => node.tag === "img")[0];
  const cover = htmlAttr(image, "data-original") || htmlAttr(image, "src") || htmlAttr(link, "data-original");
  return {
    id: host.dramaId(sourceId),
    source: host.source,
    sourceId,
    title,
    name: title,
    desc: "",
    intro: "",
    cover,
    totalEpisode: 0,
  };
}

function parseList(body) {
  const root = htmlTree(body);
  const links = htmlNodes(root, (node) => node.tag === "a" && /\/k\/\d+\.html/.test(htmlAttr(node, "href")));
  const items = [];
  const seen = new Set();
  for (const link of links) {
    const drama = parseCard(root, link);
    if (drama && !seen.has(drama.sourceId)) {
      seen.add(drama.sourceId);
      items.push(drama);
    }
  }
  return items;
}

function parseLastPage(body, slug) {
  const root = htmlTree(body);
  let last = 1;
  const pattern = new RegExp("^/list/" + slug + "-(\\d+)\\.html$");
  for (const link of htmlNodes(root, (node) => node.tag === "a")) {
    const match = htmlAttr(link, "href").match(pattern);
    if (match) last = Math.max(last, Number(match[1]));
  }
  return last;
}

function parseDetail(body, sourceId) {
  const root = htmlTree(body);
  const titleNode = htmlNodes(root, (node) => node.tag === "h1")[0];
  const title = trim(nodeText(titleNode)) || trim(htmlAttr(htmlNodes(root, (node) => node.tag === "meta" && htmlAttr(node, "property") === "og:title")[0], "content"));
  const image = htmlNodes(root, (node) => node.tag === "img")[0];
  const cover = htmlAttr(image, "data-original") || htmlAttr(image, "src");
  const chapters = [];
  const seen = new Set();
  for (const link of htmlNodes(root, (node) => node.tag === "a" && /\/b\/\d+-\d+-\d+\.html/.test(htmlAttr(node, "href")))) {
    const match = htmlAttr(link, "href").match(/\/b\/(\d+)-(\d+)-(\d+)\.html/);
    if (!match || seen.has(match[3])) continue;
    seen.add(match[3]);
    const episode = Number(match[3]);
    chapters.push({
      id: host.chapterId(sourceId, String(episode)),
      source: host.source,
      title: trim(nodeText(link)) || "第 " + episode + " 集",
      currentEpisode: episode,
      videoUrl: SITE + "/b/" + match[1] + "-" + match[2] + "-" + match[3] + ".html",
    });
  }
  chapters.sort((a, b) => a.currentEpisode - b.currentEpisode);
  return {
    drama: {
      id: host.dramaId(sourceId),
      source: host.source,
      sourceId,
      title,
      name: title,
      desc: "",
      intro: "",
      cover,
      totalEpisode: chapters.length,
    },
    chapters,
  };
}

function playerData(body) {
  const match = String(body).match(/var player_data\s*=\s*(\{[\s\S]*?\})\s*(?:;|<|\s|$)/);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch (error) {
    return null;
  }
}

function probeResourceUrl(videoUrl) {
  try {
    const data = playerData(fetchDocument(videoUrl));
    if (!data) return null;
    return typeof data.url === "string" ? data.url : null;
  } catch (error) {
    return null;
  }
}

function unavailableError() {
  const error = new Error("该剧暂无可播放资源");
  error.sourceUnavailable = true;
  return error;
}

function countDetailChapters(body) {
  const root = htmlTree(body);
  const links = htmlNodes(root, (node) => node.tag === "a" && /\/b\/\d+-\d+-\d+\.html/.test(htmlAttr(node, "href")));
  return links.length;
}

function resourceAvailable(sourceId) {
  const cacheKey = "res:" + sourceId;
  const cached = host.cacheGet(cacheKey);
  if (cached !== null && cached !== undefined && String(cached) !== "null") {
    return String(cached) === "1";
  }
  let available = true;
  try {
    const detail = parseDetail(fetchDocument(SITE + "/k/" + sourceId + ".html"), sourceId);
    if (detail.chapters.length === 1) {
      const url = probeResourceUrl(detail.chapters[0].videoUrl);
      if (url !== null) available = url !== "";
    }
  } catch (error) {
    available = true;
  }
  try {
    host.cacheSet(cacheKey, available ? "1" : "0", 86400000);
  } catch (error) {
    // 缓存失败不影响结果
  }
  return available;
}

function filterAvailable(items) {
  return items.filter((item) => resourceAvailable(item.sourceId));
}

function categoryUrl(category, page) {
  if (page <= 1) return SITE + "/list/" + category + ".html";
  return SITE + "/list/" + category + "-" + page + ".html";
}

module.exports = {
  validCategory(category) {
    return category === "" || CATEGORIES.some((item) => item.id === category);
  },

  categories() {
    return CATEGORIES;
  },

  catalogPage(page, category) {
    const cat = CATEGORIES.some((item) => item.id === category) ? category : CATEGORIES[0].id;
    const body = fetchDocument(categoryUrl(cat, page));
    const items = filterAvailable(parseList(body));
    const last = parseLastPage(body, cat);
    return { items, hasMore: page < last };
  },

  search(page, query) {
    if (query.trim() === "") return { items: [], hasMore: false };
    const separator = page > 1 ? "-" + page : "";
    const body = fetchDocument(SITE + "/s/" + encodeURIComponent(query.trim()) + separator + "-------------.html");
    return { items: filterAvailable(parseList(body)), hasMore: false };
  },

  detail(sourceId) {
    if (sourceId.trim() === "") throw new Error("剧集 ID 为空");
    const result = parseDetail(fetchDocument(SITE + "/k/" + sourceId + ".html"), sourceId);
    if (result.chapters.length === 0) throw unavailableError();
    let checked = 0;
    let available = 0;
    for (const chapter of result.chapters.slice(0, 3)) {
      const url = probeResourceUrl(chapter.videoUrl);
      if (url === null) continue;
      checked++;
      if (url !== "") available++;
    }
    if (checked > 0 && available === 0) throw unavailableError();
    return result;
  },

  resolveMedia(task) {
    const pageUrl = task.chapter && task.chapter.videoUrl;
    if (!pageUrl) throw new Error("缺少播放页地址");
    const data = playerData(fetchDocument(pageUrl));
    if (!data || !data.url) throw new Error("播放地址解析失败");
    return { url: data.url, referer: SITE + "/" };
  },
};
