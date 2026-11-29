import fs from "node:fs";
import path from "node:path";

const FEEDS = [
  // 1. 国内 → 国内游（高星酒店房券、国内机票门票特惠）
  {
    name: "国内酒店房券/特价快讯",
    url: "https://news.google.com/rss/search?q=%E9%85%92%E5%BA%97+%E6%88%BF%E5%88%B8+OR+%E7%89%B9%E4%BB%B7%E6%9C%BA%E7%A5%A8+OR+%E6%99%AF%E5%8C%BA+%E9%97%A8%E7%A5%A8+%E4%BC%98%E6%83%A0+when:7d&hl=zh-CN&gl=CN&ceid=CN:zh-Hans",
    quadrant: "国内→国内游",
    lang: "ZH"
  },
  // 2. 国内 → 出境游（国际机票促销、出境免签与特惠）
  {
    name: "出境特价机票/签证快讯",
    url: "https://news.google.com/rss/search?q=%E5%87%BA%E5%A2%83%E6%B8%B8+%E6%9C%BA%E7%A5%A8+%E4%BF%83%E9%94%80+OR+%E5%9B%BD%E9%99%85%E6%9C%BA%E7%A5%A8+%E7%89%B9%E4%BB%B7+when:7d&hl=zh-CN&gl=CN&ceid=CN:zh-Hans",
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
  // 4. 海外 → 全球游（绕过防火墙抓取 Secret Flying + 全球神价）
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
  return str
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
  return items.slice(0, 12);
}

async function fetchHaodanku(apiKey) {
  if (!apiKey) return [];
  const results = [];
  try {
    const url = `https://v2.api.haodanku.com/get_activity_data/apikey/${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
    if (res.ok) {
      const json = await res.json();
      const list = Array.isArray(json.data) ? json.data : [];
      for (const act of list.slice(0, 25)) {
        const title = act.activity_name || act.title || "";
        const link = act.activity_url || act.url || "";
        if (!title) continue;
        if (/火车票|高铁票/.test(title) && !/酒店|门票|度假|房券/.test(title)) continue;
        results.push({
          id: "hdk_" + (act.activity_id || Math.random().toString(36).slice(2, 10)),
          source: "好单库活动池",
          quadrant: /出境|境外|国际|日韩|泰国|新加坡|港澳/.test(title) ? "国内→出境游" : "国内→国内游",
          lang: "ZH",
          title,
          link: link || "https://www.haodanku.com/openapi/activity",
          pubDate: act.start_time || new Date().toISOString(),
          updatedAt: new Date().toISOString()
        });
      }
    }
  } catch (err) {
    console.log("Haodanku error:", err.message);
  }
  return results;
}

async function main() {
  const all = [];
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

  const hdkItems = await fetchHaodanku(process.env.HAODANKU_APIKEY || "");
  all.push(...hdkItems);

  const seen = new Set();
  const deduped = [];
  for (const item of all) {
    const key = item.title.toLowerCase().slice(0, 40);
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
