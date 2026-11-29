import fs from "node:fs";
import path from "node:path";

const FEEDS = [
  // 1. 国内 → 国内游（替换掉纯文旅新闻，改抓什么值得买真实酒店/门票/房券线报）
  {
    name: "值得买·国内酒店/门票优惠",
    url: "https://news.google.com/rss/search?q=site:smzdm.com+(%E9%85%92%E5%BA%97+OR+%E6%88%BF%E5%88%B8+OR+%E9%97%A8%E7%A5%A8+OR+%E6%90%BA%E7%A8%8B+OR+%E9%A3%9E%E7%8C%AA)+when:14d&hl=zh-CN&gl=CN&ceid=CN:zh-Hans",
    quadrant: "国内→国内游",
    lang: "ZH"
  },
  // 2. 国内 → 出境游（真实机票大促、随心飞、积分房促销）
  {
    name: "出境特价机票/航司大促",
    url: "https://news.google.com/rss/search?q=(%22%E7%89%B9%E4%BB%B7%E6%9C%BA%E7%A5%A8%22+OR+%22%E9%9A%8F%E5%BF%83%E9%A3%9E%22+OR+%22%E4%BD%8F%E4%BA%8C%E9%80%81%E4%B8%80%22+OR+%22%E6%9C%BA%E7%A5%A8%E4%BF%83%E9%94%80%22)+(%E8%88%AA%E7%A9%BA+OR+%E8%88%AA%E5%8F%B8+OR+%E9%85%92%E5%BA%97)+when:14d&hl=zh-CN&gl=CN&ceid=CN:zh-Hans",
    quadrant: "国内→出境游",
    lang: "ZH"
  },
  // 3. 海外 → 来华入境游（老外来华免签、支付、旅游热点）
  {
    name: "Inbound China Travel",
    url: "https://news.google.com/rss/search?q=%22China+travel%22+OR+%22visit+China%22+OR+%22China+visa-free%22+when:7d&hl=en-US&gl=US&ceid=US:en",
    quadrant: "海外→来华入境游",
    lang: "EN"
  },
  // 4. 海外 → 全球游（Secret Flying + Travel-Dealz + 常旅客促销）
  {
    name: "Secret Flying 全球神价",
    url: "https://news.google.com/rss/search?q=site:secretflying.com+when:14d&hl=en-US&gl=US&ceid=US:en",
    quadrant: "海外→全球游",
    lang: "EN"
  },
  {
    name: "Travel-Dealz 全球特惠",
    url: "https://travel-dealz.com/feed/",
    quadrant: "海外→全球游",
    lang: "EN"
  },
  {
    name: "LoyaltyLobby 常旅客促销",
    url: "https://loyaltylobby.com/feed/",
    quadrant: "海外→全球游",
    lang: "EN"
  }
];

function decodeEntities(str) {
  return String(str || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#8217;/g, "'")
    .replace(/&#8211;/g, "-")
    .replace(/<[^>]+>/g, "")
    .trim();
}

function formatTime(val) {
  if (!val) return "";
  if (/^\d{10}$/.test(String(val))) {
    return new Date(Number(val) * 1000).toISOString().slice(0, 10);
  }
  if (/^\d{13}$/.test(String(val))) {
    return new Date(Number(val)).toISOString().slice(0, 10);
  }
  return String(val).slice(0, 16);
}

function extractItems(xml, sourceName, quadrant, lang) {
  const items = [];
  const matches = xml.matchAll(/<item>([\s\S]*?)<\/item>/gi);
  for (const m of matches) {
    const block = m[1];
    const rawTitle = (block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || "").trim();
    const rawLink = (block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || "").trim();
    const pubDate = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || "").trim();
    const title = decodeEntities(rawTitle);
    const link = decodeEntities(rawLink);
    if (!title || !link) continue;

    items.push({
      id: Buffer.from(link).toString("base64").replace(/[^a-zA-Z0-9]/g, "").slice(0, 16),
      source: sourceName,
      quadrant,
      lang,
      title,
      link,
      pubDate,
      updatedAt: new Date().toISOString()
    });
  }
  return items.slice(0, 10);
}

async function fetchMeituanActivities(apiKey) {
  if (!apiKey) {
    console.log("[好单库美团] 未配置 HAODANKU_APIKEY，跳过");
    return [];
  }

  const endpoints = [
    `https://v3.api.haodanku.com/meituan_activity_list?apikey=${encodeURIComponent(apiKey)}&back=50`,
    `http://v3.api.haodanku.com/meituan_activity_list?apikey=${encodeURIComponent(apiKey)}&back=50`
  ];

  let json = null;
  for (const url of endpoints) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0" },
        signal: AbortSignal.timeout(12000)
      });
      console.log(`[好单库美团] HTTP ${res.status}`);
      if (!res.ok) continue;
      json = await res.json();
      if (Number(json?.code) === 200) break;
      console.log(`[好单库美团] code=${json?.code}, msg=${json?.msg || ""}`);
    } catch (err) {
      console.log("[好单库美团] 请求异常:", err.message);
    }
  }

  if (!json || Number(json.code) !== 200) return [];

  const rawList = Array.isArray(json.data)
    ? json.data
    : Array.isArray(json.data?.list)
      ? json.data.list
      : Array.isArray(json.data?.data)
        ? json.data.data
        : [];

  const travelRegex = /酒店|民宿|门票|景区|景点|旅游|度假|机票|出行|周边游|乐园|温泉|滑雪|酒旅|跟团/;

  const mapped = rawList
    .map((act) => {
      const name = decodeEntities(act.activity_name || act.title || "");
      const desc = decodeEntities(act.activity_desc_private || "");
      const actId = act.activity_id || "";
      if (!name) return null;

      const isTravel = travelRegex.test(`${name} ${desc}`);
      const start = formatTime(act.start_time);
      const end = formatTime(act.end_time);
      const timeRange = start || end ? `活动期：${start || "即日起"} ~ ${end || "长期"}` : "实时进行中";

      return {
        priority: isTravel ? 0 : 1,
        item: {
          id: "mt_" + (actId || Math.random().toString(36).slice(2, 10)),
          source: isTravel ? "好单库·美团酒旅高佣" : "好单库·美团本地生活",
          quadrant: /出境|境外|国际|日韩|泰国|港澳/.test(name) ? "国内→出境游" : "国内→国内游",
          lang: "ZH",
          title: `${actId ? `[活动ID:${actId}] ` : ""}${name}${desc ? `｜${desc.slice(0, 60)}` : ""}`,
          link: "https://www.haodanku.com/openapi/activity",
          pubDate: timeRange,
          updatedAt: new Date().toISOString()
        }
      };
    })
    .filter(Boolean);

  // 酒店、门票、旅游类活动自动排在最前面
  mapped.sort((a, b) => a.priority - b.priority);
  console.log(`[好单库美团] 成功拉取 ${mapped.length} 条活动`);
  return mapped.slice(0, 25).map((x) => x.item);
}

async function main() {
  const all = [];

  // 1. 优先拉取带佣金的好单库美团活动，置顶展示
  const meituanItems = await fetchMeituanActivities(process.env.HAODANKU_APIKEY || "");
  all.push(...meituanItems);

  // 2. 拉取海内外四大象限特价源
  for (const f of FEEDS) {
    try {
      const res = await fetch(f.url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
          "Accept": "application/rss+xml, application/xml, text/xml, */*"
        },
        signal: AbortSignal.timeout(12000)
      });
      console.log(`[${f.name}] HTTP ${res.status}`);
      if (!res.ok) continue;
      const xml = await res.text();
      const parsed = extractItems(xml, f.name, f.quadrant, f.lang);
      console.log(`[${f.name}] parsed ${parsed.length} items`);
      all.push(...parsed);
    } catch (err) {
      console.log(`[${f.name}] failed:`, err.message);
    }
  }

  const seen = new Set();
  const deduped = [];
  for (const item of all) {
    const key = item.title.toLowerCase().slice(0, 42);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }

  const outDir = path.resolve("data");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, "deals.json"),
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        count: deduped.length,
        items: deduped
      },
      null,
      2
    )
  );
  console.log(`Total saved: ${deduped.length}`);
}

main();
