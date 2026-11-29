import fs from "node:fs";
import path from "node:path";

const FEEDS = [
  {
    name: "FlyerTalk 两舱特价",
    url: "https://www.flyertalk.com/forum/external.php?type=RSS2&forumids=740",
    quadrant: "出境/全球游",
    lang: "EN"
  },
  {
    name: "Secret Flying 全球特价",
    url: "https://www.secretflying.com/feed/",
    quadrant: "出境/全球游",
    lang: "EN"
  }
];

function decodeEntities(str) {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function extractItems(xml, sourceName, quadrant, lang) {
  const items = [];
  const matches = xml.matchAll(/<item>([\s\S]*?)<\/item>/gi);
  for (const m of matches) {
    const block = m[1];
    const rawTitle = (block.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i)?.[1] || "").trim();
    const link = (block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || "").trim();
    const pubDate = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || "").trim();
    const title = decodeEntities(rawTitle);
    if (!title || !link) continue;

    let finalQuadrant = quadrant;
    if (/china|beijing|shanghai|hong kong|guangzhou|shenzhen|chengdu/i.test(title)) {
      finalQuadrant = "入境/出境热点";
    }

    items.push({
      id: Buffer.from(link).toString("base64").replace(/[^a-zA-Z0-9]/g, "").slice(0, 16),
      source: sourceName,
      quadrant: finalQuadrant,
      lang,
      title,
      link,
      pubDate,
      updatedAt: new Date().toISOString()
    });
  }
  return items.slice(0, 30);
}

async function fetchHaodanku(apiKey) {
  if (!apiKey) return [];
  const results = [];
  try {
    const url = `https://v2.api.haodanku.com/get_activity_data/apikey/${encodeURIComponent(apiKey)}`;
    const res = await fetch(url);
    if (res.ok) {
      const json = await res.json();
      const list = Array.isArray(json.data) ? json.data : [];
      for (const act of list.slice(0, 25)) {
        const title = act.activity_name || act.title || "";
        const link = act.activity_url || act.url || "";
        if (!title) continue;
        // 过滤明显纯交通低佣/零佣噪音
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
  } catch (_) {}
  return results;
}

async function main() {
  const all = [];
  for (const f of FEEDS) {
    try {
      const res = await fetch(f.url, { headers: { "User-Agent": "Mozilla/5.0" } });
      if (!res.ok) continue;
      const xml = await res.text();
      all.push(...extractItems(xml, f.name, f.quadrant, f.lang));
    } catch (_) {}
  }

  const hdkItems = await fetchHaodanku(process.env.HAODANKU_APIKEY || "");
  all.push(...hdkItems);

  // 去重
  const seen = new Set();
  const deduped = [];
  for (const item of all) {
    const key = item.title.toLowerCase().slice(0, 48);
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
}

main();
