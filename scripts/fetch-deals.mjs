import fs from "node:fs";
import path from "node:path";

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

// 1. 国内直出返佣：好单库美团活动列表（自带页面状态诊断）
async function fetchMeituanActivities(apiKey) {
  if (!apiKey || !apiKey.trim()) {
    return { items: [], status: "美团API未检测到密钥(请检查Secrets名是否为HAODANKU_APIKEY)" };
  }

  const key = apiKey.trim();
  const endpoints = [
    `https://v3.api.haodanku.com/meituan_activity_list?apikey=${encodeURIComponent(key)}&min_id=1&back=50`,
    `http://v3.api.haodanku.com/meituan_activity_list?apikey=${encodeURIComponent(key)}&min_id=1&back=50`,
    `https://v3.api.haodanku.com/meituan_activity_list?apikey=${encodeURIComponent(key)}&back=50`
  ];

  let json = null;
  let lastError = "无响应";

  for (const url of endpoints) {
    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
          "Accept": "application/json, text/plain, */*"
        },
        signal: AbortSignal.timeout(15000)
      });
      const text = await res.text();
      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
        continue;
      }
      try {
        const parsed = JSON.parse(text);
        if (Number(parsed?.code) === 200 || Number(parsed?.code) === 1) {
          json = parsed;
          break;
        }
        lastError = `code=${parsed?.code}, msg=${parsed?.msg || parsed?.message || "未知"}`;
      } catch {
        lastError = `返回非JSON(${text.slice(0, 40)})`;
      }
    } catch (err) {
      lastError = err.message || "网络超时";
    }
  }

  if (!json) {
    return { items: [], status: `美团API未拉通(${lastError})` };
  }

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
          source: isTravel ? "好单库·美团酒旅(直出返佣)" : "好单库·美团活动(直出返佣)",
          quadrant: /出境|境外|国际|日韩|泰国|港澳/.test(name) ? "国内→出境游" : "国内→国内游",
          lang: "ZH",
          title: `${actId ? `[活动ID:${actId}] ` : ""}${name}${desc ? `｜${desc.slice(0,
