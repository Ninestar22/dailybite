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
  // Sarku Japan: all 171 stores from the chain's own locator data (sarkujapan.com/locations, 2026-12-20); no open-data file exists.
  sarkujapan: [[40.7665,-73.9328],[47.8289,-122.2746],[28.667,-81.377],[33.7277,-84.7461],[26.2068,-80.2314],[39.0769,-77.0798],[33.4629,-82.0791],[30.2576,-97.8077],[29.542,-95.1487],[26.5357,-80.0957],[27.9311,-82.3256],[38.7731,-77.1846],[41.669,-70.2987],[35.0824,-80.8764],[40.7146,-74.0067],[41.7155,-87.7837],[32.7989,-80.0318],[31.131,-97.7976],[26.1693,-81.7942],[34.0789,-81.157],[41.6907,-91.6029],[26.2398,-80.2519],[30.4749,-87.2076],[42.3559,-71.0605],[28.0169,-82.7329],[38.7833,-76.8978],[35.839,-78.6794],[40.9273,-73.8541],[35.0721,-78.9616],[30.0095,-95.2702],[33.8312,-118.3493],[39.1949,-75.5399],[38.9393,-77.5198],[39.0324,-77.4239],[43.1256,-89.3062],[40.6634,-74.2343],[40.8876,-74.066],[38.8634,-77.0599],[36.8065,-119.7792],[37.9885,-84.5278],[29.5908,-95.6254],[39.9329,-105.1331],[36.646,-87.4526],[29.4503,-98.4456],[34.6733,-98.4088],[39.4132,-76.7724],[44.2691,-88.4703],[31.8175,-106.429],[41.1148,-85.14],[30.4368,-84.2538],[37.4127,-121.8978],[41.4169,-81.91],[40.6632,-73.7193],[36.7805,-76.2281],[39.6319,-86.1197],[35.0346,-85.1583],[36.0678,-80.3007],[34.8493,-82.3336],[37.5381,-122.3018],[40.7125,-73.7831],[29.4691,-98.6218],[41.0705,-74.1395],[40.7035,-73.8006],[34.2874,-83.8373],[47.0942,-122.6159],[40.751,-73.8703],[40.7598,-74.1599],[38.7809,-77.0783],[27.7115,-97.3743],[33.8451,-84.3612],[33.8618,-118.094],[36.8162,-76.0719],[43.6335,-70.3348],[40.142,-88.2441],[29.7807,-95.538],[40.5469,-74.3355],[40.4294,-79.7948],[39.0243,-77.1469],[42.3008,-71.3841],[36.2339,-115.0505],[40.727,-74.0367],[32.8685,-96.7735],[41.8477,-87.8108],[34.0484,-84.2938],[36.7161,-121.6573],[38.954,-94.7181],[41.229,-96.1342],[32.0033,-81.117],[30.1844,-81.7341],[28.4754,-81.4508],[28.3875,-81.4927],[34.2685,-119.2486],[32.2185,-110.8652],[32.5086,-84.9436],[35.5246,-97.5442],[33.923,-84.34],[42.701,-71.437],[38.6434,-77.2962],[40.2905,-74.6816],[40.7349,-73.8688],[41.4256,-81.7351],[40.9076,-74.554],[40.7381,-73.6124],[40.544,-80.0074],[39.309,-76.7512],[38.9658,-76.953],[40.4613,-74.4571],[42.356,-71.613],[38.5065,-90.3309],[40.7403,-73.2468],[42.2221,-71.0237],[35.1511,-80.8313],[41.3087,-81.82],[40.7352,-74.1874],[40.6507,-73.8898],[40.5817,-74.1661],[38.8701,-76.8479],[33.0989,-96.8125],[40.4352,-74.3903],[33.3903,-111.6898],[47.2156,-122.4675],[33.4262,-111.904],[40.8613,-74.0616],[41.6582,-81.3699],[30.1859,-81.5536],[40.66,-74.1083],[40.8641,-73.8268],[39.2156,-76.8612],[42.9568,-71.4317],[34.1847,-118.8888],[32.68,-97.1292],[39.3691,-76.452],[33.5582,-117.6685],[37.6373,-122.4176],[40.5829,-74.6146],[39.0233,-76.9242],[30.164,-95.4552],[40.8236,-73.8373],[39.0938,-76.8562],[39.4043,-76.599],[41.2295,-73.227],[38.843,-77.2723],[37.3264,-121.9446],[35.3379,-119.0338],[44.068,-123.1052],[37.6888,-121.0541],[36.3113,-119.3154],[45.4498,-122.7835],[26.6464,-80.2088],[38.6,-90.447],[28.557,-81.515],[40.656,-73.5872],[35.9245,-84.0384],[43.0582,-89.505],[26.1174,-80.2547],[28.0697,-82.5768],[33.9856,-118.3931],[37.2519,-121.863],[32.654,-117.0655],[47.4579,-122.2573],[39.0358,-77.0551],[42.095,-71.0519],[39.3751,-76.4678],[39.3749,-76.467],[39.0406,-76.9896],[40.7688,-73.836],[40.89,-74.2615],[29.96,-95.5393],[34.0897,-84.2736],[35.2008,-89.7933],[41.8397,-88.0065]],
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
