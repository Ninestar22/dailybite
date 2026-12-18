// Builds locations.json: where every store of the chains on the roster is, so the homepage can show
// "0.7 mi" without asking a public map server (2026-12-15: all four public OpenStreetMap lookup servers
// were down at once, for the second time since 2026-11-16, and no visitor saw a distance).
//
// Source: All The Places (alltheplaces.xyz), an open, CC0 dataset built weekly from the chains' own store
// locators. One file per chain. Run by hand every month or two:   node scripts/build-locations.mjs
// The daily refresh does NOT run this; store addresses change slowly and the file is committed.
//
// Output format (small on purpose; fetched only when a visitor asks for distances):
//   { v: 1, built: "YYYY-MM-DD", run: "<dataset run id>", b: { "<brand key>": { h: [hours strings], p: [lat*1000, lon*1000, hoursIndex, ...] } } }
// Brand keys are normBrand() of the short brand name ("nandos", "tropicalsmoothie"); the page matches a
// card's brand to the longest key it starts with. hoursIndex -1 means no hours known.
import fs from "node:fs";

const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");
// spider -> brand key. A spider with "*" keys each store by its own brand tag (one company, many banners),
// kept only when the tag is in the allow-list.
const SPIDERS = {
  sweetgreen_us: "sweetgreen", cava_us: "cava", chipotle: "chipotle", chick_fil_a: "chickfila", panera_bread_us: "panera",
  potbelly_sandwich_shop: "potbelly", nandos_us: "nandos", moes_southwest_grill: "moes", jersey_mikes_us: "jerseymikes",
  noodles_and_company_us: "noodles", just_salad_us: "justsalad", qdoba: "qdoba", naf_naf_grill_us: "nafnaf",
  smoothie_king_ky_us_tt: "smoothieking", tropical_smoothie_cafe_us: "tropicalsmoothie", jamba_juice: "jamba",
  el_pollo_loco: "elpolloloco", shahs_halal_food_us: "shahshalal", yoshinoya_us: "yoshinoya", tijuana_flats: "tijuanaflats",
  publix_us: "publix", pollo_tropical_us: "pollotropical", rubios_us: "rubios", waba_grill_us: "wabagrill",
  panda_express: "pandaexpress", teriyaki_madness_us: "teriyakimadness", honeygrow_us: "honeygrow", playa_bowls_us: "playabowls",
  nekter_juice_bar_us: "nekter", jasons_deli: "jasonsdeli", mcalisters_deli: "mcalisters", tazikis_us: "tazikis",
  saladworks_us: "saladworks", cafe_zupas_us: "cafezupas", clean_juice_us: "cleanjuice", schlotzskys: "schlotzskys",
  jimmy_johns_us: "jimmyjohns", modern_market_us: "modernmarket", corner_bakery_cafe_us: "cornerbakery", freebirds_us: "freebirds",
  pancheros_us: "pancheros", hot_head_burritos_us: "hotheadburritos", fuzzys_taco_shop_us: "fuzzystacoshop", clean_eatz_us: "cleaneatz", vitality_bowls_us: "vitalitybowls",
  pressed_us: "pressed", garbanzo_us: "garbanzo",
  // grocery
  sprouts_farmers_market: "sprouts", safeway: "*", albertsons: "*", kroger_us: "*", food_lion_us: "foodlion", lowes_foods: "lowesfoods",
  wegmans_us: "wegmans", h_e_b_us: "heb", hy_vee_us: "hyvee", meijer_us: "meijer", giant_eagle_us: "gianteagle",
  giant_food_us: "giantfood", whole_foods: "wholefoods", winn_dixie_us: "winndixie", shoprite_us: "shoprite",
  stop_and_shop_us: "stopshop", hannaford: "hannaford", dierbergs: "dierbergs", raleys_us: "raleys",
  lunds_and_byerlys: "lundsbyerlys", heinens_us: "heinens", rouses_us: "rouses", fresh_market_us: "thefreshmarket",
  fresh_thyme_us: "freshthyme", trader_joes_us: "traderjoes",
};
const BANNERS = new Set(["safeway", "albertsons", "vons", "jewelosco", "acmemarkets", "acme", "shaws", "tomthumb", "randalls", "pavilions",
  "kroger", "fredmeyer", "ralphs", "frys", "frysfood", "kingsoopers", "smiths", "smithsfooddrug", "qfc", "harristeeter", "picknsave", "metromarket", "marianos", "dillons", "citymarket", "foodsco", "food4less", "bakers", "gerbes", "payless", "jaycfoodstores", "jayc"]);
const BANNER_KEY = { acme: "acmemarkets", frysfood: "frys", smithsfooddrug: "smiths", jaycfoodstores: "jayc" };
// Small local restaurants near Reston that carry cards: one address each, looked up once (2026-12-15).
const MANUAL = {
  kusshi: [[38.9578, -77.3575]], kumosushi: [[38.9492, -77.3958]], nanthai: [[38.9572, -77.4005]],
  ochathaikitchen: [[38.8692, -77.4470]], supremethaibistro: [[38.8956, -77.4285]],
  kizunasushiramen: [[38.9156, -77.2270]], passionfin: [[38.8786, -77.2281]], kabobibythehelmand: [[38.9581, -77.4164]],
  myhomethaibistro: [[38.9487, -77.3559]], masti: [[38.9579, -77.3567]], chaophraya: [[38.9499, -77.4092]],
  thaibasil: [[38.9004, -77.4493]], sweetginger: [[38.9067, -77.2578]], yidoramen: [[38.9277, -77.2415]],
};

const get = async (url, tries = 3) => {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(url, { headers: { "user-agent": "store-locations-build/1.0" } }); if (r.status === 404) return null; if (r.ok) return await r.text(); }
    catch (e) { /* retry */ }
    await new Promise(r => setTimeout(r, 1500 * (i + 1)));
  }
  return null;
};
const history = JSON.parse(await get("https://data.alltheplaces.xyz/runs/history.json"));
const runs = history.slice(-6).map(r => r.run_id).reverse(); // newest first; an empty spider falls back to an older run
const inUS = (lat, lon) => lat > 17 && lat < 72 && lon > -180 && lon < -64;
const out = {}, report = [];
const put = (key, lat, lon, hours) => {
  const b = (out[key] ??= { h: [], p: [], _seen: new Map(), _hi: new Map() });
  const id = Math.round(lat * 1000) + "," + Math.round(lon * 1000);
  let hi = -1;
  if (hours && hours.length <= 120) { if (!b._hi.has(hours)) { b._hi.set(hours, b.h.length); b.h.push(hours); } hi = b._hi.get(hours); }
  if (b._seen.has(id)) { const at = b._seen.get(id); if (b.p[at + 2] === -1 && hi !== -1) b.p[at + 2] = hi; return; }
  b._seen.set(id, b.p.length);
  b.p.push(Math.round(lat * 1000), Math.round(lon * 1000), hi);
};
for (const [spider, key] of Object.entries(SPIDERS)) {
  let used = null, n = 0;
  for (const run of runs) {
    const txt = await get(`https://alltheplaces-data.openaddresses.io/runs/${run}/output/${spider}.geojson`);
    if (!txt) continue;
    let j; try { j = JSON.parse(txt); } catch (e) { continue; }
    const feats = (j.features || []).filter(f => f.geometry && f.geometry.type === "Point");
    if (!feats.length) continue;
    // A grocery spider also lists the pharmacy and fuel counters inside each store, with their own hours.
    const main = feats.filter(f => !/pharmacy|fuel|clinic/.test((f.properties.amenity || "") + (f.properties.healthcare || "")) );
    for (const f of (main.length ? main : feats)) {
      const [lon, lat] = f.geometry.coordinates;
      if (!inUS(lat, lon)) continue;
      let k = key;
      if (key === "*") { k = norm(f.properties.brand || f.properties.name || ""); k = BANNER_KEY[k] || k; if (!BANNERS.has(k)) continue; }
      put(k, lat, lon, main.length ? (f.properties.opening_hours || "") : "");
      n++;
    }
    used = run; break;
  }
  report.push(`${spider.padEnd(28)} ${String(n).padStart(5)}  ${used || "NO DATA in the last 6 runs"}`);
}
for (const [key, pts] of Object.entries(MANUAL)) for (const [lat, lon] of pts) put(key, lat, lon, "");
const b = {};
for (const k of Object.keys(out).sort()) if (out[k].p.length) b[k] = { h: out[k].h, p: out[k].p };
const file = { v: 1, built: new Date().toISOString().slice(0, 10), run: runs[0], b };
fs.writeFileSync(new URL("../locations.json", import.meta.url), JSON.stringify(file));
console.log(report.join("\n"));
console.log(`\n${Object.keys(b).length} brands, ${Object.values(b).reduce((s, x) => s + x.p.length / 3, 0)} stores, ${(JSON.stringify(file).length / 1024).toFixed(0)} KB`);
