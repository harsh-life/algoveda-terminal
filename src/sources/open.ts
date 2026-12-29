// Free sources that need no account or key. Each function says where its data came from through its name in DATA.
import fs from "node:fs";
import path from "node:path";
import Parser from "rss-parser";
import { getJson, getText } from "./http.js";
import { decode, type Story } from "../terminal/news.js";

const parser = new Parser();

async function feed(name: string, url: string, seconds = 300) {
  const xml = await getText(name, url, seconds);
  return (await parser.parseString(xml.replace(/^\uFEFF/, "").trimStart())).items ?? [];
}

const web = (link: string | undefined) => (link && /^https?:\/\//i.test(link.trim()) ? link.trim() : "");
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** NSE and SEBI write dates like "28-Dec-2026 22:04:17" or "28 Dec, 2026", in Indian time. */
export function indianDate(s: string | undefined): string {
  const m = /(\d{1,2})[-\s]([A-Za-z]{3})[a-z]*,?[-\s](\d{4})(?:\s+(\d{2}:\d{2}(?::\d{2})?))?/.exec(s ?? "");
  const month = m ? MONTHS.indexOf(m[2].toLowerCase()) + 1 : 0;
  if (!m || !month) return "";
  const at = new Date(`${m[3]}-${String(month).padStart(2, "0")}-${m[1].padStart(2, "0")}T${m[4] ?? "00:00"}+05:30`);
  return Number.isNaN(at.getTime()) ? "" : at.toISOString();
}

const newest = (list: Story[]) => list.sort((a, b) => (a.at < b.at ? 1 : -1));

export async function feedGroup(group: "world" | "official"): Promise<{ items: Story[]; failed: string[] }> {
  const all = (JSON.parse(fs.readFileSync(path.resolve("config/feeds_world.json"), "utf8")) as Record<string, { source: string; url: string }[]>)[group];
  const got = await Promise.allSettled(all.map(async (f) => (await feed(f.source, f.url)).map((i) => ({
    source: f.source, title: decode(i.title?.trim() ?? ""), link: web(i.link), at: i.isoDate ?? indianDate(i.pubDate),
  }))));
  const items = got.flatMap((r) => (r.status === "fulfilled" ? r.value : [])).filter((s) => s.title && s.link);
  const bad = got.find((r) => r.status === "rejected");
  if (bad && got.every((r) => r.status === "rejected")) throw bad.reason;
  return { items: newest(items), failed: all.filter((_, i) => got[i].status === "rejected").map((f) => f.source) };
}

const NSE_RSS = "https://nsearchives.nseindia.com/content/RSS/";

export async function nseFilings(kind: "Online_announcements" | "Board_Meetings" | "Corporate_action" | "Shareholding_Pattern" | "Insider_Trading" | "Sast_Regulation29" | "Financial_Results"): Promise<(Story & { company: string })[]> {
  const items = await feed("nse-filings", `${NSE_RSS}${kind}.xml`);
  return items.map((i) => {
    const company = decode(i.title?.trim() ?? "").replace(/\s+-\s+Ex-Date.*$/s, "");
    const body = decode((i.content ?? i.contentSnippet ?? "").trim()).replace(/\s*\|\s*/g, ". ");
    const exDate = /Ex-Date:\s*(\S+)/.exec(i.title ?? "")?.[1];
    return { source: "NSE", company, title: `${company}: ${exDate ? `ex date ${exDate}. ` : ""}${body}`.slice(0, 300), link: web(i.link), at: indianDate(i.pubDate) || indianDate(exDate) };
  });
}

/** Google's feed is for personal, non commercial reading. */
export async function googleNews(query: string): Promise<Story[]> {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(`${query} when:14d`)}&hl=en-IN&gl=IN&ceid=IN:en`;
  return newest((await feed("google-news", url)).map((i) => {
    const full = decode(i.title?.trim() ?? "");
    const cut = full.lastIndexOf(" - ");
    return { source: cut > 0 ? full.slice(cut + 3) : "Google News", title: cut > 0 ? full.slice(0, cut) : full, link: web(i.link), at: i.isoDate ?? "" };
  }).filter((s) => s.link)).slice(0, 40);
}

export async function gdelt(query: string): Promise<Story[]> {
  const url = `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(`${query} sourcelang:english`)}&mode=artlist&maxrecords=60&sort=datedesc&timespan=3d&format=json`;
  const r = await getText("gdelt", url, 600);
  if (!r.trimStart().startsWith("{")) throw new Error(`gdelt: ${r.slice(0, 120).trim() || "empty answer"}`);
  const list = (JSON.parse(r) as { articles?: { title: string; url: string; domain: string; seendate: string }[] }).articles ?? [];
  return list.map((a) => ({ source: a.domain, title: decode(a.title), link: web(a.url), at: a.seendate.replace(/(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z/, "$1-$2-$3T$4:$5:$6Z") }));
}

export interface Quake { mag: number; place: string; time: number; url: string }
export async function quakes(): Promise<Quake[]> {
  const r = await getJson<{ features: { properties: Quake }[] }>("usgs", "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson", 600);
  return r.features.map((f) => f.properties).filter((q) => q.mag >= 6).sort((a, b) => b.time - a.time).slice(0, 8);
}

/** The website endpoint behind NSE's FII and DII page. Not part of the MCP service, so it may change. */
export const fiiDii = () =>
  getJson<{ category: string; date: string; buyValue: string; sellValue: string; netValue: string }[]>("nse-website", "https://www.nseindia.com/api/fiidiiTradeReact", 900);

export const fxHistory = (days: number) =>
  getJson<{ rates: Record<string, Record<string, number>> }>("frankfurter", `https://api.frankfurter.dev/v1/${new Date(Date.now() - days * 864e5).toISOString().slice(0, 10)}..?base=USD&symbols=INR,EUR,GBP,JPY,CNY,CHF,SGD,AUD`, 3600);

export async function worldBank(indicator: string, countries: string[]) {
  const r = await getJson<[unknown, { countryiso3code: string; date: string; value: number | null }[] | null]>(
    "worldbank", `https://api.worldbank.org/v2/country/${countries.join(";")}/indicator/${indicator}?format=json&mrnev=1&per_page=50`, 86400);
  return r[1] ?? [];
}

export interface Scheme { name: string; plan: string; option: string; nav: number; date: string }
export async function amfiSchemes(): Promise<Scheme[]> {
  const txt = await getText("amfi", "https://portal.amfiindia.com/spages/NAVAll.txt", 6 * 3600);
  return txt.split(/\r?\n/).flatMap((line) => {
    const p = line.split(";");
    const nav = Number(p[6]);
    return p.length >= 8 && Number.isFinite(nav) && nav > 0 ? [{ name: p[3], plan: p[4], option: p[5], nav, date: p[7] }] : [];
  });
}

export interface Coin { symbol: string; name: string; current_price: number; price_change_percentage_24h: number; market_cap: number; total_volume: number }
export const coins = () => getJson<Coin[]>("coingecko", "https://api.coingecko.com/api/v3/coins/markets?vs_currency=inr&order=market_cap_desc&per_page=25", 120);

export interface Chart { price: number; changePct: number; time: number; currency: string; points: { time: number; close: number; volume: number }[] }

/** Yahoo's public chart address. Unofficial and undocumented, so it can stop working without notice. */
export async function yahooChart(symbol: string, range: string, interval: string, seconds = 60): Promise<Chart> {
  const r = await getJson<{ chart: { result?: { meta: { regularMarketPrice: number; regularMarketChangePercent?: number; regularMarketTime: number; chartPreviousClose: number; currency: string }; timestamp?: number[]; indicators: { quote: { close?: (number | null)[]; volume?: (number | null)[] }[] } }[] } }>(
    "yahoo", `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}`, seconds);
  const x = r.chart.result?.[0];
  if (!x) throw new Error(`yahoo: nothing for ${symbol}`);
  const q = x.indicators.quote[0] ?? {};
  const points = (x.timestamp ?? []).flatMap((time, i) => (q.close?.[i] != null ? [{ time, close: q.close[i]!, volume: q.volume?.[i] ?? 0 }] : []));
  const price = x.meta.regularMarketPrice;
  // chartPreviousClose is the close before the whole range, so it is only the previous day on a one day chart
  const previous = range === "1d" ? x.meta.chartPreviousClose : (points.at(-2)?.close ?? NaN);
  return { price, changePct: x.meta.regularMarketChangePercent ?? (price / previous - 1) * 100, time: x.meta.regularMarketTime, currency: x.meta.currency, points };
}

export interface YieldDay { date: string; yields: Record<string, number> }

/** US Treasury's own daily par yield curve, newest first. */
export async function treasuryYields(): Promise<{ maturities: string[]; days: YieldDay[] }> {
  const year = new Date().getFullYear();
  const load = (y: number) => getText("us-treasury", `https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/${y}/all?type=daily_treasury_yield_curve&field_tdr_date_value=${y}&page&_format=csv`, 3600);
  const parse = (csv: string) => {
    const [head, ...lines] = csv.trim().split(/\r?\n/).map((l) => l.split(",").map((c) => c.replace(/"/g, "")));
    const maturities = head.slice(1);
    const days = lines.map((l) => {
      const [m, d, y] = l[0].split("/");
      return { date: `${y}-${m}-${d}`, yields: Object.fromEntries(maturities.map((k, i) => [k, l[i + 1] ? Number(l[i + 1]) : NaN])) };
    });
    return { maturities, days };
  };
  const now = parse(await load(year));
  if (now.days.length >= 30) return now;
  const before = parse(await load(year - 1)); // early January: the new file is still short
  return { maturities: now.maturities, days: [...now.days, ...before.days] };
}

/** One series from the St. Louis Fed, through the CSV address its charts use. No key. */
export async function fred(id: string, days: number): Promise<{ t: string; v: number }[]> {
  const from = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
  const csv = await getText("fred", `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=${from}`, 3600);
  if (!csv.startsWith("observation_date")) throw new Error(`fred: no series ${id}`);
  return csv.trim().split(/\r?\n/).slice(1).flatMap((l) => { const [t, v] = l.split(","); return v && v !== "." && Number.isFinite(Number(v)) ? [{ t, v: Number(v) }] : []; });
}

/** The newest weekly Commitments of Traders row for one contract. */
export async function cftc(code: string): Promise<Record<string, string>> {
  const r = await getJson<Record<string, string>[]>("cftc", `https://publicreporting.cftc.gov/resource/6dca-aqww.json?$limit=1&$order=report_date_as_yyyy_mm_dd%20DESC&cftc_contract_market_code=${code}`, 6 * 3600);
  if (!r[0]) throw new Error(`cftc: nothing for contract ${code}`);
  return r[0];
}

export async function imf(indicator: string, countries: string[], years: string[]): Promise<Record<string, Record<string, number>>> {
  const r = await getJson<{ values?: Record<string, Record<string, Record<string, number>>> }>("imf", `https://www.imf.org/external/datamapper/api/v1/${indicator}/${countries.join("/")}?periods=${years.join(",")}`, 86400);
  if (!r.values?.[indicator]) throw new Error(`imf: no figures for ${indicator}`);
  return r.values[indicator];
}

/** Disasters the UN and EU alert system rates above green. */
export async function disasters(): Promise<Story[]> {
  return (await feed("gdacs", "https://www.gdacs.org/xml/rss.xml", 900))
    .filter((i) => /^(orange|red)/i.test(i.title ?? ""))
    .map((i) => ({ source: "GDACS", title: decode(i.title!.trim()), link: web(i.link), at: i.isoDate ?? "" }))
    .slice(0, 10);
}

export const fearGreed = () => getJson<{ data: { value: string; value_classification: string }[] }>("alternative.me", "https://api.alternative.me/fng/?limit=1", 3600);

export interface Odds { event: string; outcome: string; odds: number; week: number; volume: number }

/** The busiest open questions under one Polymarket topic, with the price of "Yes" read as a chance. */
export async function predictionMarkets(tag: string): Promise<Odds[]> {
  const list = await getJson<{ title: string; volume24hr?: number; markets?: { question: string; groupItemTitle?: string; outcomePrices?: string; oneWeekPriceChange?: number; closed?: boolean }[] }[]>(
    "polymarket", `https://gamma-api.polymarket.com/events?closed=false&order=volume24hr&ascending=false&limit=8&tag_slug=${encodeURIComponent(tag)}`, 600);
  return list.flatMap((e) => {
    const open = (e.markets ?? []).flatMap((m) => {
      const yes = m.outcomePrices ? Number((JSON.parse(m.outcomePrices) as string[])[0]) : NaN;
      return !m.closed && yes > 0 && yes < 1 ? [{ event: e.title, outcome: m.groupItemTitle || "Yes", odds: yes * 100, week: (m.oneWeekPriceChange ?? NaN) * 100, volume: e.volume24hr ?? 0 }] : [];
    });
    return open.sort((a, b) => b.odds - a.odds).slice(0, 3); // the likeliest answers of each question
  });
}

/** Rain in millimetres at each point: the past 30 days and the coming 7. */
export async function rainfall(points: [number, number][]): Promise<{ past: number; ahead: number }[]> {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${points.map((p) => p[0]).join(",")}&longitude=${points.map((p) => p[1]).join(",")}&daily=precipitation_sum&past_days=30&forecast_days=7&timezone=Asia%2FKolkata`;
  type Place = { daily: { precipitation_sum: (number | null)[] } };
  const r = await getJson<Place | Place[]>("open-meteo", url, 3600);
  const total = (v: (number | null)[]) => v.reduce<number>((a, b) => a + (b ?? 0), 0);
  return (Array.isArray(r) ? r : [r]).map((p) => ({ past: total(p.daily.precipitation_sum.slice(0, 30)), ahead: total(p.daily.precipitation_sum.slice(30)) }));
}

/** Yahoo's headline feed for one listed share. */
export async function yahooNews(symbol: string): Promise<Story[]> {
  return (await feed("yahoo-news", `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encodeURIComponent(symbol)}&region=IN&lang=en-IN`))
    .map((i) => ({ source: "Yahoo Finance", title: decode(i.title?.trim() ?? ""), link: web(i.link), at: i.isoDate ?? "" }))
    .filter((s) => s.title && s.link);
}
