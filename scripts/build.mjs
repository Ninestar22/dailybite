// scripts/build.mjs
// Builds the site from deals.json:
//   1. Injects the deals array into index.html (between DEALS:START/END markers)
//   2. Generates a static, crawlable page per chain (<slug>.html, served at /<slug>)
//   3. Generates sitemap.xml
// No network, no key needed. Run: node scripts/build.mjs
import { readFileSync, writeFileSync, existsSync, unlinkSync } from "node:fs";
import { createHash } from "node:crypto";
import { assignDealIds } from "./deal-id.mjs";
import { bestDealUrl } from "./deal-pages.mjs";
import { EXTRA_EXPLAINERS } from "./explainers-extra.mjs";
import { hoursFor, clock } from "./store-hours.mjs";
import { loadMeals, mealRow, money } from "./meals.mjs";
import { EVERGREEN as INJECTED_DEALS } from "./injected-deals.mjs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

// Shows a timed card only during its hours (owner, 2026-12-10: lunch deals must not show after lunch; 2026-12-21: nor before
// lunch starts, "it is breakfast time and there is a bunch of lunch deals"). Cards carry data-starts and data-ends (see
// starts_at_local and ends_at_local below); this runs on every page that shows cards. The homepage does the same in index.html.
const ENDS_SCRIPT = String.raw`<script>(function(){function p(x){return String(x).padStart(2,'0')}function mark(el,wait){el.style.display=wait?'none':'';if(wait)el.setAttribute('data-wait','1');else el.removeAttribute('data-wait');}function run(){var n=new Date(),now=n.getFullYear()+'-'+p(n.getMonth()+1)+'-'+p(n.getDate())+'T'+p(n.getHours())+':'+p(n.getMinutes());document.querySelectorAll('.offer[data-ends],.offer[data-starts]').forEach(function(o){var e=o.getAttribute('data-ends'),s=o.getAttribute('data-starts');if(e&&now>=e){var c=o.closest('.card');o.remove();if(c&&!c.querySelector('.offer')){var g=c.parentElement;c.remove();if(g&&g.classList.contains('grid')&&!g.children.length){var h=g.previousElementSibling;if(h&&(h.tagName==='H2'||h.tagName==='H3'))h.remove();g.remove();}}return;}if(s)mark(o,now<s);});document.querySelectorAll('.card').forEach(function(c){if(c.querySelector('.offer[data-starts]'))mark(c,!c.querySelector('.offer:not([data-wait])'));});document.querySelectorAll('.grid').forEach(function(g){if(!g.querySelector('.offer[data-starts]'))return;var w=!g.querySelector('.card:not([data-wait])'),h=g.previousElementSibling;mark(g,w);if(h&&(h.tagName==='H2'||h.tagName==='H3'))mark(h,w);});}run();setInterval(run,60000);})();</script>`;

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = "https://dailybitedeals.com";

// Fixed roster so chain-page URLs never disappear (good for SEO).
// banned: true = chain is excluded by the healthy whitelist and is NEVER refreshed;
// its page stays live as an honest "why we don't list this" page (authenticity
// decision, Jacob, 2026-08-26) but it is dropped from site navigation.
const CHAINS = [
  { slug: "mcdonalds-deals",   name: "McDonald's", banned: true },
  { slug: "taco-bell-deals",   name: "Taco Bell", banned: true },
  { slug: "wendys-deals",      name: "Wendy's", banned: true },
  { slug: "burger-king-deals", name: "Burger King", banned: true },
  { slug: "chipotle-deals",    name: "Chipotle" },
  { slug: "chick-fil-a-deals", name: "Chick-fil-A" },
  { slug: "starbucks-deals",   name: "Starbucks" },
  { slug: "panera-deals",      name: "Panera" },
  { slug: "pizza-hut-deals",   name: "Pizza Hut", banned: true },
  { slug: "popeyes-deals",     name: "Popeyes", banned: true },
  { slug: "dunkin-deals",      name: "Dunkin'", banned: true },
  { slug: "sonic-deals",       name: "Sonic", banned: true },
  { slug: "arbys-deals",       name: "Arby's", banned: true },
  { slug: "kfc-deals",         name: "KFC", banned: true },
  { slug: "dominos-deals",     name: "Domino's", banned: true },
  { slug: "subway-deals",      name: "Subway" },
  { slug: "sweetgreen-deals",  name: "Sweetgreen" },
  { slug: "potbelly-deals",  name: "Potbelly" },
  { slug: "noodles-and-company-deals",  name: "Noodles & Company" },
  { slug: "chilis-deals",  name: "Chili’s", banned: true },     // removed 2026-09-07 (healthy-only roster)
  { slug: "five-guys-deals",  name: "Five Guys", banned: true }, // removed 2026-09-07 (healthy-only roster)
  { slug: "cava-deals",        name: "CAVA" },
  { slug: "smoothie-king-deals", name: "Smoothie King" },
  { slug: "tropical-smoothie-deals", name: "Tropical Smoothie" },
  { slug: "jamba-deals",       name: "Jamba" },
  { slug: "salad-and-go-deals", name: "Salad and Go", banned: true }, // closed all stores 2026-08-05 (Chapter 11); page redirects home
  { slug: "el-pollo-loco-deals", name: "El Pollo Loco" },
  { slug: "halal-guys-deals",  name: "The Halal Guys" },
  // DC-area additions (owner, 2026-10-12): the first roster chains chosen for Reston, VA coverage.
  { slug: "nandos-deals",      name: "Nando's PERi-PERi", note: "Nando's flame-grilled PERi-PERi chicken (DC, MD, VA, IL, TX & GA). Offers come through the free PERi-Perks rewards app and email; DailyBite checks them every morning and lists any that every member can claim." },
  { slug: "district-taco-deals", name: "District Taco", note: "District Taco's Yucatan-style tacos and bowls (DC, MD, VA, PA, NJ, NY & FL). Offers come through the free District Taco rewards app and email; DailyBite checks them every morning." },
  // Added 2026-10-28 (owner): two more chains with stores around Reston, VA.
  { slug: "pollo-campero-deals", name: "Pollo Campero", note: "Pollo Campero's citrus-marinated Guatemalan chicken, grilled or fried, with rice, beans and plantains (20 states & DC (CA, TX, FL, NY, NJ, MD, VA, GA, MA, PA, NC, SC, TN, IL, LA, OK, AR, MN, NV & RI)). Promos run through the free Campero Rewards app and the chain's own site; DailyBite checks them every morning and lists any that every member can claim." },
  { slug: "jersey-mikes-deals", name: "Jersey Mike's", note: "Jersey Mike's subs (National, about 3,000 stores). Offers come through the free MyMike's account, by email and text, and on jerseymikes.com; DailyBite lists the ones every member can claim, never birthday or welcome rewards." },
  { slug: "nazs-halal-deals",  name: "Naz's Halal Food" },
  { slug: "shahs-halal-deals", name: "Shah's Halal Food" },
  { slug: "tijuana-flats-deals", name: "Tijuana Flats", note: "Tijuana Flats runs Taco Tuesdaze (2 tacos, chips and a drink, about $7.99) and Throwback Thursdaze (burrito or bowl, chips and a drink, about $8.99) at participating FL & Southeast locations: each appears below on its day." },
  { slug: "papa-johns-deals",  name: "Papa John's", banned: true },
  { slug: "einstein-bros-deals", name: "Einstein Bros.", banned: true },
  { slug: "jack-in-the-box-deals", name: "Jack in the Box", banned: true },
  { slug: "whataburger-deals",  name: "Whataburger", banned: true },
  { slug: "del-taco-deals",     name: "Del Taco", banned: true },
  { slug: "ihop-deals",         name: "IHOP", banned: true },
  { slug: "dennys-deals",       name: "Denny's", banned: true },
  { slug: "insomnia-cookies-deals", name: "Insomnia Cookies", banned: true },
  { slug: "wingstop-deals",     name: "Wingstop", banned: true },    // removed 2026-09-07 (healthy-only roster)
  { slug: "qdoba-deals",        name: "Qdoba" },
  { slug: "just-salad-deals",   name: "Just Salad" },
  { slug: "naf-naf-grill-deals", name: "Naf Naf Grill" },
  { slug: "krispy-kreme-deals", name: "Krispy Kreme", banned: true },
  { slug: "kura-sushi-deals",   name: "Kura Sushi" },
  { slug: "pokeworks-deals",    name: "Pokeworks" },
  { slug: "sarku-japan-deals",  name: "Sarku Japan" },
  { slug: "shake-shack-deals",  name: "Shake Shack", banned: true }, // removed 2026-09-07 (healthy-only roster)
  { slug: "safeway-deals",      name: "Safeway", note: "Safeway's standing deal is $5 Friday: every Friday the lineup includes fresh sushi rolls for $5 (regularly $8 to $10) plus other prepared foods like an 8-piece chicken bag. The lineup posts Wednesdays in the weekly ad and varies by division: in November 2026 the sushi was in the Northern California ad but not in the DC-area ad. A free Safeway for U account is needed for the member price. It appears below on Fridays where it is confirmed." },
  { slug: "harris-teeter-deals", name: "Harris Teeter", note: "Harris Teeter's standing deal is $6 Sushi Friday: select Zenshi rolls (California, Vegetable, Spicy Tuna and Spicy Salmon) are $6 every Friday, regularly about $9.49 to $10.49, in store while supplies last. Seen in store on October 2, 2026. It appears below every Friday." },
  { slug: "kroger-deals",       name: "Kroger", note: "Kroger-family stores (Kroger, Fred Meyer, Fry's, King Soopers, Smith's, QFC, Ralphs) run a Wednesday Only sushi promo at their Snowfox and Zenshi counters: select rolls, spicy tuna and Philly included, at a flat promo price of $6 (up from $5 in 2025). It appears below every Wednesday." },
  { slug: "sprouts-deals",      name: "Sprouts", note: "Sprouts runs Sushi Wednesday in most markets: select rolls from the in-store sushi case for $5 every Wednesday according to Sprouts' own site ($6 at the Herndon, Virginia store when checked in October 2026), no coupon or app needed. It appears below every Wednesday, alongside any other verified Sprouts deli deal." },
  { slug: "publix-deals",       name: "Publix", note: "Publix's standing deal is $5 Sushi Wednesday: select fresh-made rolls (spicy tuna, California, spicy shrimp and more) for $5 at stores with a sushi counter across FL & the Southeast, no coupon or app needed. It appears below every Wednesday." },
  { slug: "heb-deals",          name: "H-E-B", note: "H-E-B's Sushiya counters sell select rolls for $7 on Wednesdays in Texas, with no coupon or app. It only saves money on rolls that normally cost $8 or more." },
  { slug: "hy-vee-deals",       name: "Hy-Vee", note: "On Wednesdays, Hy-Vee's Daily Dining Deals ad lists Nori Sushi as buy one, get one free (limit 4, through January 3, 2027). Each store posts its own ad, so check yours on hy-vee.com. It appears below every Wednesday." },
  { slug: "shoprite-deals",     name: "ShopRite", note: "Participating ShopRite stores run $5.99 Sushi Wednesday: select fresh rolls for $5.99 (regularly $8 to $10), in store only. It appears below every Wednesday." },
  { slug: "meijer-deals",       name: "Meijer", note: "Participating Meijer stores run Sushi Wednesday: select fresh rolls for $5.99 (recently $5). It appears below every Wednesday when verified." },
  // Added 2026-10-16 (owner): two grocers with Reston stores and the chain that emails the most promos.
  { slug: "target-deals",       name: "Target", note: "Target Circle is free, and its weekly deals often include Good & Gather salads, sushi, rotisserie chicken and deli meals. DailyBite lists only the ready-to-eat items, never packaged groceries." },
  { slug: "aldi-deals",         name: "Aldi", note: "Aldi's weekly ad (39 states & DC (not CO, ID, MT, NM, OR, UT, WA, WY, AK, HI or ME)) regularly prices Park Street Deli salads and meals, sushi and rotisserie chicken under $10. DailyBite lists only the ready-to-eat items." },
  { slug: "moes-deals",         name: "Moe's Southwest Grill", note: "Moe's Southwest Grill (35 states (Southeast, Northeast & Midwest)) runs frequent promos through the free Moe Rewards app and email, plus Moe Monday for members. DailyBite checks them every morning and lists what every member can claim." },
];

// Related pages per chain (2026-10-12): the two smaller halal chains and the rotisserie-chicken
// price guide had no inbound link anywhere, so Google never crawled them.
const HALAL = [["The Halal Guys deals", "halal-guys-deals"], ["Naz's Halal deals", "nazs-halal-deals"], ["Shah's Halal deals", "shahs-halal-deals"]];
const GROCERY_RELATED = [["Rotisserie chicken prices by store", "rotisserie-chicken-prices"], ["Wegmans sushi prices", "wegmans-sushi-prices"]];
const CHAIN_RELATED = {
  "halal-guys-deals": HALAL, "nazs-halal-deals": HALAL, "shahs-halal-deals": HALAL,
  "safeway-deals": GROCERY_RELATED, "harris-teeter-deals": GROCERY_RELATED, "kroger-deals": GROCERY_RELATED, "sprouts-deals": GROCERY_RELATED,
  "publix-deals": GROCERY_RELATED, "heb-deals": GROCERY_RELATED, "hy-vee-deals": GROCERY_RELATED, "shoprite-deals": GROCERY_RELATED, "meijer-deals": GROCERY_RELATED,
};
const relatedNav = slug => (CHAIN_RELATED[slug] || []).filter(([, s]) => s !== slug).map(([t, s]) => ` &middot; <a href="/${s}">${esc(t)}</a>`).join("");
const GUIDES_NAV = `<nav class="chains"><strong>Guides:</strong> <a href="/cheap-healthy-meals">Cheapest Healthy Meals</a> &middot; <a href="/sushi-deals">Sushi Deals</a> &middot; <a href="/healthy-food-deals-report">Deals Report</a> &middot; <a href="/cheap-japanese-food">Cheap Japanese Food</a> &middot; <a href="/trader-joes-healthy-meals">Trader Joe&#39;s</a> &middot; <a href="/birthday-freebies">Birthday Freebies</a> &middot; <a href="/best-fast-food-apps">Best Food Apps</a> &middot; <a href="/5-dollar-meal-deals">$5 Meal Deals</a> &middot; <a href="/student-food-deals">Student Guide</a> &middot; <a href="/late-night-food-deals">Late Night</a> &middot; <a href="/fast-food-happy-hours">Happy Hours</a> &middot; <a href="/cheapest-fast-food-orders">Cheapest Orders</a> &middot; <a href="/fast-food-vs-groceries">vs. Groceries</a> &middot; <a href="/back-to-school-food-deals">Back to School</a> &middot; <a href="/delivery-vs-pickup">Delivery Math</a> &middot; <a href="/verification-log">Verification Log</a> &middot; <a href="/food-deals-by-day">Deals by Day</a> &middot; <a href="/publix-5-sushi-wednesday">Publix $5 Sushi</a> &middot; <a href="/safeway-5-friday-sushi">Safeway $5 Friday</a> &middot; <a href="/panera-4-99-mix-and-match">Panera $4.99</a></nav>`;

// Newsletter signup retired 2026-09-18 (owner: nobody used it, it cluttered the pages). Kept as an
// empty slot so the page templates stay unchanged.
const EMAIL_CAPTURE = "";

const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
  .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");
// Canonical brand key: lowercases and folds known naming variants so per-brand
// dedup, golden/healthy/banned lookups, and evergreen injection can't be
// defeated by an alternate spelling of the same chain (e.g. "Panera Bread" vs "Panera").
const BRAND_ALIASES = {
  "moe's": "moe's southwest grill", "moes": "moe's southwest grill", "moe's southwest": "moe's southwest grill", "moes southwest grill": "moe's southwest grill", "aldi us": "aldi", "target stores": "target",
  "campero": "pollo campero", "pollo campero usa": "pollo campero", "jersey mikes": "jersey mike's", "jersey mike's subs": "jersey mike's", "jersey mikes subs": "jersey mike's",
  "nando's": "nando's peri-peri", "nandos": "nando's peri-peri", "nando's peri peri": "nando's peri-peri", "panera bread": "panera", "chipotle mexican grill": "chipotle", "tropical smoothie cafe": "tropical smoothie", "chick fil a": "chick-fil-a", "mcdonalds": "mcdonald's", "wendys": "wendy's", "dennys": "denny's", "dominos": "domino's", "arbys": "arby's", "sonic drive-in": "sonic", "noodles and company": "noodles & company", "chilis": "chili's", "tijuana flats tex-mex": "tijuana flats", "kura revolving sushi bar": "kura sushi", "kura sushi usa": "kura sushi", "rock n' roll sushi": "rock n roll sushi", "rock & roll sushi": "rock n roll sushi", "rock and roll sushi": "rock n roll sushi", "island fin poke co": "island fin poke", "island fin poke co.": "island fin poke", "publix super markets": "publix", "publix supermarkets": "publix", "publix sushi": "publix", "sprouts farmers market": "sprouts", "whole foods": "whole foods market", "heb": "h-e-b", "h-e-b grocery": "h-e-b", "hyvee": "hy-vee", "hy vee": "hy-vee", "fry's food stores": "fry's", "fry's food and drug": "fry's", "smith's food and drug": "smith's", "winn dixie": "winn-dixie", "stop and shop": "stop & shop", "jewel osco": "jewel-osco", "lowes foods": "lowe's foods", "the kroger co": "kroger", "kroger co": "kroger", "harris teeter supermarkets": "harris teeter", "giant food stores": "giant food", "shop rite": "shoprite", "giant eagle market district": "giant eagle", "market district": "giant eagle", "chopt creative salad co.": "chopt", "chopt creative salad": "chopt", "crisp and green": "crisp & green", "modern market": "modern market eatery", "dig inn": "dig", "bibibop asian grill": "bibibop", "zupas": "cafe zupas", "salata salad kitchen": "salata", "naz's halal": "naz's halal food", "nazs halal": "naz's halal food", "nazs halal food": "naz's halal food", "shah's halal": "shah's halal food", "shahs halal": "shah's halal food", "shahs halal food": "shah's halal food", "bolay fresh bold kitchen": "bolay", "little greek": "little greek fresh grill", "the great greek mediterranean grill": "great greek mediterranean grill", "the great greek": "great greek mediterranean grill", "great greek": "great greek mediterranean grill", "clean eats": "clean eatz", "vitality bowl": "vitality bowls", "rushbowls": "rush bowls", "pressed": "pressed juicery", "the flame broiler": "flame broiler", "flame broiler rice bowl": "flame broiler", "roti modern mediterranean": "roti", "roti mediterranean": "roti", "garbanzo mediterranean fresh": "garbanzo", "pita pit usa": "pita pit", "newk's": "newk's eatery", "newks": "newk's eatery", "newks eatery": "newk's eatery" };
const canonBrand = b => { const k = String(b || "").toLowerCase().trim().replace(/[‘’ʼ]/g, "'").replace(/\s+/g, " "); return BRAND_ALIASES[k] || k; };
// GROCERY (owner request, 2026-08-20): good-value prepared-food deals from grocery stores (sushi days,
// deli and hot-bar meal deals, rotisserie specials) are welcome, from these major chains only. Most are
// regional: they never badge as Top Picks unless listed in NATIONAL_GROCERY.
const GROCERY = new Set(["publix","sprouts","kroger","fred meyer","ralphs","fry's","king soopers","smith's","qfc","harris teeter","safeway","albertsons","vons","jewel-osco","acme markets","shaw's","tom thumb","randalls","food lion","lowe's foods","wegmans","h-e-b","hy-vee","meijer","giant eagle","whole foods market","winn-dixie","shoprite","stop & shop","giant food","giant eagle","market district","walmart","weis markets","lowes foods","hannaford","dierbergs","target","aldi","raley's","lunds & byerlys","heinen's","earth fare","rouses markets","the fresh market","fresh thyme","kj's market","fresco y más","nugget markets"]); // target/aldi added 2026-10-16 (owner) // weis/lowes/hannaford/dierbergs added 2026-09-22 (verified sushi days)
const NATIONAL_GROCERY = new Set(["walmart", "whole foods market", "target"]);
const dealsFor = (name, deals) => deals.filter(d => {
  const b = norm(d.brand), n = norm(name);
  return b.includes(n) || n.includes(b);
});

// Real US-Eastern calendar date via the IANA timezone: the day rolls at midnight ET in
// both EST and EDT (the old fixed UTC-4 offset was an hour off all winter).
const ET = { timeZone: "America/New_York" };
const nowDate = new Date();
const iso = nowDate.toLocaleDateString("en-CA", ET); // YYYY-MM-DD
const monthYear = nowDate.toLocaleDateString("en-US", { month: "long", year: "numeric", ...ET });
const prettyDate = nowDate.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", ...ET });
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const dowET = WEEKDAYS.indexOf(nowDate.toLocaleDateString("en-US", { weekday: "long", ...ET }));

// Machine-readable freshness (growth plan Fix 2, 2026-08-28): a WebPage dateModified
// block on every generated page tells Google, in its own language, that the page was
// updated today: the daily-true signal competitors fake.
const freshLdFor = t => `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "WebPage", "name": t, "dateModified": iso, "isPartOf": { "@type": "WebSite", "name": "DailyBite", "url": SITE } })}</script>`;

// Shared head tags every generated page carries (added 2026-09-26): RSS autodiscovery so
// feed readers and aggregators find the daily feed from any page, and og:site_name so
// social previews name the site.
// Pinterest domain claim (enables Rich Pins and site attribution on every pin): paste the
// value Pinterest gives you under Settings > Claimed accounts into PINTEREST_DOMAIN_VERIFY.
const PINTEREST_DOMAIN_VERIFY = "";
// Google Search Console (HTML-tag method): paste the content value of the meta tag Console
// shows under Settings > Ownership verification > HTML tag. The homepage carries it via the
// GSV marker in index.html; every generated page carries it too.
const GOOGLE_SITE_VERIFICATION = "";
const HEAD_COMMON = `<link rel="alternate" type="application/rss+xml" title="DailyBite Deals" href="${SITE}/feed.xml">
<meta property="og:site_name" content="DailyBite">${PINTEREST_DOMAIN_VERIFY ? `\n<meta name="p:domain_verify" content="${PINTEREST_DOMAIN_VERIFY}">` : ""}${GOOGLE_SITE_VERIFICATION ? `\n<meta name="google-site-verification" content="${GOOGLE_SITE_VERIFICATION}">` : ""}`;
// BreadcrumbList schema (Home > page) gives Google a two-level path to show under the
// title in results instead of the raw URL, and clarifies site structure for crawlers.
const crumbLd = (name, path) => ({ "@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
  { "@type": "ListItem", "position": 1, "name": "DailyBite", "item": SITE + "/" },
  { "@type": "ListItem", "position": 2, "name": name, "item": `${SITE}/${path}` }] });
// Per-page share card (scripts/og-images.mjs renders og/<slug>.png after each build; falls
// back to the generic card until a page's card exists).
const ogImage = slug => existsSync(join(root, "og", `${slug}.png`)) ? `${SITE}/og/${slug}.png` : `${SITE}/og.png`;
const OG_IMG = slug => `<meta property="og:image" content="${ogImage(slug)}">`;
const crumbScript = (name, path) => `<script type="application/ld+json">${JSON.stringify(crumbLd(name, path))}</script>`;
function chainNav(current) {
  // Navigation lists only chains the daily refresh actually covers: linking banned
  // chains next to the healthy roster undercut the site's identity (Jacob, 2026-08-26).
  // Banned chains keep their honest standalone pages, reachable via search/sitemap.
  return CHAINS.filter(c => !c.banned || c.slug === current).map(c => c.slug === current
    ? `<strong>${esc(c.name)}</strong>`
    : `<a href="/${c.slug}">${esc(c.name)}</a>`).join(" &middot; ");
}

const BRAND_DOMAIN_OVERRIDES = {
  "noodles & company": "noodles.com",
  "noodles and company": "noodles.com",
  "taziki's mediterranean cafe": "tazikis.com",
  "taziki's": "tazikis.com",
  "nekter juice bar": "nekterjuicebar.com",
  "chick-fil-a": "chick-fil-a.com",
  "dunkin": "dunkindonuts.com",
  "dunkin'": "dunkindonuts.com",
  "the halal guys": "thehalalguys.com",
  "naz's halal food": "nazshalal.com",
  "shah's halal food": "shahshalalfood.com",
  "einstein bros. bagels": "einsteinbros.com",
  "einstein bros.": "einsteinbros.com",
  "tropical smoothie": "tropicalsmoothiecafe.com",
  "chopt": "choptsalad.com",
  "crisp & green": "crispandgreen.com",
  "modern market eatery": "modernmarket.com",
  "dig": "diginn.com",
  "fresh kitchen": "eatfreshkitchen.com",
  "great greek mediterranean grill": "thegreatgreekgrill.com",
  "the great greek mediterranean grill": "thegreatgreekgrill.com",
  "pressed juicery": "pressed.com",
  "flame broiler": "flamebroilerusa.com", "california tortilla": "californiatortilla.com", "hot head burritos": "hotheadburritos.com", "fuzzy's taco shop": "fuzzystacoshop.com", "westover taco": "westovertaco.com",
  "roti": "roti.com",
  "roti modern mediterranean": "roti.com",
  "garbanzo": "eatgarbanzo.com",
  "garbanzo mediterranean fresh": "eatgarbanzo.com",
  "pita pit": "pitapitusa.com",
  "newk's eatery": "newks.com",
  // 2026-12-03 link audit: these brands' names do not spell their web address, so the logo image returned Not Found.
  "protein bar": "theproteinbar.com",
  "mezeh": "mezeh.com",
  "moe's": "moes.com",
  "rubio's": "rubios.com",
  "pollo campero": "campero.com",
  "salata": "salata.com",
  "bibibop": "bibibop.com",
  "bolay": "bolay.com",
  "freebirds": "freebirds.com",
  "pancheros": "pancheros.com",
  "blowfish poke": "blowfishpoke.com",
  "bento asian kitchen": "eatatbento.com",
  "little greek": "littlegreekfreshgrill.com",
  "the flame broiler": "flamebroilerusa.com",
  "shahs halal": "shahshalalfood.com",
  "lunds & byerlys": "lundsandbyerlys.com",
  "fresco y más": "frescoymas.com",
  "nugget markets": "nuggetmarket.com",
  "torchy's tacos": "torchystacos.com",
  "rosa's cafe": "rosascafe.com",
  "rouses": "rouses.com",
  "fresh thyme": "freshthyme.com",
  "señor ramon": "senorramon.com",
  "surfside": "surfsidedc.com",
  "taco rock": "thetacorock.com",
  "the big greek cafe": "biggreekcafe.com",
  "big greek cafe": "biggreekcafe.com",
  "bandit taco": "bandittacodc.com",
  // 2026-12-07: Reston-area restaurants added for lunch specials.
  "sa-ao thai & sushi": "saaothaisushi.com",
  "kusshi": "kusshisushi.com",
  "kumo sushi": "herndonkumosushi.com",
  "kj's market": "kjsmarket.com",
  "urban plates": "urbanplates.com", "del taco": "deltaco.com",
  "my home thai bistro": "myhomethaibistro.com", "masti": "mastiusa.com", "yido ramen": "yidoramen.com", "sweet ginger": "sweetgingervienna.com",
  "nan thai": "nanthairestaurant.com",
  "joon": "eatjoon.com",
  "sushi prince": "sushi-prince.com",
  "ocha thai kitchen": "ochathaikitchen.com",
  "supreme thai bistro": "supremethaibistro.com",
  "kizuna sushi & ramen": "kizunatysons.com",
  "passionfish": "passionfishreston.com",
  "kalypso's sports tavern": "kalypsossportstavern.com",
  "sonic": "sonicdrivein.com",
};
function brandDomain(brand) {
  const key = String(brand).toLowerCase().trim();
  for (const k in BRAND_DOMAIN_OVERRIDES) { if (key === k || key.startsWith(k + " ") || k.startsWith(key)) return BRAND_DOMAIN_OVERRIDES[k]; }
  return key.replace(/['".,!]/g, "").replace(/[^a-z0-9]/g, "") + ".com";
}

// Approved-roster chains that genuinely stay open late (the old list held only banned
// fast-food brands, so the OPEN LATE pill could never render after the healthy whitelist).
const LATE_BRANDS = new Set([]); // emptied 2026-09-07: Wingstop left the roster (healthy-only); add any approved chain that genuinely stays open late
function latePill(d) { return LATE_BRANDS.has(canonBrand(d.brand)) ? '<span class="pill late">OPEN LATE</span>' : ""; }
function codeChip(d) {
  const m = (d.deal + " " + d.desc).match(/\bcode[:\s]+(?!NEEDED\b|REQUIRED\b|NECESSARY\b|ONLY\b)([A-Z0-9]{3,14})\b/);
  if (!m) return "";
  const c = m[1].toUpperCase();
  return `<button class="pill codechip" onclick="navigator.clipboard&&navigator.clipboard.writeText('${c}');this.textContent='\u2713 COPIED!'" title="Tap to copy">CODE: ${c}</button>`;
}

function groupByBrand(list) {
  const m = new Map();
  for (const d of list) { const k = canonBrand(d.brand); if (!m.has(k)) m.set(k, []); m.get(k).push(d); }
  return [...m.values()].map(g => g.sort((a, b) => (b.best ? 1 : 0) - (a.best ? 1 : 0) || (b.value || 0) - (a.value || 0)));
}
// AFFILIATE LINKS (plumbing added 2026-09-08; live the day a network approves). Templates
// come from affiliates.json ({url} = encoded destination, {subid} = the deal's stable id).
// Empty templates mean plain links and no disclosure: the site never claims a program it
// is not in. See the "_how" note in affiliates.json.
let AFF = { doordash: "", ubereats: "", grubhub: "", instacart: "" };
try { AFF = { ...AFF, ...JSON.parse(readFileSync(join(root, "affiliates.json"), "utf8")) }; } catch {}
const AFF_ACTIVE = !!(AFF.doordash || AFF.ubereats || AFF.grubhub || AFF.instacart);
const AFF_NOTE = AFF_ACTIVE ? " Some links pay DailyBite a commission at no cost to you; it never affects which deals are listed." : "";
const affFill = (tpl, url, subid) => tpl.replace("{url}", encodeURIComponent(url)).replace("{subid}", encodeURIComponent(subid || ""));
const INSTACART_URL = AFF.instacart ? affFill(AFF.instacart, "https://www.instacart.com/", "grocery") : "";
function affiliateHost(url) {
  try {
    const h = new URL(url).hostname.replace(/^www\./, "");
    if (/(^|\.)doordash\.com$/.test(h)) return "doordash";
    if (/(^|\.)ubereats\.com$/.test(h) || /(^|\.)uber\.com$/.test(h)) return "ubereats";
    if (/(^|\.)grubhub\.com$/.test(h)) return "grubhub";
  } catch {}
  return null;
}
// Rewrites a deal's Get deal link to the network's tracking link when (a) the link already
// points at that platform and (b) a template is configured. Never touches restaurant or
// grocery links: those keep pointing at the official source.
function applyAffiliate(d) {
  const key = affiliateHost(d.url);
  if (key && AFF[key]) d.url = affFill(AFF[key], d.url, d.id);
}
const instacartLink = brand => (INSTACART_URL && GROCERY.has(canonBrand(brand))) ? `<a class="near" href="${INSTACART_URL}" target="_blank" rel="noopener sponsored">Order on Instacart</a>` : "";

// One card per restaurant (owner request, 2026-09-07): every deal a chain has is listed
// inside that chain's single card, each offer with its own Get deal button.
// Shorter end dates on the card (owner, 2026-11-17: "too many words"): "Through November 22, 2026" reads "Ends Nov 22".
// Display only: the data keeps the full text, which the filters and sorting read.
function shortExpires(x){
  let s = String(x || '');
  s = s.replace(/,? 20\d\d\b/g, '');
  s = s.replace(/\b(January|February|March|April|June|July|August|September|October|November|December)\b/g, m => m.slice(0, 3));
  s = s.replace(/^Through /, 'Ends ');
  s = s.replace(/^Mondays, Tuesdays, Wednesdays and Thursdays$/, 'Monday to Thursday').replace(/^Fridays, Saturdays and Sundays/, 'Friday to Sunday').replace(/^Saturdays and Sundays only$/, 'Weekends only');
  s = s.replace(/^Ongoing \(changes weekly\)$/, 'Ongoing');
  return s;
}
function offerHTML(d) {
  const tags = (d.tags || []).map(t =>
    `<span class="pill ${t === "free" ? "free" : "app"}">${t === "free" ? "FREE" : "APP ONLY"}</span>`).join("");
  return `<div class="offer"${d.starts_at_local ? ` data-starts="${esc(d.starts_at_local)}"` : ""}${d.ends_at_local ? ` data-ends="${esc(d.ends_at_local)}"` : ""}>
    <h3 class="deal">${esc(d.deal)}</h3>
    <div class="desc">${esc(d.desc)}</div>
    <div class="metarow">${d.region && d.region !== "National" ? `<span class="pill region">${esc(d.region.toUpperCase())}</span>` : ""}${codeChip(d)}${tags}${d.via ? `<span class="pill via">VIA ${esc(String(d.via).toUpperCase())}</span>` : ""}${d.fulfillment ? `<span class="pill ful">${esc(String(d.fulfillment).toUpperCase())}</span>` : ""}${Number.isFinite(d.est_savings) && d.est_savings > 0 ? `<span class="pill save" title="Estimated savings vs regular price">SAVE ~$${d.est_savings % 1 ? d.est_savings.toFixed(2) : d.est_savings}</span>` : ""}</div>
    <div class="foot">
      <span class="expires">${esc(shortExpires(d.expires))}</span>
      <a class="cta" href="${esc(d.url)}" target="_blank" rel="noopener" data-goatcounter-click="deal/${esc(norm(d.brand))}" data-goatcounter-title="${esc(d.brand)}: ${esc(d.deal)}">Get deal &rarr;</a>
    </div>
  </div>`;
}
function brandCard(ds) {
  const d = ds[0], best = ds.some(x => x.best);
  const cats = [...new Set(ds.map(x => esc(x.cat)).filter(Boolean))].join(" &middot; ");
  return `<div class="card${best ? " best" : ""}">
  ${best ? `<div class="best-badge">TOP PICK</div>` : ""}
  <div class="brandrow">
    <div class="brand-ic" style="background:${esc(d.color)}"><span>${esc(d.ic)}</span><img class="brand-logo" src="https://www.google.com/s2/favicons?domain=${brandDomain(d.brand)}&amp;sz=128" alt="${esc(d.brand)} logo" loading="lazy" onerror="this.remove()"></div>
    <div class="brandtxt"><h2 class="brand-name">${esc(d.brand)}</h2><div class="brand-cat">${cats}${ds.length > 1 ? ` &middot; ${ds.length} deals` : ""}${latePill(d) ? " " + latePill(d) : ""}</div></div>
    <a class="near" href="https://www.google.com/maps/search/${encodeURIComponent(d.brand)}+near+me" target="_blank" rel="noopener">Nearest</a>${instacartLink(d.brand)}
  </div>
  <div class="offers">
${ds.map(offerHTML).join("\n")}
  </div>
</div>`;
}
const groupCards = list => groupByBrand(list).map(brandCard).join("\n");
function dealCard(d) { return brandCard([d]); }

const CHAIN_CSS = `:root{--bg:#0e1310;--card:#161f19;--card2:#1d2a21;--ink:#f2f7f3;--muted:#9ab3a3;--line:#27352c;--accent:#31c96e;--accent2:#ffd166;--good:#4cd9a1;--chip:#1f2b23;--blue:#63d3c1;--controlsbg:rgba(14,19,16,.92)}:root[data-theme="light"]{--bg:#f2f6f2;--card:#ffffff;--card2:#eaf1ea;--ink:#18211b;--muted:#54655a;--line:#d9e3da;--accent:#1f9e54;--accent2:#b9830a;--good:#178f52;--chip:#e6efe7;--blue:#0e7f74;--controlsbg:rgba(242,246,242,.92)}:root[data-theme="light"] body{background:radial-gradient(70% 40% at -10% 40%,rgba(31,158,84,.05),transparent 60%),radial-gradient(80% 50% at 110% 105%,rgba(185,131,10,.05),transparent 60%),linear-gradient(180deg,#eaf2ea,var(--bg) 600px)}.themetog{position:fixed;top:14px;right:14px;z-index:60;width:38px;height:38px;border-radius:50%;border:1px solid var(--line);background:var(--card);color:var(--muted);font-size:16px;cursor:pointer;line-height:1}*{box-sizing:border-box}body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;background:radial-gradient(70% 40% at -10% 40%,rgba(76,217,161,.05),transparent 60%),radial-gradient(80% 50% at 110% 105%,rgba(255,209,102,.05),transparent 60%),linear-gradient(180deg,#0b110d,var(--bg) 600px);color:var(--ink)}header{padding:28px 20px 18px;text-align:center;background:radial-gradient(120% 100% at 50% 0%,rgba(49,201,110,.16),transparent 60%)}.logo{font-family:"Poppins",-apple-system,"Segoe UI",Arial,sans-serif;font-size:26px;font-weight:700;letter-spacing:-.3px}.logo a{display:inline-flex;align-items:center;gap:7px}.logo img{width:36px;height:36px}.logo a{color:var(--ink);text-decoration:none}.logo span{color:var(--accent)}.wrap{max-width:920px;margin:0 auto;padding:0 16px 60px}h1{font-size:24px;margin:18px 2px 6px}.tag{color:var(--muted);font-size:14px;margin:0 2px 14px}.date{display:inline-block;background:var(--chip);padding:6px 14px;border-radius:999px;font-size:13px;font-weight:600;margin-bottom:10px}.grid{columns:2;column-gap:14px;margin-top:10px}.grid>.card{break-inside:avoid;-webkit-column-break-inside:avoid;page-break-inside:avoid;margin:0 0 14px;width:100%}.grid.single,.grid:has(>.card:only-child){columns:1}@media(max-width:640px){.grid{columns:1}}.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px;display:flex;flex-direction:column;gap:10px;position:relative;overflow:hidden}.brandtxt{min-width:0;flex:1}.brandrow .near{margin-left:auto;flex:0 0 auto}.brand-cat .pill{margin-left:4px;vertical-align:middle}.offers{display:flex;flex-direction:column;gap:10px;flex:1}.offer{display:flex;flex-direction:column;gap:8px}.offer+.offer{border-top:1px solid var(--line);padding-top:12px}.offer .foot{margin-top:2px}.card.best{border-color:var(--accent2)}.best-badge{position:absolute;top:0;right:0;background:var(--accent2);color:#1a1200;font-size:11px;font-weight:800;padding:4px 10px;border-bottom-left-radius:10px}.brandrow{display:flex;align-items:center;gap:10px}.brand-ic{width:38px;height:38px;border-radius:10px;display:grid;place-items:center;font-weight:800;font-size:15px;color:#fff;flex:0 0 auto}.brand-name{font-weight:700;font-size:15px;margin:0}.brand-cat{color:var(--muted);font-size:12px}.deal{font-size:16px;font-weight:700;line-height:1.3;margin:0}.desc{color:var(--muted);font-size:13px;line-height:1.45}.metarow{display:flex;flex-wrap:wrap;gap:6px}.pill{font-size:11px;font-weight:700;padding:3px 8px;border-radius:6px;background:var(--card2);color:var(--muted)}.pill.free{background:rgba(46,193,107,.15);color:var(--good)}.pill.app{background:rgba(255,209,102,.14);color:var(--accent2)}.pill.save{background:rgba(255,209,102,.14);color:var(--accent2);border:1px solid rgba(255,209,102,.35)}.pill.via{background:rgba(99,211,193,.15);color:var(--blue)}.pill.ful{background:var(--card2);color:var(--muted)}.pill.region{background:rgba(99,211,193,.15);color:var(--blue)}.foot{margin-top:auto;display:flex;justify-content:space-between;align-items:center;gap:8px}.expires{font-size:12px;color:var(--muted)}.cta{background:var(--accent);color:#0a140d;text-decoration:none;font-size:13px;font-weight:700;padding:8px 12px;border-radius:9px;white-space:nowrap}.near{color:var(--blue);text-decoration:none;font-size:12px;font-weight:600;white-space:nowrap}.empty{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:24px;color:var(--muted);line-height:1.5}.note{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px;margin-top:16px;color:var(--muted);font-size:13px;line-height:1.6}.chains{margin-top:22px;font-size:13px;color:var(--muted);line-height:2}.chains a{color:var(--accent2);text-decoration:none}footer{max-width:920px;margin:0 auto;padding:24px 16px 50px;color:var(--muted);font-size:12px;line-height:1.6}footer a{color:var(--accent2)}.brand-ic{position:relative;overflow:hidden}.brand-ic .brand-logo{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:10px;background:#fff;box-shadow:inset 0 0 0 1px var(--line)}.pill.codechip{background:rgba(49,201,110,.14);color:var(--accent);border:1px dashed var(--accent);cursor:pointer;font-family:inherit}.pill.late{background:rgba(99,211,193,.15);color:var(--blue)}.promo{background:linear-gradient(135deg,#20242d,#191c23);border:1px solid var(--line);border-radius:16px;padding:18px;margin-top:20px}.promo h3{margin:0 0 4px;font-size:16px}.promo p{margin:0 0 12px;color:var(--muted);font-size:13px}.aff-row{display:flex;flex-wrap:wrap;gap:10px}.aff-btn{flex:1;min-width:120px;text-align:center;text-decoration:none;color:#fff;font-weight:700;font-size:14px;padding:12px;border-radius:11px}.aff-dd{background:#ff3008}.aff-ue{background:#06c167}.aff-ic{background:#43b02a}`;

// Evergreen layers (growth plan, 2026-08-28): the top healthy chain pages carry
// standing content: how the chain's deals actually work, the typical deal cadence, and
// Q&A that matches what people ask Google (rendered with FAQPage structured data), so
// these pages have substance and rank 365 days a year, deals or no deals. Facts are
// deliberately general and stable (free programs, seasonal patterns): no prices here.
const GUIDES = {
  "chipotle-deals": {
    how: "Chipotle's best offers run through Chipotle Rewards, the free account in the app and at chipotle.com. Deals usually arrive as promo codes entered at digital checkout or as offers loaded straight to your account. Chipotle is one of two chains on this site allowed to list free-account deals, so when a code drops, you'll see it here the same morning.",
    cadence: "Chipotle skips the standing value menu and leans on limited-time codes instead: expect bursts around National Burrito Day (first Thursday of April), Halloween's Boorito tradition, back-to-school, and big sports moments, plus occasional free-delivery windows in between.",
    qa: [
      ["Does Chipotle have a value menu?", "No. Chipotle runs promo codes and app offers instead of a standing value menu, so deals come and go. This page lists whatever is verified as active today, re-checked every morning."],
      ["Is Chipotle Rewards free to join?", "Yes. It's free in the app or at chipotle.com, and it's how most Chipotle deals are claimed. No paid membership is ever required for a deal listed here."],
      ["When do new Chipotle codes usually drop?", "Irregularly, but the reliable big moments are National Burrito Day in early April, Halloween's Boorito deal, and promotions tied to major sporting events."]
    ]
  },
  "chick-fil-a-deals": {
    how: "Chick-fil-A's offers live in the free Chick-fil-A One app: points on every purchase, tiered status, and a rewards tab where the actual deals appear. Chick-fil-A publishes no deals page of its own, which is exactly why we track it daily.",
    cadence: "Most Chick-fil-A One offers are regional: local operators load different freebies in different markets, so the app is worth checking even when nothing national is running. Summers typically bring a chain-wide game with free-food codes, and new-item launches often pair with app offers.",
    qa: [
      ["Does Chick-fil-A have a value menu?", "No, and it rarely discounts publicly. Its deals are almost entirely app offers through Chick-fil-A One, which is why verified chain-wide Chick-fil-A deals are genuinely rare finds."],
      ["Why do my Chick-fil-A app offers look different from a friend's?", "Offers are loaded regionally by local operators, so two cities often see different freebies the same week. We list offers verified as broadly available."],
      ["Can I get Chick-fil-A deals on Sunday?", "No: every location is closed on Sundays, so app offers are redeemable Monday through Saturday only."]
    ]
  },
  "starbucks-deals": {
    how: "Starbucks deals flow through free Starbucks Rewards accounts and the app: member-targeted offers in the app's offers tab, occasional public promotions anyone can claim, and stars that stack on top. We list only the publicly claimable kind: no member-exclusive fine print.",
    cadence: "Promo activity clusters around seasonal launches: fall (pumpkin season) and the winter holiday cups are the two biggest windows, with periodic afternoon-focused deals and bring-back promotions in between.",
    qa: [
      ["Does Starbucks have a value menu?", "No. Starbucks runs rotating promotions instead: seasonal offers, occasional day-specific deals, and app promotions, which is why this page changes through the year."],
      ["Do I need Starbucks Rewards for the deals listed here?", "We only list deals a typical person can claim, and we say plainly when a free account is involved. Paid memberships are never required for anything on this site."],
      ["When is the best time of year for Starbucks deals?", "Early fall and the holiday season: seasonal launches historically bring the most frequent and strongest promotions."]
    ]
  },
  "panera-deals": {
    how: "Panera's everyday anchor is its value menu of mix-and-match items with a free side, and its promo codes for online and app orders through the free MyPanera program. Codes apply at checkout on panerabread.com or in the app.",
    cadence: "The value menu is standing, and promo codes (BOGO-style and percent-off) rotate every few weeks. We list Panera when there is a real limited-time code or promo, not for the everyday value menu.",
    qa: [
      ["Does Panera have a value menu?", "Yes: a standing mix-and-match menu of half sandwiches, soups, and salads, with a free side included per item. Because it is there every day, we do not list it as a deal; this page shows limited-time Panera codes and promos when they are running."],
      ["Is MyPanera free?", "Yes, free to join, and it's where Panera's codes and offers are usable. No paid tier is required for anything listed here."],
      ["How often do Panera codes change?", "Typically every few weeks. When a code expires we drop it the same morning, so anything listed on this page worked as of today's check."]
    ]
  },
  "subway-deals": {
    how: "Subway is the promo-code chain: nearly always at least one working footlong or meal code for app and online orders, layered on top of its rotating Sub of the Day pricing at participating locations.",
    cadence: "National codes rotate roughly monthly, and the Sub of the Day changes daily at a set price that varies by region. Because codes churn fast, this page is worth a daily check: yesterday's code may already be dead.",
    qa: [
      ["What is Subway's Sub of the Day?", "A different featured 6-inch sub each weekday at a discounted price at participating locations. Because it runs every day, we do not list it as a deal; this page shows limited-time Subway codes and promos when they are running."],
      ["Do Subway promo codes work in-store?", "Most codes are app and online-order only. We say in each listing where a code actually works, and every listed code was verified the same morning."],
      ["Why did a Subway code stop working?", "Subway rotates codes frequently and participation varies by franchise. Anything listed here worked at this morning's check; if it's gone tomorrow, so is the listing."]
    ]
  }
};

// Banned-chain pages redirect home (owner decision, Jacob, 2026-09-08): the "honest
// page" experiment (2026-08-26) kept titles like "McDonald's Deals: ..." indexed, so
// Google kept sending fast-food searchers to the old branding. GitHub Pages cannot send
// an HTTP 301, so this is the static equivalent Google treats as permanent: instant
// meta refresh + canonical to the homepage + noindex, and the URL leaves sitemap.xml.
function redirectPage(chain, target = SITE + "/") {
  const title = "DailyBite: Today's Healthy Food Deals";
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="refresh" content="0; url=${target}">
  <meta name="robots" content="noindex, follow">
  <title>${esc(title)}</title>
  <script>location.replace("${target}");</script>
</head>
<body>
  <p>This page has moved. Continue to <a href="${target}">${esc(target)}</a>.</p>
</body>
</html>
`;
}

// Search description for a chain with nothing live today: say so, and say what the page does hold. The old text
// ("fast-food deals from all major chains") was the same on 33 pages and described a different site (2026-12-31).
function emptyChainDesc(chain, deals) {
  const name = chain.name, others = deals.filter(d => !d.starts_at_local && canonBrand(d.brand) !== canonBrand(name)).length;
  const rewards = REWARDS_PAGES.some(x => x.chainSlug === chain.slug);
  const holds = GUIDES[chain.slug] ? `how ${name} deals work and when new ones appear` : rewards ? `how ${name}'s rewards program works` : `what to watch for at ${name}`;
  return `No ${name} deal is open to everyone today, checked ${prettyDate}. See ${holds}, plus ${others} verified deals at other healthy places.`;
}

const LOCATIONS = (() => { try { return JSON.parse(readFileSync(join(root, "locations.json"), "utf8")); } catch { return null; } })();
const hoursKey = name => { const k = String(name).toLowerCase().replace(/[^a-z0-9]/g, ""); const b = (LOCATIONS && LOCATIONS.b) || {}; return b[k] ? k : Object.keys(b).filter(x => k.startsWith(x)).sort((x, y) => y.length - x.length)[0]; };
function hoursLine(name) {
  const h = hoursFor(LOCATIONS, hoursKey(name));
  if (!h) return "";
  const usual = `the most common weeknight closing time is ${clock(h.usualClose)}`;
  return `<p class="tag">Hours: ${usual}, and ${h.past10 ? h.past10 + "%" : "almost none"} of ${esc(name)} locations stay open past 10 PM on a weeknight (${h.stores.toLocaleString("en-US")} store listings, ${new Date(LOCATIONS.built + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })}). <a href="/late-night-food-deals" style="color:var(--accent2)">Healthy places open late</a></p>`;
}

function chainPage(chain, deals) {
  if (chain.banned) return redirectPage(chain);
  const list = dealsFor(chain.name, deals);
  // Banned chains get an honest page: the old copy ("check back tomorrow") implied we
  // might list them, and we never will. Saying so plainly builds more trust than an
  // empty promise (authenticity decision, Jacob, 2026-08-26).
  // "Coupons" added 2026-08-29: GSC shows searchers use coupon language ("chick fil a
  // coupons", 43 impressions) far more than "app offers"; "Verified Daily" is the moat.
  const title = chain.banned
    ? `${chain.name} Deals: Why DailyBite Doesn't List Them`
    : `${chain.name} Deals, Coupons & App Offers: ${monthYear} (Verified Daily)`;
  const desc = chain.banned
    ? `DailyBite verifies deals from healthier, quality chains only, so ${chain.name} isn't listed. See today's verified healthier deals instead: checked ${prettyDate}.`
    : list.length
    ? `${list.length} verified ${chain.name} deal${list.length > 1 ? "s" : ""} today: ${list.slice(0, 2).map(d => d.deal).join("; ")}. Checked ${prettyDate}.`
    : emptyChainDesc(chain, deals);
  const alternatives = `<div class="grid">${groupCards([...deals].filter(d => canonBrand(d.brand) !== canonBrand(chain.name)).sort((a, b) => (b.value || 0) - (a.value || 0)).slice(0, 6))}</div>`;
  const body = chain.banned
    ? `<div class="empty" style="text-align:left">An honest answer instead of an empty page: <strong style="color:var(--ink)">DailyBite doesn&#39;t list ${esc(chain.name)} deals, on purpose.</strong> We verify deals only from healthier, quality chains, and ${esc(chain.name)} doesn&#39;t meet that bar: no exceptions, even when a promo looks tempting. If you searched for ${esc(chain.name)} deals to eat cheap today, the verified deals below are where we&#39;d spend the same money.</div>
<h2 style="font-size:18px;margin:26px 2px 4px">Today&#39;s verified healthier deals instead</h2>
${alternatives}`
    : list.length
    ? `<div class="grid">${groupCards(list)}</div>`
    : `<div class="empty">No verified ${esc(chain.name)} deals passed our checks today. That usually means nothing solid is running right now: check back tomorrow, or browse <a style="color:var(--accent2)" href="/">all of today&#39;s deals</a>.</div>
<h2 style="font-size:18px;margin:26px 2px 4px">Today&#39;s top deals from other chains</h2>
${alternatives}`;
  const ld = {
    "@context": "https://schema.org", "@type": "ItemList",
    "name": `${chain.name} deals for ${prettyDate}`,
    "numberOfItems": list.length,
    "itemListElement": list.map((d, i) => ({
      "@type": "ListItem", "position": i + 1, "name": d.deal, "url": d.url
    }))
  };
  const g = !chain.banned && GUIDES[chain.slug];
  const faqLd = g ? `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "FAQPage", "mainEntity": g.qa.map(([q, a]) => ({ "@type": "Question", "name": q, "acceptedAnswer": { "@type": "Answer", "text": a } })) })}</script>` : "";
  const freshLd = `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "WebPage", "name": title, "dateModified": iso, "isPartOf": { "@type": "WebSite", "name": "DailyBite", "url": SITE } })}</script>`;
  const guideHtml = g ? `
  <h2 style="font-size:18px;margin:26px 2px 4px">How ${esc(chain.name)} deals actually work</h2>
  <p class="tag" style="font-size:13.5px">${esc(g.how)}</p>
  <h2 style="font-size:18px;margin:20px 2px 4px">Deal cadence: when to check back</h2>
  <p class="tag" style="font-size:13.5px">${esc(g.cadence)}</p>
  <h2 style="font-size:18px;margin:20px 2px 4px">Questions, answered</h2>
  ${g.qa.map(([q, a]) => `<details style="background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 16px;margin-bottom:8px"><summary style="font-weight:700;font-size:14px;cursor:pointer">${esc(q)}</summary><p class="tag" style="font-size:13px;margin:8px 0 0">${esc(a)}</p></details>`).join("\n  ")}
  <p class="tag" style="font-size:12px">Last verified: ${esc(prettyDate)}. Deals above are re-checked every morning; this section covers the standing facts that don't change day to day.</p>` : "";
  return `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">\n<meta name="apple-itunes-app" content="app-id=6802622518"><meta name="robots" content="max-image-preview:large">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${SITE}/${chain.slug}">
${HEAD_COMMON}
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${SITE}/${chain.slug}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" type="image/svg+xml" href="/favicon.svg"><link rel="icon" type="image/png" href="/favicon.png"><link rel="preconnect" href="https://www.google.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="preload" as="style" href="https://fonts.googleapis.com/css2?family=Poppins:wght@600;700&display=swap" onload="this.onload=null;this.rel='stylesheet'"><noscript><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Poppins:wght@600;700&display=swap"></noscript><script>(function(){try{if(localStorage.getItem("db_theme")==="dark")document.documentElement.removeAttribute("data-theme")}catch(e){}})()</script>
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="#f2f6f2">
${OG_IMG(chain.slug)}
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
${list.length ? `<script type="application/ld+json">${JSON.stringify(ld)}</script>` : ""}
${faqLd}${freshLd}
${crumbScript(`${chain.name} Deals`, chain.slug)}
<style>${CHAIN_CSS}</style>
<script data-goatcounter="https://dailybite.goatcounter.com/count" async src="https://gc.zgo.at/count.js"></script>
</head>
<body><button id="themetog" class="themetog" type="button" aria-label="Toggle light or dark mode">◐</button><script>document.getElementById("themetog").onclick=function(){var h=document.documentElement,l=h.getAttribute("data-theme")==="light",m=document.querySelector("meta[name=theme-color]");try{if(l){h.removeAttribute("data-theme");localStorage.setItem("db_theme","dark")}else{h.setAttribute("data-theme","light");localStorage.setItem("db_theme","light")}}catch(e){}if(m)m.content=l?"#0e1310":"#f2f6f2"};</script>
<header><div class="logo"><a href="/"><img src="/logo.svg" alt="DailyBite logo" width="36" height="36"><b>Daily<span>Bite</span></b></a></div></header>
<div class="wrap">
  <div class="date">Updated ${esc(prettyDate)}</div>
  <h1>${chain.banned ? `${esc(chain.name)} Deals: Not on DailyBite (Here&#39;s Why)` : `${esc(chain.name)} Deals &amp; App Offers: ${esc(monthYear)}`}</h1>
  <p class="tag">${chain.banned ? `DailyBite lists verified deals from healthier, quality chains only. This page exists because people search for ${esc(chain.name)} deals, and we&#39;d rather tell you where the healthier value is than pretend to cover them.` : `Today&#39;s verified ${esc(chain.name)} in-app and rewards deals, re-checked every morning against official sources.`}</p>
  ${chain.note ? `<p class="tag">${esc(chain.note)}</p>` : ""}
  ${(() => { const r = REWARDS_PAGES.find(x => x.chainSlug === chain.slug); return r ? `<p class="tag"><a href="/${r.slug}" style="color:var(--accent2);font-weight:700">How ${esc(chain.name)}&#39;s rewards program works &rarr;</a></p>` : ""; })()}
  ${body}
  ${guideHtml}
  ${hoursLine(chain.name)}
  ${EMAIL_CAPTURE}
    <nav class="chains"><strong>Deals by restaurant:</strong> ${chainNav(chain.slug)} &middot; <a href="/">All deals</a></nav>\n  <nav class="chains"><strong>More:</strong> <a href="/free-food-today">Free Food Today</a> &middot; <a href="/food-deals-by-day">Deals by day of the week</a>${relatedNav(chain.slug)}</nav>\n  ${GUIDES_NAV}
  ${REWARDS_NAV}
</div>
<footer>DailyBite is updated daily and is not affiliated with ${esc(chain.name)}.${AFF_NOTE} <a href="/about">About</a> &middot; <a href="/app">iPhone app</a> &middot; <a href="/press">Press</a> &middot; <a href="/privacy">Privacy &amp; Disclosures</a> &middot; <a href="https://www.instagram.com/dailybitedeals" target="_blank" rel="noopener">Instagram</a> &middot; <a href="https://www.pinterest.com/dailybitedeals/" target="_blank" rel="noopener">Pinterest</a> &middot; <a href="https://www.tiktok.com/@dailybitedeals" target="_blank" rel="noopener">TikTok</a> &middot; <a href="https://apps.apple.com/us/app/dailybite-healthy-food-deals/id6802622518" target="_blank" rel="noopener">Get the iOS app</a></footer>
${ENDS_SCRIPT}
</body>
</html>`;
}

// Sushi hub (owner request, 2026-08-26): the site's identity page. Every verified weekly
// grocery sushi day in one place, plus today's live sushi/poke deals. Facts below mirror
// the verified GROCERY evidence in refresh-deals.mjs; update both together.
function sushiPage(deals) {
  const SUSHI_CHAINS = new Set(["kura sushi", "sarku japan", "rock n roll sushi", "sushi maki", "pokeworks", "island fin poke", "blowfish poke", "bento asian kitchen + sushi", "blue sushi sake grill"]);
  const todays = deals.filter(d => /sushi|poke/i.test(d.cat || "") || SUSHI_CHAINS.has(canonBrand(d.brand)));
  const title = "$5 Sushi Days: Publix Wednesday, Kroger, Safeway $5 Friday & More (" + iso.slice(0, 4) + ")";
  const desc = `$5 Sushi Wednesday at Publix, $5 to $6 at Sprouts, $6 at Kroger stores; $6 Zenshi rolls at Harris Teeter and $5 Friday sushi at Safeway. Every verified weekly sushi day in one place, re-checked daily. Updated ${prettyDate}.`;
  const ROWS = [
    ["Wednesday", "Publix", "$5 select fresh-made rolls (spicy tuna, California, spicy shrimp and more)", "FL & Southeast; no card or app needed"],
    ["Wednesday", "Sprouts", "$5 select rolls per Sprouts' own site; $6 at some stores (seen in Herndon, VA, Oct 2026). Regularly $7 to $10", "Most markets; no card needed"],
    ["Wednesday", "Kroger family (Fry's, King Soopers, Fred Meyer, Smith's, QFC)", "Wednesday Only Snowfox promo rolls, $6 (was $5 until 2025)", "Select states; Snowfox counters only"],
    ["Wednesday", "Safeway / Albertsons", "$5.99 to $6 Zenshi rolls in many divisions", "Select states"],
    ["Wednesday", "Food Lion", "$5 select Hissho rolls", "Mid-Atlantic & Southeast; no card needed"],
    ["Wednesday", "Lowes Foods", "$4.99 select hand-rolled sushi", "NC & SC"],
    ["Wednesday", "Weis Markets", "$5 select Snowfox rolls, as marked", "PA, MD, NY, NJ, DE, WV & VA"],
    ["Wednesday", "Hannaford", "$5 California, California Salad, Spicy California, Crunch California and Classic Vegan rolls (Wago counters)", "ME, NH, VT, MA & NY"],
    ["Tuesday", "Dierbergs", "$6 select hand-rolled Bento sushi", "St. Louis area"],
    ["Tuesday", "Rouses Markets", "$5 fresh sushi specials", "Louisiana, Mississippi & Alabama"],
    ["Wednesday", "Raley's", "$6 select rolls at the member price (regularly $7.49 to $11.99)", "Northern California & Nevada; free Something Extra account"],
    ["Wednesday", "Lunds & Byerlys", "$3 off Hissho sushi rolls (regularly $8.99 to $9.99)", "Twin Cities, Minnesota; in store or online"],
    ["Wednesday", "Heinen's", "$6 select handmade rolls, marked with a $6 sticker", "Cleveland area & Chicago suburbs; no membership needed"],
    ["Wednesday", "Earth Fare", "$5.99 select fresh sushi", "NC, SC, VA, TN, FL & GA; select stores"],
    ["Thursday", "Fresh Thyme", "Sushi Thursday: select rolls discounted (price varies by store; $5 in past years)", "Midwest"],
    ["Friday", "Safeway / Albertsons", "$5 Friday: fresh sushi rolls for $5, alongside other prepared-food deals", "Confirmed in California ads; not in the DC-area ad (November 2026). Free Safeway for U account needed"],
    ["Friday", "Harris Teeter", "$6 select Zenshi rolls: California, Vegetable, Spicy Tuna and Spicy Salmon (regularly about $9.49 to $10.49), in store, while supplies last", "Southeast & Mid-Atlantic; seen in store October 2, 2026"],
    ["Wednesday", "Hy-Vee", "Buy one Nori Sushi, get one free, limit 4 (Daily Dining Deals ad, through January 3, 2027)", "Midwest; each store posts its own ad"],
    ["Wednesday", "H-E-B", "Select Sushiya rolls $7; best on rolls that are normally $9 to $11", "Texas"],
    ["Wednesday", "Meijer", "Select rolls $5.99 (recently raised from $5)", "Midwest; participating stores"],
    ["Wednesday", "ShopRite", "Select rolls $5.99", "NJ, NY, PA, CT, DE & MD; store-run"],
    ["Wednesday", "Stop & Shop", "Red Label sushi $5.99", "Northeast; participating stores"],
    ["Wednesday", "Giant Food", "Select Hissho rolls reported at $5.99 (not confirmed by Giant; check your store)", "DC, MD, VA & DE"],
    ["Wednesday", "Giant Eagle / Market District", "Select sushi about $5, some stores 4 to 7 PM only", "PA, OH, WV, MD & IN; participating stores"],
    ["Friday", "Whole Foods Market", "Sushi Friday discount needs a paid Amazon Prime membership; the guide lists no-membership alternatives", "National"],
    ["No deal day", "Wegmans", "California roll $6.99 every day at the Reston, VA store; no weekly sushi price", "Northeast & Mid-Atlantic"],
    ["Every week", "Publix deli", "Sub of the Week: $2 off the featured whole sub", "FL & Southeast; counter, online or app"],
  ];
  // Internal links (Search Console, 2026-10-12: these store guides were in the sitemap but linked from
  // nowhere, so Google left them "discovered, not indexed"). Keyed by day|store as written above.
  const SUSHI_LINKS = {
    "Wednesday|Publix": "publix-5-sushi-wednesday", "Wednesday|Sprouts": "sprouts-sushi-wednesday",
    "Wednesday|Kroger family (Fry's, King Soopers, Fred Meyer, Smith's, QFC)": "kroger-sushi-wednesday",
    "Wednesday|Hannaford": "hannaford-sushi-wednesday", "Tuesday|Dierbergs": "dierbergs-sushi-tuesday",
    "Friday|Safeway / Albertsons": "safeway-5-friday-sushi", "Friday|Harris Teeter": "harris-teeter-5-sushi-friday",
    "Wednesday|Hy-Vee": "hy-vee-sushi-wednesday", "Wednesday|H-E-B": "heb-sushi-wednesday", "Wednesday|Meijer": "meijer-sushi-wednesday",
    "Wednesday|ShopRite": "shoprite-sushi-wednesday", "Friday|Whole Foods Market": "whole-foods-sushi-friday",
    "Every day|Wegmans": "wegmans-sushi-prices", "Every week|Publix deli": "publix-sub-of-the-week",
  };
  const storeCell = r => { const s = SUSHI_LINKS[r[0] + "|" + r[1]]; return s ? `<a href="/${s}">${esc(r[1])}</a>` : esc(r[1]); };
  const tableRows = ROWS.map(r => `<tr><td>${esc(r[0])}</td><td>${storeCell(r)}</td><td>${esc(r[2])}</td><td>${esc(r[3])}</td></tr>`).join("\n");
  const ld = { "@context": "https://schema.org", "@type": "ItemList", "name": "Weekly grocery store sushi days", "numberOfItems": ROWS.length,
    "itemListElement": ROWS.map((r, i) => ({ "@type": "ListItem", "position": i + 1, "name": `${r[0]}: ${r[1]}: ${r[2]}` })) };
  const todaysBlock = todays.length
    ? `<h2 style="font-size:19px;margin:26px 2px 8px">Verified sushi &amp; poke deals live today</h2><div class="grid">${groupCards(todays)}</div>`
    : `<div class="note">No restaurant sushi deals passed verification today: the weekly grocery sushi days above are the reliable baseline, and each one appears in the daily deal list on its day.</div>`;
  return `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="apple-itunes-app" content="app-id=6802622518">
<meta name="robots" content="max-image-preview:large">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${SITE}/sushi-deals">
${HEAD_COMMON}
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${SITE}/sushi-deals">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" type="image/svg+xml" href="/favicon.svg"><link rel="icon" type="image/png" href="/favicon.png"><link rel="preconnect" href="https://www.google.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="preload" as="style" href="https://fonts.googleapis.com/css2?family=Poppins:wght@600;700&display=swap" onload="this.onload=null;this.rel='stylesheet'"><noscript><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Poppins:wght@600;700&display=swap"></noscript><script>(function(){try{if(localStorage.getItem("db_theme")==="dark")document.documentElement.removeAttribute("data-theme")}catch(e){}})()</script>
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="#f2f6f2">
${OG_IMG("sushi-deals")}
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<script type="application/ld+json">${JSON.stringify(ld)}</script>
${freshLdFor(title)}
${crumbScript("Sushi Deals", "sushi-deals")}
<style>${CHAIN_CSS}
.tblwrap{overflow-x:auto;margin-top:14px}.tbl{width:100%;border-collapse:collapse;font-size:13px;line-height:1.5}.tbl th,.tbl td{border:1px solid var(--line);padding:8px 10px;text-align:left;vertical-align:top}.tbl th{background:var(--card2);color:var(--ink)}.tbl td{color:var(--muted)}.tbl td:first-child{color:var(--accent2);font-weight:700;white-space:nowrap}</style>
<script data-goatcounter="https://dailybite.goatcounter.com/count" async src="https://gc.zgo.at/count.js"></script>
</head>
<body><button id="themetog" class="themetog" type="button" aria-label="Toggle light or dark mode">◐</button><script>document.getElementById("themetog").onclick=function(){var h=document.documentElement,l=h.getAttribute("data-theme")==="light",m=document.querySelector("meta[name=theme-color]");try{if(l){h.removeAttribute("data-theme");localStorage.setItem("db_theme","dark")}else{h.setAttribute("data-theme","light");localStorage.setItem("db_theme","light")}}catch(e){}if(m)m.content=l?"#0e1310":"#f2f6f2"};</script>
<header><div class="logo"><a href="/"><img src="/logo.svg" alt="DailyBite logo" width="36" height="36"><b>Daily<span>Bite</span></b></a></div></header>
<div class="wrap">
  <div class="date">Updated ${esc(prettyDate)}</div>
  <h1>Grocery Store Sushi Days: $5 Sushi, by Day of the Week</h1>
  <p class="tag">Most big grocery chains run one day a week when fresh-made sushi from the in-store counter drops to about $5: usually a third to half off the everyday price. We verify these weekly and list each one in the daily deal feed on its day. Prices and participation vary by store and division, and rolls sell out: go early, and check your store's weekly ad.</p>
  <div class="tblwrap"><table class="tbl"><tr><th>Day</th><th>Store</th><th>The deal</th><th>Where / what you need</th></tr>
${tableRows}
</table></div>
  <div class="note">Good to know: most grocery sushi counters are run by dedicated sushi companies (AFC, Snowfox, Zenshi, Hissho) and rolls are made fresh that day, not factory-packed. Sushi-day pricing is while supplies last, and selection is usually the classics: California, spicy tuna, shrimp, and veggie rolls.</div>
  ${todaysBlock}
  ${EMAIL_CAPTURE}
  <nav class="chains"><strong>Sushi &amp; poke pages:</strong> <a href="/kura-sushi-deals">Kura Sushi</a> &middot; <a href="/pokeworks-deals">Pokeworks</a> &middot; <a href="/sarku-japan-deals">Sarku Japan</a> &middot; <a href="/publix-deals">Publix</a> &middot; <a href="/kroger-deals">Kroger</a> &middot; <a href="/sprouts-deals">Sprouts</a> &middot; <a href="/safeway-deals">Safeway</a> &middot; <a href="/harris-teeter-deals">Harris Teeter</a> &middot; <a href="/">All of today&#39;s deals</a></nav>
  <nav class="chains"><strong>More:</strong> <a href="/food-deals-by-day">Deals by day of the week</a></nav>
  ${GUIDES_NAV}
  ${REWARDS_NAV}
</div>
<footer>DailyBite is updated daily and is not affiliated with any store or restaurant.${AFF_NOTE} <a href="/about">About</a> &middot; <a href="/app">iPhone app</a> &middot; <a href="/press">Press</a> &middot; <a href="/privacy">Privacy &amp; Disclosures</a> &middot; <a href="https://www.instagram.com/dailybitedeals" target="_blank" rel="noopener">Instagram</a> &middot; <a href="https://www.pinterest.com/dailybitedeals/" target="_blank" rel="noopener">Pinterest</a> &middot; <a href="https://www.tiktok.com/@dailybitedeals" target="_blank" rel="noopener">TikTok</a> &middot; <a href="https://apps.apple.com/us/app/dailybite-healthy-food-deals/id6802622518" target="_blank" rel="noopener">Get the iOS app</a></footer>
${ENDS_SCRIPT}
</body>
</html>`;
}

function freeFoodPage(deals) {
  const free = deals.filter(d => (d.tags || []).includes("free"));
  const rest = deals.filter(d => !(d.tags || []).includes("free")).sort((a, b) => b.value - a.value).slice(0, 8);
  const title = free.length
    ? `Free Food Today: ${free.length} Verified Freebie${free.length > 1 ? "s" : ""} & Cheap Deals (Updated ${prettyDate})`
    : `Free & Nearly-Free Fast Food Today (Updated ${prettyDate})`;
  const desc = free.length
    ? `${free.length} verified free food deals available today: ${free.slice(0, 2).map(d => d.deal).join("; ")}. Updated every morning: no signups, no points, no fine print.`
    : `Today's best verified food deals, updated every morning. No signups, no points, no fine print.`;
  const sec1 = free.length ? `<h2 style="font-size:19px;margin:20px 2px 8px">Free right now</h2><div class="grid">${groupCards(free)}</div>` : "";
  const sec2 = rest.length ? `<h2 style="font-size:19px;margin:24px 2px 8px">Nearly free: today's best cheap deals</h2><div class="grid">${groupCards(rest)}</div>` : "";
  return `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">\n<meta name="apple-itunes-app" content="app-id=6802622518"><meta name="robots" content="max-image-preview:large">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${SITE}/free-food-today">
${HEAD_COMMON}
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${SITE}/free-food-today">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" type="image/svg+xml" href="/favicon.svg"><link rel="icon" type="image/png" href="/favicon.png"><link rel="preconnect" href="https://www.google.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="preload" as="style" href="https://fonts.googleapis.com/css2?family=Poppins:wght@600;700&display=swap" onload="this.onload=null;this.rel='stylesheet'"><noscript><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Poppins:wght@600;700&display=swap"></noscript><script>(function(){try{if(localStorage.getItem("db_theme")==="dark")document.documentElement.removeAttribute("data-theme")}catch(e){}})()</script>
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="#f2f6f2">
${OG_IMG("free-food-today")}
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
${freshLdFor(title)}
${crumbScript("Free Food Today", "free-food-today")}
<style>${CHAIN_CSS}</style>
<script data-goatcounter="https://dailybite.goatcounter.com/count" async src="https://gc.zgo.at/count.js"></script>
</head>
<body><button id="themetog" class="themetog" type="button" aria-label="Toggle light or dark mode">◐</button><script>document.getElementById("themetog").onclick=function(){var h=document.documentElement,l=h.getAttribute("data-theme")==="light",m=document.querySelector("meta[name=theme-color]");try{if(l){h.removeAttribute("data-theme");localStorage.setItem("db_theme","dark")}else{h.setAttribute("data-theme","light");localStorage.setItem("db_theme","light")}}catch(e){}if(m)m.content=l?"#0e1310":"#f2f6f2"};</script>
<header><div class="logo"><a href="/"><img src="/logo.svg" alt="DailyBite logo" width="36" height="36"><b>Daily<span>Bite</span></b></a></div></header>
<div class="wrap">
  <div class="date">Updated ${esc(prettyDate)}</div>
  <h1>Free Food Today</h1>
  <p class="tag">${free.length ? "Every freebie below is verified this morning and claimable by anyone on a single visit: no signups, no points, no fine print." : "Nothing is strictly $0 at national chains right now: true freebies appear here the moment they drop. Below: today&#39;s closest-to-free deals, every one verified this morning."}</p>
  ${sec1}
  ${EMAIL_CAPTURE}
  ${sec2}
    <nav class="chains"><strong>More:</strong> <a href="/">All of today&#39;s deals</a> &middot; <a href="/food-deals-by-day">Deals by day of the week</a></nav>\n  ${GUIDES_NAV}
  ${REWARDS_NAV}
</div>
<footer>DailyBite is updated daily.${AFF_NOTE} <a href="/about">About</a> &middot; <a href="/app">iPhone app</a> &middot; <a href="/press">Press</a> &middot; <a href="/privacy">Privacy &amp; Disclosures</a> &middot; <a href="https://www.instagram.com/dailybitedeals" target="_blank" rel="noopener">Instagram</a> &middot; <a href="https://www.pinterest.com/dailybitedeals/" target="_blank" rel="noopener">Pinterest</a> &middot; <a href="https://www.tiktok.com/@dailybitedeals" target="_blank" rel="noopener">TikTok</a> &middot; <a href="https://apps.apple.com/us/app/dailybite-healthy-food-deals/id6802622518" target="_blank" rel="noopener">Get the iOS app</a></footer>
${ENDS_SCRIPT}
</body>
</html>`;
}

function rssFeed(deals) {
  // This feed doubles as the source for the daily subscriber email (RSS-to-email
  // campaign): date-suffixed GUIDs make each morning's deals count as NEW items,
  // so the campaign sends one digest per day containing the full current list.
  // Top Picks lead, each item links to its chain page, regional deals say so.
  const chainLink = (brand) => {
    const b = norm(brand);
    const c = CHAINS.find(x => { const n = norm(x.name); return b.includes(n) || n.includes(b); });
    return c ? `${SITE}/${c.slug}` : `${SITE}/`;
  };
  const ordered = [...deals].sort((a, b) => (b.best ? 1 : 0) - (a.best ? 1 : 0) || (b.value || 0) - (a.value || 0));
  const items = ordered.map(d => `  <item>
    <title>${d.best ? "Top Pick: " : ""}${esc(d.brand)}: ${esc(d.deal)}</title>
    <link>${chainLink(d.brand)}</link>
    <guid isPermaLink="false">${esc(d.brand)}-${esc(d.deal).slice(0, 40)}-${iso}</guid>
    <pubDate>${new Date().toUTCString()}</pubDate>
    <description>${esc(d.desc)}${d.region && d.region !== "National" ? " (" + esc(d.region) + " only)" : ""} (${esc(d.expires)})</description>
  </item>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>DailyBite: Daily Healthy Food Deals</title>
  <link>${SITE}</link>
  <atom:link href="${SITE}/feed.xml" rel="self" type="application/rss+xml"/>
  <description>The best verified healthy food deals, updated every morning.</description>
  <language>en-us</language>
  <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
${items}
</channel>
</rss>
`;
}

const DAYS = ["monday","tuesday","wednesday","thursday","friday","saturday","sunday"];

// Public verification log (growth plan Fix 5, 2026-08-28): nobody in this niche shows
// their work. This page is the crawlable, dated proof of the daily checks: it converts
// skeptical visitors and gives Google a growing record of genuine freshness.
function verificationLogPage(entries) {
  const title = "The DailyBite Verification Log: Every Daily Check, Dated";
  const desc = `Public proof of the daily deal verification: ${entries.length} logged morning checks, newest ${prettyDate}. Every deal on DailyBite is re-verified each morning; this is the record.`;
  const rows = entries.map(e => `<tr><td>${esc(e.d)}</td><td>${esc(e.t)}</td><td>${e.n} deals verified</td></tr>`).join("\n");
  return `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="apple-itunes-app" content="app-id=6802622518">
<meta name="robots" content="max-image-preview:large">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${SITE}/verification-log">
${HEAD_COMMON}
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${SITE}/verification-log">
<meta name="twitter:card" content="summary_large_image">
${OG_IMG("verification-log")}
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<link rel="icon" type="image/svg+xml" href="/favicon.svg"><link rel="icon" type="image/png" href="/favicon.png"><link rel="preconnect" href="https://www.google.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="preload" as="style" href="https://fonts.googleapis.com/css2?family=Poppins:wght@600;700&display=swap" onload="this.onload=null;this.rel='stylesheet'"><noscript><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Poppins:wght@600;700&display=swap"></noscript><script>(function(){try{if(localStorage.getItem("db_theme")==="dark")document.documentElement.removeAttribute("data-theme")}catch(e){}})()</script>
<meta name="theme-color" content="#f2f6f2">
${freshLdFor(title)}
${crumbScript("Verification Log", "verification-log")}
<style>${CHAIN_CSS}
.tblwrap{overflow-x:auto;margin-top:14px}.tbl{width:100%;border-collapse:collapse;font-size:13px;line-height:1.5}.tbl th,.tbl td{border:1px solid var(--line);padding:8px 10px;text-align:left}.tbl th{background:var(--card2);color:var(--ink)}.tbl td{color:var(--muted)}.tbl td:first-child{color:var(--accent2);font-weight:700;white-space:nowrap}</style>
<script data-goatcounter="https://dailybite.goatcounter.com/count" async src="https://gc.zgo.at/count.js"></script>
</head>
<body><button id="themetog" class="themetog" type="button" aria-label="Toggle light or dark mode">◐</button><script>document.getElementById("themetog").onclick=function(){var h=document.documentElement,l=h.getAttribute("data-theme")==="light",m=document.querySelector("meta[name=theme-color]");try{if(l){h.removeAttribute("data-theme");localStorage.setItem("db_theme","dark")}else{h.setAttribute("data-theme","light");localStorage.setItem("db_theme","light")}}catch(e){}if(m)m.content=l?"#0e1310":"#f2f6f2"};</script>
<header><div class="logo"><a href="/"><img src="/logo.svg" alt="DailyBite logo" width="36" height="36"><b>Daily<span>Bite</span></b></a></div></header>
<div class="wrap">
  <div class="date">Updated ${esc(prettyDate)}</div>
  <h1>The Verification Log</h1>
  <p class="tag">Every morning, an automated check re-verifies every deal on DailyBite against official sources: expired offers are dropped, prices are confirmed, and anything that can't be verified never publishes. Most deal sites ask you to trust that. We'd rather show the receipts: below is the dated record of every daily check.</p>
  <div class="tblwrap"><table class="tbl"><tr><th>Date</th><th>Checked at</th><th>Result</th></tr>
${rows}
</table></div>
  <div class="note">How to read this: "deals verified" is the count that passed every check that morning (stated dollars, active today, approved healthier chains only). The count varies day to day because we only list what's verifiably true: a smaller honest list over a padded one, every time.</div>
  <nav class="chains"><strong>More:</strong> <a href="/">Today&#39;s deals</a> &middot; <a href="/sushi-deals">Sushi Deals</a> &middot; <a href="/free-food-today">Free Food Today</a> &middot; <a href="/about">About</a></nav>
</div>
<footer>DailyBite is updated daily and is not affiliated with any restaurant.${AFF_NOTE} <a href="/about">About</a> &middot; <a href="/app">iPhone app</a> &middot; <a href="/press">Press</a> &middot; <a href="/privacy">Privacy &amp; Disclosures</a> &middot; <a href="https://apps.apple.com/us/app/dailybite-healthy-food-deals/id6802622518" target="_blank" rel="noopener">Get the iOS app</a></footer>
${ENDS_SCRIPT}
</body>
</html>`;
}

// Food holidays: pages publish 21 days before the date and stay until 2 days after.
// Healthy-fit calendar only (owner whitelist, 2026-08-10): no burger/dessert holidays.
const HOLIDAYS = [
  // National Coffee Day removed 2026-09-24 (owner): coffee-chain promos are mostly sugary drinks and off-brand here. /national-coffee-day-deals now redirects home.
  { slug: "national-taco-day-deals", name: "National Taco Day", date: "2026-10-06", emoji: "", kw: /taco/i,
    blurb: "National Taco Day now lands on the first Tuesday of October: expect taco specials across chains, and Tijuana Flats' Taco Tuesdaze stacks right on top of it." },
  // Added 2026-09-26 (traffic: each of these has a yearly search spike and fits the healthy-only roster).
  { slug: "world-vegetarian-day-deals", name: "World Vegetarian Day", date: "2026-10-01", emoji: "", kw: /vegetarian|vegan|plant[- ]based|veggie|tofu|sofritas|meatless/i,
    blurb: "October 1 is World Vegetarian Day and the start of Vegetarian Awareness Month: bowl and salad chains such as Sweetgreen, CAVA, Just Salad and Chipotle (Sofritas) are where plant-based specials tend to show up, alongside grocery hot bars and salad counters." },
  { slug: "national-pasta-day-deals", name: "National Pasta Day", date: "2026-10-17", emoji: "", kw: /pasta|noodle|penne|spaghetti|fettuccine|mac and cheese|macaroni/i,
    blurb: "October 17 is National Pasta Day: Noodles & Company is the chain to watch for a rewards offer or limited-time bowl, and grocery hot bars and prepared-food counters often discount pasta trays and bowls for the day." },
  { slug: "chipotle-boorito-halloween-deals", name: "Halloween (Chipotle Boorito)", date: "2026-10-31", emoji: "", kw: /boorito|halloween|costume/i,
    blurb: "Halloween is Chipotle Boorito day. Chipotle confirmed on September 28, 2026 that Boorito returns on Halloween with an in-restaurant entree offer, with details to be announced later in October; the 2026 price, hours and Rewards terms are not yet announced. Last year (October 31, 2025), Chipotle Rewards members (free to join) in costume who scanned at checkout from 3 p.m. to close got a $6 entree, in restaurant only, one per guest. Verified 2026 terms appear here the day Chipotle posts them." },
  { slug: "national-sandwich-day-deals", name: "National Sandwich Day", date: "2026-11-03", emoji: "", kw: /sandwich|\bsub\b|footlong|hoagie/i,
    blurb: "November 3 brings sandwich deals from Subway, Potbelly, Panera and more: BOGOs and promo codes are the usual pattern." },
  { slug: "veterans-day-free-meals", name: "Veterans Day", date: "2026-11-11", emoji: "", kw: /veteran|military|armed forces|service member|active[- ]duty/i,
    blurb: "On November 11, chains thank veterans and active-duty service members with free or discounted meals, usually with a military ID: Chipotle's buy-one-get-one for military has run every year for a decade, Starbucks pours a free tall brewed coffee for veterans, service members and military spouses, and fast-casual and grocery chains add their own offers. Deals below are for the eligible guest and are verified as they are announced." },
  { slug: "black-friday-cyber-monday-food-deals", name: "Black Friday & Cyber Monday", date: "2026-11-27", emoji: "", kw: /black friday|cyber monday|cyber week|gift card|bonus card/i,
    blurb: "Black Friday through Cyber Monday is when healthy chains run app promo codes and gift-card bonuses: in past years Chipotle posted a Cyber Monday delivery code and Panera and Subway ran bonus-card offers on gift-card purchases. Only announced, verified offers are listed here." },
  { slug: "el-pollo-loco-12-days-of-deals", name: "El Pollo Loco 12 Days of Deals", date: "2026-12-01", emoji: "", kw: /12 days|twelve days|el pollo loco/i,
    blurb: "El Pollo Loco has opened December with a 12 Days of Deals run for Loco Rewards members (free to join) in recent years: a different fire-grilled chicken offer each day in the app. Each day's verified offer appears here when it goes live." },
  { slug: "international-sushi-day-deals", name: "International Sushi Day", date: "2027-06-18", emoji: "", kw: /sushi|poke|\broll\b/i,
    blurb: "June 18 is sushi's big day: look for roll specials at sushi chains and grocery sushi counters, on top of the weekly $5 sushi days." },
  { slug: "national-smoothie-day-deals", name: "National Smoothie Day", date: "2027-06-21", emoji: "", kw: /smoothie/i,
    blurb: "June 21 is National Smoothie Day: Smoothie King, Tropical Smoothie Cafe and Jamba have all run freebies or steep discounts on the day in past years." },
  { slug: "national-avocado-day-deals", name: "National Avocado Day", date: "2027-07-31", emoji: "", kw: /avocado|guac/i,
    blurb: "July 31 is National Avocado Day: free guac at Mexican chains and avocado add-ons at bowl and poke spots are the classic offers." },
];

function holidayPage(h, deals) {
  const matched = deals.filter(d => h.kw.test(d.deal + " " + d.desc));
  const rest = deals.filter(d => !matched.includes(d)).sort((a, b) => (b.value || 0) - (a.value || 0)).slice(0, 6);
  const dt = new Date(h.date + "T12:00:00");
  const pretty = dt.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const title = `${h.name} ${dt.getFullYear()} Deals & Freebies (${pretty})`;
  const desc = `${h.name} is ${pretty}. ${h.blurb} Verified deals list, updated every morning.`;
  const isDay = iso === h.date;
  const matchedBlock = matched.length
    ? `<h2 style="font-size:18px;margin:26px 2px 4px">Deals live right now</h2><div class="grid">${groupCards(matched)}</div>`
    : `<div class="empty">${isDay ? "We're re-checking deals throughout the morning: check back shortly." : `Chains usually announce their ${esc(h.name)} specials in the final days before ${esc(pretty)}. We re-check every morning and verified deals will appear here the moment they're live.`}</div>`;
  const ld = { "@context": "https://schema.org", "@type": "ItemList", "name": `${h.name} deals`, "numberOfItems": matched.length,
    "itemListElement": matched.map((d, i) => ({ "@type": "ListItem", "position": i + 1, "name": d.deal, "url": d.url })) };
  return `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">\n<meta name="apple-itunes-app" content="app-id=6802622518"><meta name="robots" content="max-image-preview:large">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="https://dailybitedeals.com/${h.slug}">
${HEAD_COMMON}
<link rel="icon" type="image/svg+xml" href="/favicon.svg"><link rel="icon" type="image/png" href="/favicon.png"><link rel="preconnect" href="https://www.google.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="preload" as="style" href="https://fonts.googleapis.com/css2?family=Poppins:wght@600;700&display=swap" onload="this.onload=null;this.rel='stylesheet'"><noscript><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Poppins:wght@600;700&display=swap"></noscript><script>(function(){try{if(localStorage.getItem("db_theme")==="dark")document.documentElement.removeAttribute("data-theme")}catch(e){}})()</script>
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="article">
<meta property="og:url" content="${SITE}/${h.slug}">
<meta name="twitter:card" content="summary_large_image">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="#f2f6f2">
${OG_IMG(h.slug)}
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
${matched.length ? `<script type="application/ld+json">${JSON.stringify(ld)}</script>` : ""}
${freshLdFor(title)}
${crumbScript(h.name + " Deals", h.slug)}
<style>${CHAIN_CSS}</style>
<script data-goatcounter="https://dailybite.goatcounter.com/count" async src="https://gc.zgo.at/count.js"></script>
</head>
<body><button id="themetog" class="themetog" type="button" aria-label="Toggle light or dark mode">◐</button><script>document.getElementById("themetog").onclick=function(){var h=document.documentElement,l=h.getAttribute("data-theme")==="light",m=document.querySelector("meta[name=theme-color]");try{if(l){h.removeAttribute("data-theme");localStorage.setItem("db_theme","dark")}else{h.setAttribute("data-theme","light");localStorage.setItem("db_theme","light")}}catch(e){}if(m)m.content=l?"#0e1310":"#f2f6f2"};</script>
<header><div class="logo"><a href="/"><img src="/logo.svg" alt="DailyBite logo" width="36" height="36"><b>Daily<span>Bite</span></b></a></div></header>
<div class="wrap">
<span class="date">Updated ${prettyDate}</span>
<h1>${esc(h.name)} Deals: ${esc(pretty)}</h1>
<p class="tag">${esc(h.blurb)}</p>
${matchedBlock}
<h2 style="font-size:18px;margin:26px 2px 4px">More verified deals today</h2>
<div class="grid">${groupCards(rest)}</div>
<div class="note">Bookmark this page: it re-checks and updates every morning through ${esc(pretty)}. For everything else, see <a style="color:var(--accent2)" href="/">all of today&#39;s deals</a>.</div>
<nav class="chains"><strong>More:</strong> <a href="/">All of today&#39;s deals</a> &middot; <a href="/free-food-today">Free Food Today</a></nav>
</div>
<footer>DailyBite is updated daily.${AFF_NOTE} <a href="/about">About</a> &middot; <a href="/app">iPhone app</a> &middot; <a href="/press">Press</a> &middot; <a href="/privacy">Privacy &amp; Disclosures</a> &middot; <a href="https://www.instagram.com/dailybitedeals" target="_blank" rel="noopener">Instagram</a> &middot; <a href="https://www.pinterest.com/dailybitedeals/" target="_blank" rel="noopener">Pinterest</a> &middot; <a href="https://www.tiktok.com/@dailybitedeals" target="_blank" rel="noopener">TikTok</a> &middot; <a href="https://apps.apple.com/us/app/dailybite-healthy-food-deals/id6802622518" target="_blank" rel="noopener">Get the iOS app</a></footer>
${ENDS_SCRIPT}
</body>
</html>`;
}

// Guide links per day (2026-10-12): the day note is plain escaped text, so the store guides that
// belong to each day are linked on a line of their own under it.
const DAY_LINKS = {
  sunday: [["The Fresh Market $7 sushi", "fresh-market-7-dollar-meals"], ["Kids eat free", "kids-eat-free-healthy-restaurants"]],
  monday: [["Kids eat free", "kids-eat-free-healthy-restaurants"], ["Reston lunch specials", "reston-lunch-specials"]],
  tuesday: [["Taco Tuesday deals", "taco-tuesday-deals"], ["Dierbergs $6 Sushi Tuesday", "dierbergs-sushi-tuesday"], ["Tijuana Flats Taco Tuesdaze", "tijuana-flats-deals"]],
  wednesday: [["The Fresh Market $7 meals", "fresh-market-7-dollar-meals"], ["Publix", "publix-5-sushi-wednesday"], ["Sprouts", "sprouts-sushi-wednesday"], ["Kroger family", "kroger-sushi-wednesday"], ["Hannaford", "hannaford-sushi-wednesday"], ["Hy-Vee", "hy-vee-sushi-wednesday"], ["H-E-B", "heb-sushi-wednesday"], ["Meijer", "meijer-sushi-wednesday"], ["ShopRite", "shoprite-sushi-wednesday"]],
  thursday: [["The Fresh Market $7 roasted chicken", "fresh-market-7-dollar-meals"]],
  friday: [["Safeway $5 Friday", "safeway-5-friday-sushi"], ["Harris Teeter $6 sushi", "harris-teeter-5-sushi-friday"], ["Smoothie King Free Upsize Friday", "smoothie-king-free-upsize-friday"], ["Whole Foods Sushi Friday (needs Prime)", "whole-foods-sushi-friday"]],
  saturday: [["Every grocery sushi day", "sushi-deals"]],
};
const dayLinksHtml = day => { const l = DAY_LINKS[day]; return l && l.length ? `<p class="tag"><strong>Guides:</strong> ${l.map(([t, s]) => `<a href="/${s}">${esc(t)}</a>`).join(" &middot; ")}</p>` : ""; };
const DAY_NOTES = {
  monday: "Mondays are a reset day: weekend bundles disappear and app-only offers take over. Most app deal tabs refresh Monday morning, so check Chipotle and Chick-fil-A first for the week\u2019s new offers.",
  tuesday: "Tuesday is taco night: Tijuana Flats runs Taco Tuesdaze (two tacos, chips, and a drink for about $7.99) at participating FL & Southeast locations, and taco specials across chains make this one of the cheapest dinner nights of the week.",
  wednesday: "Wednesday is grocery sushi day almost everywhere: Publix, Food Lion, Weis and Hannaford run $5 select rolls, Lowes Foods $4.99, Sprouts $5 or $6, Kroger-family stores, Raley's and Heinen's $6, H-E-B $7, and Meijer, ShopRite, Earth Fare and Stop & Shop $5.99, while Hy-Vee runs buy one, get one free. All of it is at the in-store counter. Go before the lunch rush: the cheapest rolls sell out first.",
  thursday: "Chains tend to preview weekend offers on Thursdays: check the app deal tabs tonight for anything expiring Sunday.",
  friday: "Friday is grocery deal day: many Safeway and Albertsons divisions run $5 Friday on prepared foods like sushi and 8-piece chicken, Harris Teeter sells four Zenshi rolls for $6 on Fridays.",
  saturday: "Weekends skew toward family bundles and delivery-app promos: single-visit value boxes still apply, and breakfast deals run later than weekdays.",
  sunday: "Sunday is prep-for-the-week day: stack what\u2019s left of weekend offers, and remember most app deal tabs refresh Monday morning.",
};

function dayPage(day) {
  // 2026-09-08: the seven day-of-week pages were near-duplicates that Google left in
  // "discovered, currently not indexed"; they now redirect to the single by-day page.
  return redirectPage(null, `${SITE}/food-deals-by-day#${day}`);
}

// ---------------------------------------------------------------------------
// Query-targeted evergreen pages (owner request, 2026-09-08). Search Console's only
// impressions after three months were exact questions ("what is the $4.99 special at
// panera", "$5 sushi wednesday", "safeway $5 sushi", "5 dollar sushi friday"), and the
// daily list cannot rank for them: it changes every morning. Each page below answers ONE
// of those questions with the facts the daily refresh already re-verifies, carries FAQ
// schema, and shows the store's live deal when one is in today's feed.
// ---------------------------------------------------------------------------
function pageHead(title, desc, path, ld, extraCss = "") {
  return `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="apple-itunes-app" content="app-id=6802622518">
<meta name="robots" content="max-image-preview:large">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${SITE}/${path}">
${HEAD_COMMON}
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="article">
<meta property="og:url" content="${SITE}/${path}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" type="image/svg+xml" href="/favicon.svg"><link rel="icon" type="image/png" href="/favicon.png"><link rel="preconnect" href="https://www.google.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="preload" as="style" href="https://fonts.googleapis.com/css2?family=Poppins:wght@600;700&display=swap" onload="this.onload=null;this.rel='stylesheet'"><noscript><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Poppins:wght@600;700&display=swap"></noscript><script>(function(){try{if(localStorage.getItem("db_theme")==="dark")document.documentElement.removeAttribute("data-theme")}catch(e){}})()</script>
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="#f2f6f2">
${OG_IMG(path)}
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
${ld.map(x => `<script type="application/ld+json">${JSON.stringify(x)}</script>`).join("\n")}
${freshLdFor(title)}
${crumbScript(String(title).split(":")[0].trim(), path)}
<style>${CHAIN_CSS}
.facts{display:grid;grid-template-columns:max-content 1fr;gap:8px 14px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 16px;margin:14px 0;font-size:14px;line-height:1.5}.facts b{color:var(--accent2)}.facts span{color:var(--ink)}@media(max-width:520px){.facts{grid-template-columns:1fr;gap:4px}}
.faq{margin-top:10px}.faq h3{font-size:15px;margin:16px 2px 4px}.faq p{color:var(--muted);font-size:14px;line-height:1.55;margin:0 2px}.answer{font-size:16px;line-height:1.55;color:var(--ink);margin:12px 2px}
.quick{font-size:15px;line-height:1.55;color:var(--ink);background:var(--card);border-left:3px solid var(--accent);border-radius:0 10px 10px 0;padding:10px 14px;margin:10px 0 4px}.prose p{color:var(--muted);font-size:14px;line-height:1.6;margin:8px 2px}.prose h2{font-size:19px;margin:24px 2px 6px}${extraCss}</style>
<script data-goatcounter="https://dailybite.goatcounter.com/count" async src="https://gc.zgo.at/count.js"></script>
</head>
<body><button id="themetog" class="themetog" type="button" aria-label="Toggle light or dark mode">◐</button><script>document.getElementById("themetog").onclick=function(){var h=document.documentElement,l=h.getAttribute("data-theme")==="light",m=document.querySelector("meta[name=theme-color]");try{if(l){h.removeAttribute("data-theme");localStorage.setItem("db_theme","dark")}else{h.setAttribute("data-theme","light");localStorage.setItem("db_theme","light")}}catch(e){}if(m)m.content=l?"#0e1310":"#f2f6f2"};</script>
<header><div class="logo"><a href="/"><img src="/logo.svg" alt="DailyBite logo" width="36" height="36"><b>Daily<span>Bite</span></b></a></div></header>
<div class="wrap">`;
}
const PAGE_FOOT = `</div>
<footer>DailyBite is updated daily and is not affiliated with any store or restaurant.${AFF_NOTE} <a href="/about">About</a> &middot; <a href="/app">iPhone app</a> &middot; <a href="/press">Press</a> &middot; <a href="/privacy">Privacy &amp; Disclosures</a> &middot; <a href="https://www.instagram.com/dailybitedeals" target="_blank" rel="noopener">Instagram</a> &middot; <a href="https://www.pinterest.com/dailybitedeals/" target="_blank" rel="noopener">Pinterest</a> &middot; <a href="https://apps.apple.com/us/app/dailybite-healthy-food-deals/id6802622518" target="_blank" rel="noopener">Get the iOS app</a></footer>
${ENDS_SCRIPT}
</body>
</html>`;

const EXPLAINERS = [
  { slug: "publix-5-sushi-wednesday", brand: "Publix", chainSlug: "publix-deals", day: 3,
    title: "Publix $5 Sushi Wednesday: Normal Prices and What You Save",
    h1: "Publix $5 Sushi Wednesday",
    desc: "Every Wednesday, Publix stores with a sushi counter sell select fresh-made rolls for $5 (regularly about $8 to $10). No coupon or app needed. See what each roll normally costs, from $7.99 to $11.49, so you pick the one that saves the most.",
    answer: "Every Wednesday, Publix stores with an in-store sushi counter sell select fresh-made rolls for <strong>$5 each</strong>, regularly about $8 to $10. The lineup is the classics: spicy tuna, California, spicy shrimp and similar rolls. No coupon, card or app is needed. It runs at participating stores across Florida and the Southeast, while supplies last.",
    facts: [["Day", "Every Wednesday, all day while supplies last"], ["Price", "$5 per select roll (regularly $7.99 to $9.99)"], ["Biggest saving", "Spicy tuna, normally $9.99"], ["What", "Select fresh-made classic rolls: spicy tuna, California, spicy shrimp and more"], ["Where", "Publix stores with a sushi counter: Florida and the Southeast"], ["What you need", "Nothing: no coupon, card or app"], ["Before you go", "Stores set this themselves, so check the sign on the sushi case. DailyBite lists it on Wednesdays"]],
    table: { head: ["Roll (10 pieces)", "Normal price", "Saved at $5"], rows: [["California", "$7.99", "$2.99"], ["Spicy salmon", "$9.49", "$4.49"], ["Spicy tuna", "$9.99", "$4.99"], ["Crunchy", "$9.99", "$4.99"], ["Crunchy shrimp tempura", "$11.49", "$6.49"]],
      note: "Normal prices read on publix.com on December 31, 2026, for the West River store in Tampa. Each store picks its own $5 rolls, and the crunchy and tempura rolls are often left out." },
    faq: [["Is Publix sushi $5 every Wednesday?", "Yes, at participating stores with a sushi counter. It is a standing weekly promotion, not a limited-time offer, though a few stores opt out or run it on different terms, so check the sushi case sign."],
      ["Which rolls are $5?", "Select classic rolls, typically spicy tuna, California and spicy shrimp, plus veggie and similar rolls depending on the store. Premium and specialty rolls and party platters are usually excluded."],
      ["Do I need a coupon or the Publix app?", "No. The $5 price is on the shelf tag at the counter. Nothing to clip or scan."],
      ["What time should I go?", "Counters make rolls fresh that morning and the $5 selection sells out at busy stores by early afternoon. Late morning to lunchtime is the safest window."],
      ["Does every Publix have a sushi counter?", "No. Most larger Florida and Southeast stores do; smaller stores may not. The store locator on publix.com lists departments, or call ahead."]],
    more: `<p>Grocery sushi counters are usually run by dedicated sushi companies, and the rolls are made fresh that day, not factory-packed. The Wednesday price is roughly a third to half off the everyday price, which makes it one of the best value healthy lunches in the Southeast. If Wednesday doesn't suit, <a href="/sushi-deals" style="color:var(--accent2)">other chains run their own sushi days</a>: Sprouts and Kroger on Wednesday, Safeway and Harris Teeter on Friday.</p>` },
  { slug: "sprouts-sushi-wednesday", brand: "Sprouts", chainSlug: "sprouts-deals", day: 3,
    title: "Sprouts Sushi Wednesday: $5 or $6 Rolls Every Week (2026)",
    h1: "Sprouts Sushi Wednesday",
    desc: "Every Wednesday, most Sprouts Farmers Market stores sell select sushi rolls for $5 or $6, regularly $7 to $10. No coupon or app needed. What's included and how it works.",
    answer: "Every Wednesday, most Sprouts Farmers Market locations sell select rolls from the in-store sushi case for <strong>$5 or $6 each</strong>, regularly $7 to $10. Sprouts' own sushi page and FAQ say $5 for select items; DailyBite was charged $6 at the Herndon, Virginia store in October 2026, so the price depends on the store. Walk in, pick a marked roll, and pay at the register. No coupon, card or app is needed.",
    facts: [["Day", "Every Wednesday, while supplies last"], ["Price", "$5 per select roll per Sprouts' own site; $6 at some stores (regularly $7 to $10)"], ["What", "Select rolls from the in-store sushi case"], ["Where", "Most Sprouts markets (the chain's own FAQ describes the promotion)"], ["What you need", "Nothing: no coupon, card or app"], ["Verified", "Price checked in store by DailyBite in October 2026; listed in the daily deal feed every Wednesday"]],
    faq: [["Which Sprouts rolls are on sale on Wednesday?", "Look for the marked rolls in the sushi case. Regular prices on Sprouts' own shop are $6.99 for veggie, $7.99 for California, $8.99 for Philadelphia or spicy California and $9.99 for spicy tuna, so spicy tuna saves the most when it is included."],
      ["Do I need a Sprouts account or coupon?", "No. The Wednesday price is applied at the register for the marked rolls."],
      ["Is it every Sprouts store?", "Most markets participate. A small number of stores without a sushi counter, or in select regions, may not, so check the case signage or ask the sushi staff."],
      ["When do the $5 rolls sell out?", "Rolls are made fresh in the morning; busy stores can run short of the $5 selection by mid-afternoon, so lunch is the safest time."]],
    more: `<p>Sprouts' online shop now lists its rolls under Hissho Sushi, while its FAQ still names Oumi. The Wednesday price works the same either way. See <a href="/sushi-deals" style="color:var(--accent2)">every grocery sushi day by weekday</a>, and today's live Sprouts deals on the <a href="/sprouts-deals" style="color:var(--accent2)">Sprouts page</a>.</p>` },
  { slug: "kroger-sushi-wednesday", brand: "Kroger", chainSlug: "kroger-deals", day: 3,
    title: "Kroger Sushi Wednesday: $6 'Wednesday Only' Rolls (2026)",
    h1: "Kroger Sushi Wednesday",
    desc: "Kroger-family stores run a Wednesday Only sushi promotion at their Snowfox and Zenshi counters: select rolls at a flat promo price, now $6. Which banners, which rolls, and whether you need a Kroger Plus card.",
    answer: "Kroger and its banner stores (Fred Meyer, Fry's, King Soopers, Smith's, QFC, Ralphs and others) run a <strong>Wednesday Only</strong> sushi promotion at their Snowfox and Zenshi counters: select rolls such as spicy tuna, California and Philly at a flat promo price, <strong>$6 a roll</strong> as of September 2026 (it was $5 through 2025). A free Kroger Plus card may be needed for the promo price in some divisions.",
    facts: [["Day", "Every Wednesday ('Wednesday Only' SKUs on kroger.com and in-store)"], ["Price", "$6 per select roll (was $5 until 2025)"], ["What", "Select Snowfox and Zenshi rolls: spicy tuna, California, Philly and similar"], ["Where", "Kroger, Fred Meyer, Fry's, King Soopers, Smith's, QFC, Ralphs and other Kroger banners with a sushi counter"], ["What you need", "Usually nothing; a free Kroger Plus card is required for the promo price at some stores"], ["Before you go", "Stores set this themselves, so check the sign on the sushi case. DailyBite lists it on Wednesdays"]],
    faq: [["Which Kroger stores have $5 sushi on Wednesday?", "Stores with an in-store Snowfox or Zenshi sushi counter across the Kroger family of banners. The promotion is chain-wide but the price and lineup are set by division, so a King Soopers and a Ralphs may differ."],
      ["Do I need a Kroger Plus card?", "Sometimes. In several divisions the Wednesday price is a card price; the card is free and can be created at the register or in the app in a minute."],
      ["Which rolls are included?", "The 'Wednesday Only' rolls are usually the classics: spicy tuna, California, Philadelphia and a veggie option. Premium rolls and platters are excluded."],
      ["Can I order it online?", "Kroger.com and the app list the Wednesday Only rolls for pickup in many divisions; availability depends on the store's counter hours."]],
    more: `<p>Kroger's counters are operated by Snowfox and Zenshi, two of the largest grocery sushi companies in the country, and rolls are made fresh each morning. Compare it with the other Wednesday sushi days on the <a href="/sushi-deals" style="color:var(--accent2)">grocery sushi guide</a>, and see the <a href="/kroger-deals" style="color:var(--accent2)">Kroger page</a> for anything else verified today.</p>` },
  { slug: "safeway-5-friday-sushi", brand: "Safeway", chainSlug: "safeway-deals", day: 5,
    title: "Safeway $5 Friday Sushi: How It Works, Which Rolls (2026)",
    h1: "Safeway $5 Friday: Sushi for $5",
    desc: "Some Safeway areas put fresh sushi on the $5 Friday list and many don't. Northern California had it for January 1 to 3, 2027. Which areas showed it, and how to check yours in a minute.",
    answer: "$5 Friday is a list of items that Safeway and its sister stores sell for $5, and in some areas it includes <strong>fresh sushi for $5</strong>. The list is set area by area. In the ads for the first week of January 2027, <strong>Northern California Safeway</strong> and <strong>Southern California Vons and Albertsons</strong> had $5 sushi. Safeway ads for Northern Virginia, Seattle, Denver and Phoenix did not. Check your weekly ad on Wednesday. You need a free for U account.",
    facts: [["Day", "Every Friday, while supplies last"], ["Price", "$5 per select sushi roll (regularly $8 to $10)"], ["What", "Select fresh sushi rolls plus other $5 Friday prepared foods; the lineup rotates weekly"], ["Where", "First week of January 2027: Northern California Safeway, plus Vons and Albertsons in Southern California. Not in the ads checked for Northern Virginia, Seattle, Denver or Phoenix"], ["What you need", "A free Safeway for U account in some divisions; the ad states it"], ["Verified", "December 31, 2026, in the official weekly ads"]],
    faq: [["Is Safeway sushi $5 every Friday?", "No. It depends on your area and the week. Check the weekly ad, which posts on Wednesday, for that Friday's list."],
      ["Do I need Safeway for U?", "Often yes: many divisions price $5 Friday items as member prices. The account is free and takes a minute to create in the app or at the register."],
      ["What else is $5 on Fridays?", "Typical lineups include an 8-piece chicken, a family-size salad, bakery items and sometimes a pizza. Sushi and the chicken are the reliable prepared-food picks."],
      ["Is it Safeway or Albertsons?", "Both. $5 Friday runs across the Albertsons Companies banners (Safeway, Albertsons, Vons, Tom Thumb, Randalls, Jewel-Osco, ACME, Shaw's) in the divisions that participate."],
      ["Is it Friday only?", "Usually. The Northern California ad for the first week of January 2027 ran it Friday through Sunday."]],
    more: `<p>If sushi is missing from your division's list one week, the <a href="/sushi-deals" style="color:var(--accent2)">grocery sushi guide</a> shows the other chains' days, and the <a href="/safeway-deals" style="color:var(--accent2)">Safeway page</a> carries whatever DailyBite verified today.</p>` },
  // Harris Teeter: the $5 price dated from the 2024 launch. The owner saw the current sign in a
  // Reston, VA store on 2026-10-02: Zenshi rolls, $6, four varieties. The slug keeps the old "5"
  // so the indexed URL does not break.
  { slug: "harris-teeter-5-sushi-friday", brand: "Harris Teeter", chainSlug: "harris-teeter-deals", day: 5,
    title: "Harris Teeter Sushi Friday: Four Zenshi Rolls for $6 Each, Was $5 (2026)",
    h1: "Harris Teeter $6 Sushi Friday",
    desc: "On Fridays, Harris Teeter sells four Zenshi rolls for $6 each: California, Vegetable, Spicy Tuna and Spicy Salmon, regularly about $9.49 to $10.49. Seen in store on October 2, 2026. Which rolls, where, and what you need.",
    answer: "On Fridays, Harris Teeter's in-store Zenshi sushi counters sell <strong>four rolls for $6 each: California, Vegetable, Spicy Tuna and Spicy Salmon</strong>. Regular prices on harristeeter.com run about $9.49 to $10.49, so the saving is $3.50 to $4.50 a roll. The price was $5 when the promotion launched in 2024; DailyBite's owner saw the $6 sign at the sushi case in a Reston, Virginia store on October 2, 2026.",
    facts: [["Day", "Every Friday, in store, while supplies last"], ["Price", "$6 per roll (regularly about $9.49 to $10.49)"], ["What", "California, Vegetable, Spicy Tuna and Spicy Salmon rolls from the Zenshi counter"], ["Where", "Harris Teeter stores with a sushi counter: Virginia, North and South Carolina, Maryland, DC, Delaware, Georgia and Florida"], ["What you need", "Harris Teeter promo prices are usually VIC card prices; the card is free and issued at the register"], ["Checked", "October 2, 2026, in store in Reston, Virginia (the sign at the sushi case); regular prices from harristeeter.com the same day"]],
    faq: [["Is Harris Teeter sushi still $5 on Friday?", "No. It is $6 a roll as of October 2026. The $5 price dates from the 2024 launch of Harris Teeter's $5 meal days, and older articles still quote it."],
      ["Which rolls are $6?", "Four Zenshi rolls: California, Vegetable, Spicy Tuna and Spicy Salmon. Other rolls, platters and combos stay at their regular price."],
      ["Do I need the VIC card?", "Harris Teeter's promo prices are normally VIC prices. The card is free, has no fees, and can be created at customer service or in the app in a minute. If the sign in your store says VIC, scan it at checkout."],
      ["Do all Harris Teeter stores do Sushi Friday?", "Stores with a Zenshi sushi counter. The weekly ad does not list it, so the sign at the case is the final word; a few markets may run it on different terms."],
      ["What time does it sell out?", "Counters make rolls in the morning, and Friday lunch is the peak. Late morning is the safest time; evening selection is thin at busy stores."]],
    more: `<p>For Northern Virginia, DC and the Carolinas, Friday is sushi day: Harris Teeter's $6 rolls, and Safeway's $5 Friday where that division runs it. Wednesday belongs to Publix, Sprouts, Hannaford and Kroger. The full weekly calendar is on the <a href="/sushi-deals" style="color:var(--accent2)">grocery sushi guide</a>; today's verified Harris Teeter deals are on the <a href="/harris-teeter-deals" style="color:var(--accent2)">Harris Teeter page</a>.</p>` },
  { slug: "panera-4-99-mix-and-match", brand: "Panera", chainSlug: "panera-deals", day: null,
    title: "What Is the $4.99 Special at Panera? Mix & Match (2026)",
    h1: "Panera's $4.99 Special: Mix & Match",
    desc: "Panera's $4.99 Mix & Match menu needs at least two items, so the real price is $9.98 with one free side. What's on it, how to order it, and how to keep it healthy.",
    answer: "Panera's $4.99 special is the <strong>Mix &amp; Match value menu</strong>: cups of soup, half salads and half sandwiches from a set list, <strong>$4.99 each</strong>. You have to order <strong>at least two</strong>, so the lowest price is <strong>$9.98</strong>. Each order comes with one free side: baguette, chips or an apple. It is an everyday menu at participating cafes.",
    facts: [["Price", "$4.99 per item, two items minimum ($9.98)"], ["Free side", "One per order: baguette, chips or an apple"], ["What", "Cups of soup, half salads and half sandwiches from an 11-item list (June 2026)"], ["When", "Every day, all day, at participating bakery-cafes"], ["How to order", "Order it as Mix & Match in the cafe, at the kiosk, in the app or online. No code and no substitutions; delivery can cost more"], ["Account needed", "No; a free MyPanera account is optional"], ["Verified", "Terms read in Panera's press releases, December 31, 2026. The latest one that states $4.99 is from June 2026, so check the price at your cafe"]],
    faq: [["Is the $4.99 deal at every Panera?", "It is a national menu at participating bakery-cafes. A small number of locations, and some airport and campus cafes, price differently, so check the menu board or app for your cafe."],
      ["Do I need the Panera app or MyPanera?", "No. The $4.99 price shows on the regular menu. The app is convenient for ordering ahead, and MyPanera is free, but neither is required."],
      ["What items are $4.99?", "A set list of half-size soups, half salads and half sandwiches, roughly ten items that rotate seasonally, such as Toasted Italiano and Fuji Apple Chicken salad. Full-size items and premium sandwiches are not included."],
      ["Can I buy just one item for $4.99?", "No. Panera's terms set a minimum of two different Mix & Match items, so an order starts at $9.98 before tax."],
      ["Is a side really free?", "Yes, one side per order: a baguette, chips or an apple. It is not one side for each item."],
      ["What's the cheapest filling meal?", "Two Mix & Match items, for example a half salad and a cup of soup with an apple, come to $9.98 before tax."]],
    more: `<p>This is the deal Panera searchers most often ask about, and it is one of the few standing value menus at a healthier chain. For today's verified Panera promo codes and app offers, which change more often than the value menu, see the <a href="/panera-deals" style="color:var(--accent2)">Panera page</a>.</p>` },
  { slug: "heb-sushi-wednesday", brand: "H-E-B", chainSlug: "heb-deals", day: 3,
    title: "H-E-B $7 Sushi Wednesday: Which Rolls Are Worth It",
    h1: "H-E-B $7 Sushi Wednesday",
    desc: "Some H-E-B rolls cost less than $7 every day, so the Wednesday price only helps on certain ones. Regular prices for 16 Sushiya rolls and what you save on each.",
    answer: "On Wednesdays, H-E-B's Sushiya counters sell <strong>select rolls for $7</strong>. Skip it for a California roll, which is <strong>$5.49 every day</strong>. The $7 price pays off on rolls that normally cost $8.99 to $10.99, such as Firecracker, Rio Grande, San Antonio or Rainbow, if your store includes them. No coupon or app is needed.",
    facts: [["Day", "Wednesdays, while supplies last"], ["Price", "$7 for select rolls"], ["Best saving", "Rolls that are normally $8.99 or more"], ["Not worth it", "California ($5.49), Spicy California ($5.99) and avocado cucumber ($4.99) cost less than $7 every day"], ["Where", "Texas H-E-B stores with a Sushiya counter. The rolls included vary by store"], ["Checked", "Regular prices read on heb.com on December 31, 2026. H-E-B doesn't post the $7 list online"]],
    table: { head: ["Roll (10 pieces)", "Regular price", "Saved at $7"], rows: [["Avocado cucumber", "$4.99", "None"], ["California", "$5.49", "None"], ["Spicy California", "$5.99", "None"], ["Philadelphia, imitation crab", "$5.99", "None"], ["Crunchy California", "$7.99", "$0.99"], ["Spicy tuna", "$7.99", "$0.99"], ["Philadelphia, smoked salmon", "$7.99", "$0.99"], ["Firecracker", "$8.99", "$1.99"], ["Rio Grande", "$8.99", "$1.99"], ["San Antonio", "$9.99", "$2.99"], ["Temptation", "$9.99", "$2.99"], ["Houstonian", "$9.99", "$2.99"], ["Gulf Coast", "$9.99", "$2.99"], ["Rainbow", "$10.99", "$3.99"], ["Austin", "$10.99", "$3.99"], ["Spicy Poke", "$10.99", "$3.99"]],
      note: "The saving applies only if your store includes that roll in the Wednesday price. Prices can differ by store." },
    faq: [["Is H-E-B sushi $5 or $7 on Wednesday?", "The Wednesday price is $7 for select rolls. Older posts mention $5. A plain California roll is $5.49 any day of the week."],
      ["Which rolls are $7?", "Your store decides, so look for the Wednesday sign on the Sushiya case. Combo packs and party trays are usually not included."],
      ["Is there a $7 Saturday too?", "H-E-B's coupon fine print mentions $7 Saturdays but doesn't say what is included. Ask at the counter before making a trip for it."],
      ["Do I need an H-E-B account or the app?", "No. The Wednesday price is on the case tag."]],
    more: `<p>For other stores and days, see <a href="/sushi-deals" style="color:var(--accent2)">every grocery sushi day by weekday</a>. H-E-B offers running today are on the <a href="/heb-deals" style="color:var(--accent2)">H-E-B page</a>.</p>` },  { slug: "hy-vee-sushi-wednesday", brand: "Hy-Vee", chainSlug: "hy-vee-deals", day: 3,
    title: "Hy-Vee Sushi Wednesday: Buy One Nori Sushi, Get One Free (2026)",
    h1: "Hy-Vee Sushi Wednesday",
    desc: "On Wednesdays, Hy-Vee's Daily Dining Deals ad lists Nori Sushi as buy one, get one free, limit 4, through January 3, 2027. How it works and how to check your store.",
    answer: "On Wednesdays, Hy-Vee's <strong>Daily Dining Deals</strong> ad lists Nori Sushi as <strong>buy one, get one free</strong>: all varieties, the free one of equal or lesser value, limit 4. The ad DailyBite read, for the Urbandale, Iowa store, is valid in store and for online orders through January 3, 2027. Each store posts its own ads, so check yours under Deals, then Weekly Ads, on hy-vee.com. The older $6 Wednesday roll price and the Friday buy one, get one 50% off deal are not in this ad.",
    facts: [["Day", "Wednesday"], ["Offer", "Buy one Nori Sushi, get one of equal or lesser value free, limit 4"], ["Runs", "Through January 3, 2027, per the Daily Dining Deals ad"], ["Where", "Hy-Vee stores that carry the Daily Dining Deals ad; each store posts its own"], ["What you need", "The ad lists no coupon or membership"], ["Verified", "Read on hy-vee.com on November 16, 2026 (Urbandale, Iowa store ad); listed in the daily deal feed on Wednesdays"]],
    faq: [["Is Hy-Vee sushi $5 or $6 on Wednesday?", "Not in the current ad. Since October 5, 2026 the Daily Dining Deals ad lists Wednesday Nori Sushi as buy one, get one free instead of a flat $6 price. Two rolls for the price of one works out cheaper per roll than the old price."],
      ["Does every Hy-Vee do it?", "Each store posts its own ads. Open your store on hy-vee.com, go to Deals, then Weekly Ads, and look for Daily Dining Deals."],
      ["Is there still a Friday sushi deal?", "The current Daily Dining Deals ad lists fish and chips and a rice bowl on Fridays, not sushi. The older buy one, get one 50% off Friday deal is not in it."],
      ["Do I need the Hy-Vee app?", "The ad does not ask for a coupon or a membership, and it says the offer is valid in store and for online orders."]],
    more: `<p>Hy-Vee's kitchens post weekly specials store by store, which is why DailyBite lists the sushi days as participating-store deals rather than chain-wide ones. The full weekly calendar is on the <a href="/sushi-deals" style="color:var(--accent2)">grocery sushi guide</a>; today's verified Hy-Vee deals are on the <a href="/hy-vee-deals" style="color:var(--accent2)">Hy-Vee page</a>.</p>` },
  { slug: "shoprite-sushi-wednesday", brand: "ShopRite", chainSlug: "shoprite-deals", day: 3,
    title: "ShopRite $5.99 Sushi Wednesday: What's Included & Which Stores (2026)",
    h1: "ShopRite $5.99 Sushi Wednesday",
    desc: "Every Wednesday, participating ShopRite stores sell select fresh sushi rolls for $5.99, regularly $8 to $10. Which rolls, which stores, and how it works.",
    answer: "Every Wednesday, participating ShopRite stores sell <strong>select fresh sushi rolls for $5.99</strong>, regularly $8 to $10: spicy crab, California, shrimp and similar rolls from the in-store counter. It is in-store only and needs no coupon or card. ShopRite stores are independently owned, so the deal is run store by store and the selection varies.",
    facts: [["Day", "Every Wednesday, while supplies last"], ["Price", "$5.99 per select roll (regularly $8 to $10)"], ["What", "Select fresh rolls from the in-store sushi counter"], ["Where", "Participating ShopRite stores in New Jersey, New York, Pennsylvania, Connecticut, Delaware and Maryland"], ["What you need", "Nothing: no coupon, card or app"], ["Before you go", "Stores set this themselves, so check the sign on the sushi case. DailyBite lists it on Wednesdays"]],
    faq: [["Is it every ShopRite?", "Most stores with a sushi counter run it, and many post it on their store Facebook pages each week, but because ShopRite is a cooperative of independent owners, a few stores skip it or price differently."],
      ["Which rolls are $5.99?", "Select rolls marked in the case, typically spicy crab, California, shrimp and veggie rolls. Specialty rolls and platters are excluded."],
      ["Do I need a Price Plus card?", "No. The Wednesday price is on the case tag. The free Price Plus card is only needed for digital coupons."],
      ["Is Stop & Shop's deal the same?", "Similar: Stop & Shop prices its Red Label sushi at $5.99 on Wednesdays at participating stores in the Northeast."]],
    more: `<p>Between ShopRite, Stop & Shop and Giant, Wednesday is sushi day across the Northeast and Mid-Atlantic. Compare every chain's day on the <a href="/sushi-deals" style="color:var(--accent2)">grocery sushi guide</a>; today's verified ShopRite deals are on the <a href="/shoprite-deals" style="color:var(--accent2)">ShopRite page</a>.</p>` },
  { slug: "meijer-sushi-wednesday", brand: "Meijer", chainSlug: "meijer-deals", day: 3,
    title: "Meijer Sushi Wednesday: $5.99 Select Rolls Every Week (2026)",
    h1: "Meijer Sushi Wednesday",
    desc: "Every Wednesday, participating Meijer stores sell select fresh sushi rolls for $5.99 (recently raised from $5). What's included and which stores.",
    answer: "Every Wednesday, participating Meijer stores sell <strong>select fresh sushi rolls for $5.99</strong>, a price that was $5 until recently. Rolls are made in store that day, the deal is a case price with no coupon or mPerks needed, and selection varies by store.",
    facts: [["Day", "Every Wednesday, while supplies last"], ["Price", "$5.99 per select roll (regularly $8 to $10); was $5 before the 2025 increase"], ["What", "Select fresh rolls from the in-store sushi counter"], ["Where", "Participating Meijer stores in Michigan, Ohio, Indiana, Illinois, Kentucky and Wisconsin"], ["What you need", "Nothing: no coupon, card or app"], ["Before you go", "Stores set this themselves, so check the sign on the sushi case. DailyBite lists it on Wednesdays"]],
    faq: [["Is Meijer sushi still $5 on Wednesday?", "No. Most stores now price the Wednesday special at $5.99. It is still roughly 40% off the everyday price."],
      ["Which rolls are included?", "Select rolls marked in the case, usually California, spicy tuna, salmon and veggie rolls. Premium rolls and platters are excluded."],
      ["Do I need mPerks?", "No. The Wednesday price is on the shelf tag. mPerks is only for digital coupons and rewards."],
      ["What time should I go?", "Rolls are made fresh in the morning and the $5.99 selection thins out by late afternoon, so lunch is safest."]],
    more: `<p>Meijer's sushi is made in store daily, which is why the Wednesday deal has a loyal following across the Midwest. See <a href="/sushi-deals" style="color:var(--accent2)">every grocery sushi day by weekday</a>, and today's verified Meijer deals on the <a href="/meijer-deals" style="color:var(--accent2)">Meijer page</a>.</p>` },
  { slug: "publix-sub-of-the-week", brand: "Publix", chainSlug: "publix-deals", day: null,
    title: "Publix Sub of the Week: How the $2-Off Deli Sub Deal Works (2026)",
    h1: "Publix Sub of the Week",
    desc: "Every week Publix takes $2 off one featured whole deli sub, in store, online or in the app. How to find this week's sub, example prices, and how to make it a healthy lunch.",
    answer: "Every week, Publix takes <strong>$2 off one featured whole deli sub</strong>: for example, the Boar's Head turkey sub was $9.49 instead of about $11.49 in the last week of December 2026. The featured sub changes with the weekly ad, you can customize it however you like, and it works at the counter, online and in the Publix app with no coupon.",
    facts: [["When", "Every week, all week; the featured sub changes with the weekly ad"], ["Price", "$2 off the featured whole sub (the turkey sub was $9.49 in late December 2026)"], ["What", "One featured whole sub each week, fully customizable (bread, cheese, toppings)"], ["Where", "Every Publix deli in Florida and the Southeast"], ["What you need", "Nothing: no coupon, card or app; ordering ahead in the app is optional"], ["Verified", "Re-checked weekly by DailyBite against the deli's weekly specials page"]],
    faq: [["How do I know which sub is on sale this week?", "Publix lists it on the deli weekly specials page at publix.com, in the weekly ad, and in the app's order-ahead deli section. The deal runs for the full ad week."],
      ["Can I customize the sub?", "Yes. The $2 discount applies to the featured sub regardless of bread, cheese and toppings, so you can build it your way."],
      ["Does it work on half subs?", "The discount is on the whole sub. A whole sub is two meals for most people, which is part of the value."],
      ["What's the healthiest way to order it?", "Whole wheat or multigrain bread, turkey or chicken, extra vegetables, and mustard or oil and vinegar instead of mayo keeps it around 600 to 700 calories for a whole sub."]],
    more: `<p>The Pub Sub is the Southeast's favorite lunch, and the weekly $2 discount is the only standing Publix deli deal besides <a href="/publix-5-sushi-wednesday" style="color:var(--accent2)">$5 Sushi Wednesday</a>. Today's verified Publix deals are on the <a href="/publix-deals" style="color:var(--accent2)">Publix page</a>.</p>` },
  // ---- Added 2026-10-02 (owner request: more store-specific pages). Every fact below was
  // checked that day against the source named in its "Checked" row. Chains whose sushi day
  // could NOT be confirmed on a current official page (Food Lion, Weis, Lowes Foods, Giant
  // Food, Stop & Shop) deliberately have no page. ----
  { slug: "hannaford-sushi-wednesday", brand: "Hannaford", day: 3,
    title: "Hannaford $5 Sushi Wednesday: Which Wago Rolls Are $5 (2026)",
    h1: "Hannaford $5 Sushi Wednesday",
    desc: "Every Wednesday, Hannaford's in-store Wago sushi counters sell select rolls for $5: California, Spicy California, Classic Vegan and more. Which rolls, where, and whether you need a card.",
    answer: "Every Wednesday, the Wago sushi counters inside Hannaford supermarkets sell select rolls for <strong>$5 each</strong>. The company that runs the counters names the California, California Salad, Spicy California, Crunch California and Classic Vegan rolls, and its current promotion also lists California Salad and Crunch California. No card or app is mentioned in the offer.",
    facts: [["Day", "Every Wednesday"], ["Price", "$5 per select roll"], ["What", "Select Wago rolls: California, Spicy California, Classic Vegan, California Salad, Crunch California"], ["Where", "Hannaford stores with a Wago sushi counter (Maine, New Hampshire, Vermont, Massachusetts and New York)"], ["What you need", "Nothing stated: no card or app in the offer"], ["Checked", "October 2, 2026, on wagosushi.com (the counter operator's FAQ and promotion page)"]],
    faq: [["Is Hannaford sushi $5 every Wednesday?", "Yes, for select rolls at stores with a Wago sushi counter. The operator's site shows the $5 Wednesday promotion running all year, starting February 4, 2026."],
      ["Which rolls are $5?", "The operator names California, California Salad, Spicy California, Crunch California and Classic Vegan in its FAQ, and adds California Salad and Crunch California on the promotion page. Other rolls stay at their regular price."],
      ["Do I need a Hannaford card or app?", "The offer does not mention one. The price is at the sushi case."],
      ["Does my Hannaford have a sushi counter?", "Not every store does. Check the store's departments on hannaford.com or call ahead."],
      ["Who makes Hannaford's sushi?", "Wago Sushi, a private label made for Hannaford by a dedicated grocery sushi company. Older Hannaford listings showed the Snowfox name; the counters now use Wago."]],
    more: `<p>Hannaford's Wednesday price is the Northeast's version of the grocery sushi day that Publix and Sprouts run elsewhere. If you are not near a Hannaford, the <a href="/sushi-deals" style="color:var(--accent2)">grocery sushi guide</a> lists the other chains by weekday.</p>` },
  { slug: "dierbergs-sushi-tuesday", brand: "Dierbergs", day: 2,
    title: "Dierbergs $6 Sushi Tuesday: Bento Sushi Deal in St. Louis (2026)",
    h1: "Dierbergs $6 Sushi Tuesday",
    desc: "On Tuesdays, Dierbergs Markets sells select varieties of its in-store Bento Sushi for $6. Where it runs in Missouri and Illinois, what is included, and what you need.",
    answer: "On Tuesdays, Dierbergs Markets sells <strong>select varieties of its hand-rolled Bento Sushi for $6</strong>. Dierbergs states the offer on its own deli and prepared foods page. No card, coupon or app is mentioned.",
    facts: [["Day", "Every Tuesday"], ["Price", "$6 for select varieties"], ["What", "Select varieties of Bento Sushi, hand-rolled in store"], ["Where", "Dierbergs stores in Missouri and Illinois (the St. Louis area); the sushi operator lists 27 locations"], ["What you need", "Nothing stated: no card, coupon or app"], ["Checked", "October 2, 2026, on dierbergs.com (deli and prepared foods page)"]],
    faq: [["Is Dierbergs sushi $6 every Tuesday?", "Dierbergs' own deli page says select varieties are $6 on Tuesdays. It is a standing weekly price, not a dated promotion."],
      ["Which rolls are included?", "Dierbergs says select varieties without listing them, so the choice depends on the store and the day. Look for the Tuesday sign at the sushi case."],
      ["Do I need a Dierbergs rewards account?", "The offer does not mention one."],
      ["Which Dierbergs stores have sushi?", "Stores with a Bento Sushi counter. The operator lists 27 locations across the St. Louis area in Missouri and Illinois."]],
    more: `<p>Dierbergs is one of the few chains with a sushi day on Tuesday rather than Wednesday. For other chains and days, see the <a href="/sushi-deals" style="color:var(--accent2)">grocery sushi guide</a> and <a href="/food-deals-by-day" style="color:var(--accent2)">deals by day of the week</a>.</p>` },
  { slug: "whole-foods-sushi-friday", brand: "Whole Foods Market", day: 5,
    title: "Whole Foods Sushi Friday: Needs Prime, Plus Alternatives (2026)",
    h1: "Whole Foods Sushi Friday",
    desc: "Whole Foods' Friday sushi deal is buy one, get one 50% off packaged rolls, in store, for Amazon Prime members only. What it covers, what it excludes, and the grocery sushi days that need no paid membership.",
    answer: "On Fridays, Whole Foods Market runs <strong>buy one, get one 50% off packaged sushi rolls</strong>, in store only, and <strong>only for Amazon Prime members</strong>. It is a discount on a pair of rolls, not a fixed $5 price, and Prime is a paid membership. DailyBite does not list paid-membership perks as deals, so this page explains the offer and points to the sushi days anyone can use.",
    facts: [["Day", "Fridays, as part of Whole Foods' weekly Prime deals"], ["Offer", "Buy one packaged sushi roll, get one 50% off (the discount applies to the lower-priced roll)"], ["Who", "Amazon Prime members only, identified at checkout"], ["Excludes", "Salad rolls, Made-to-order rolls, sashimi, nigiri, combos, catering trays, spring rolls and in-store restaurants"], ["Where", "U.S. stores, in store only; not Hawaii; varies by store"], ["Checked", "October 2, 2026, on wholefoodsmarket.com (the current offer window is listed through March 30, 2027)"]],
    faq: [["Is Whole Foods sushi $5 on Fridays?", "No. The Friday offer is buy one, get one 50% off packaged rolls for Prime members. Two rolls at $10 each would cost $15, or $7.50 apiece."],
      ["Do I need Amazon Prime?", "Yes. The offer is for Prime members only, and you identify yourself at checkout with the app code. Without Prime, the rolls are regular price."],
      ["Is the deal permanent?", "Whole Foods lists it for a dated window and has renewed it before. The window posted on October 19, 2026 runs October 7, 2026 through March 30, 2027 (the previous one ended October 6, 2026), so check the Whole Foods Days of Deals page for the current dates."],
      ["Where can I get cheap sushi without a paid membership?", "Publix and Hannaford sell select rolls for $5 on Wednesdays with no membership. Sprouts charges $5 or $6 and Kroger-family stores $6 on Wednesdays, and Dierbergs $6 on Tuesdays."],
      ["Why doesn't DailyBite list this as a deal?", "Because it requires a paid membership. The daily list only includes offers anyone can claim, at most with a free account."]],
    more: `<p>If you already have Prime, the Friday offer is worth using on two higher-priced rolls, since the discount comes off the cheaper one. If you do not, the no-membership sushi days are the better value: see <a href="/publix-5-sushi-wednesday" style="color:var(--accent2)">Publix</a>, <a href="/sprouts-sushi-wednesday" style="color:var(--accent2)">Sprouts</a>, <a href="/hannaford-sushi-wednesday" style="color:var(--accent2)">Hannaford</a> and <a href="/kroger-sushi-wednesday" style="color:var(--accent2)">Kroger</a> on Wednesdays, or the full <a href="/sushi-deals" style="color:var(--accent2)">grocery sushi guide</a>.</p>` },
  { slug: "smoothie-king-free-upsize-friday", brand: "Smoothie King", chainSlug: "smoothie-king-deals", day: 5,
    title: "Smoothie King Free Upsize Friday: 32 oz for the Price of a 20 oz (2026)",
    h1: "Smoothie King Free Upsize Friday",
    desc: "On Fridays, Smoothie King Healthy Rewards members get a 32 oz smoothie for the price of a 20 oz when they order in the app. Healthy Rewards is free. How it works and what it excludes.",
    answer: "On Fridays, Smoothie King <strong>Healthy Rewards members get a 32 oz smoothie for the price of a 20 oz</strong> when they order through the Smoothie King app, at participating locations. Healthy Rewards is free to join. Smoothie King's rewards terms also call it $1 Up Fridays.",
    facts: [["Day", "Every Friday"], ["Offer", "A 32 oz smoothie for the price of a 20 oz"], ["Who", "Healthy Rewards members (free to join), ordering in the Smoothie King app"], ["Where", "Participating U.S. locations"], ["Catch", "Rewards cannot be redeemed on these Friday orders, though points still accrue"], ["Checked", "October 2, 2026: smoothieking.com rewards pages confirm the promotion and the free membership; the size terms are from Smoothie King's own posts and September 2026 deal trackers"]],
    faq: [["Is Free Upsize Friday still running in 2026?", "Smoothie King's current rewards terms name Free Upsize Fridays, and deal trackers listed it in late September 2026. Participation is by location, so check the app for your store."],
      ["Do I have to pay for Healthy Rewards?", "No. Smoothie King says Healthy Rewards is free to join."],
      ["Do I need the app?", "Yes. The upsize is applied to app orders by rewards members."],
      ["Can I use a reward on a Free Upsize Friday order?", "No. The rewards terms say rewards may not be used on these Friday orders. You still earn points."],
      ["Is it open to non-members?", "Not normally. Smoothie King opened it to all guests for summer 2025 only."]],
    more: `<p>A weekly special like this is listed in DailyBite's daily feed on Fridays only. See the <a href="/smoothie-king-deals" style="color:var(--accent2)">Smoothie King page</a> for anything else running today, and <a href="/food-deals-by-day" style="color:var(--accent2)">deals by day of the week</a> for the rest of the calendar.</p>` },
  { slug: "wegmans-sushi-prices", brand: "Wegmans",
    title: "Wegmans Sushi Prices: Every Roll, and Is There a $5 Day? (2026)",
    h1: "Wegmans Sushi Prices",
    desc: "Wegmans has no weekly sushi deal day, and its California roll now costs $6.99, not $5. Prices for 14 rolls read on wegmans.com for the Reston, Virginia store, plus the chains that do run a $5 or $6 day.",
    answer: "Wegmans <strong>does not run a weekly sushi deal day</strong>. At its Reston, Virginia store a <strong>California roll is $6.99</strong> and most other rolls are $7.49 to $10.49. The California roll was $5.00 there in October 2026, so the price has gone up. Prices vary by store.",
    facts: [["Deal day", "None"], ["Cheapest roll", "California or avocado cucumber, $6.99"], ["Most rolls", "$7.49 to $10.49"], ["Checked", "December 31, 2026, on wegmans.com with the store set to Reston, Virginia"]],
    table: { head: ["Roll (white rice)", "Price"], rows: [["California", "$6.99"], ["Avocado cucumber", "$6.99"], ["Crunchy California", "$7.49"], ["Philly California", "$7.49"], ["Spicy California salad", "$7.49"], ["Philadelphia", "$8.49"], ["Spicy shrimp", "$8.99"], ["Spicy tuna", "$8.99"], ["Shrimp tempura", "$9.49"], ["Coconut shrimp", "$9.49"], ["Shrimp kimbap", "$9.49"], ["Cajun hot honey king salmon", "$9.99"], ["Shrimp po boy volcano", "$10.49"], ["Crunchy teriyaki king salmon", "$10.49"]],
      note: "Prices are for the Reston, Virginia store. Set your own store on wegmans.com to see yours." },
    faq: [["Does Wegmans have $5 sushi?", "Not at the Reston, Virginia store. The California roll was $5.00 there in October 2026 and is $6.99 as of December 31, 2026."],
      ["Does Wegmans have a sushi Wednesday or half-price sushi?", "No official Wegmans source shows a weekly sushi day or a half-price offer. The only claims found were on social media."],
      ["Who makes Wegmans sushi?", "Wegmans sells it under its own name and makes it in house, rather than through an outside sushi company."],
      ["Are the prices the same at every Wegmans?", "No. Wegmans prices by store. Set your store on wegmans.com to see the price near you."]],
    more: `<p>If you want a roll for $5 or $6, go to a chain with a weekly sushi day instead. The <a href="/sushi-deals" style="color:var(--accent2)">grocery sushi guide</a> lists them by weekday.</p>` },  // Rotisserie chicken comparison (owner request, 2026-10-02). Every price was read that day
  // on the retailer's own site for the store named in the table, except Costco, which does
  // not list the chicken online (Consumer Reports, June 2026). Per-pound figures are
  // calculated only where the retailer states a weight. Lidl could not be verified and is
  // left out. Re-check before changing any number.
  { slug: "rotisserie-chicken-prices", brand: "Rotisserie Chicken",
    title: "Rotisserie Chicken Prices by Store (2026): Costco to Wegmans",
    h1: "Rotisserie Chicken Prices by Store",
    desc: "What a whole hot rotisserie chicken costs at 16 grocery chains, checked on each store's own site: the cheapest without a membership, the best price per pound, and which discount days are real.",
    answer: "A whole hot rotisserie chicken costs <strong>from about $5 to $10</strong> depending on the store. The warehouse clubs are cheapest at <strong>$4.98 to $4.99 for about 3 pounds</strong>, but they need a paid membership. Without one, <strong>Walmart is $5.97</strong> nationwide and H-E-B's Hill Country Fare chicken is $4.97 in Texas. Most supermarkets charge $7 to $10 for a smaller bird, so the price per pound varies far more than the sticker price.",
    facts: [["Cheapest overall", "Sam's Club $4.98, Costco $4.99, BJ's $4.99 (about 3 lb each; paid membership)"], ["Cheapest with no membership", "H-E-B Hill Country Fare $4.97 (Texas); Walmart $5.97 (2.25 lb)"], ["Best price per pound", "The warehouse clubs at about $1.66 a pound; Walmart is $2.65"], ["Most expensive per pound", "Sprouts: $9.99 for 25 oz, about $6.39 a pound"], ["On sale when checked", "Giant Food $6.99 (regular $7.99, late December) and Food Lion $5.99 (regular $6.99, October)"], ["Checked", "H-E-B, BJ's, Target, Whole Foods, Wegmans, Sprouts, Giant Food and Publix re-read December 31, 2026; the rest October 2, 2026. Prices vary by location."]],
    table: { head: ["Store", "Price", "Size", "Per pound", "Membership", "Store checked"],
      rows: [
        ["H-E-B (Hill Country Fare)", "$4.97", "Not stated", "", "None", "Victoria, TX"],
        ["Sam's Club (Member's Mark)", "$4.98", "Not stated", "", "Paid", "Woodbridge, VA"],
        ["Costco (Kirkland Signature)", "$4.99", "About 3 lb", "$1.66", "Paid", "Per Consumer Reports, June 2026"],
        ["BJ's (Wellsley Farms)", "$4.99", "3 lb", "$1.66", "Paid", "Woodbridge, VA"],
        ["Walmart", "$5.97", "2.25 lb", "$2.65", "None", "walmart.com listing"],
        ["Target (sold cold, fully cooked)", "$5.99", "30 oz", "$3.19", "None", "target.com listing"],
        ["H-E-B (Meal Simple)", "$6.47", "Not stated", "", "None", "Victoria, TX"],
        ["Food Lion", "$6.99 ($5.99 on sale)", "28 oz", "$3.99", "None", "Halifax Rd store, VA"],
        ["Kroger (Private Selection)", "$7.99", "32 oz", "$4.00", "None", "Mechanicsville, VA"],
        ["Giant Food", "$7.99 ($6.99 on sale)", "30 oz", "$4.26", "None", "giantfood.com listing"],
        ["Harris Teeter", "$7.99", "Not stated", "", "None", "Northern Virginia store"],
        ["Publix (lemon pepper)", "$7.99", "Not stated", "", "None", "Tampa, FL"],
        ["Albertsons", "$8.99", "Not stated", "", "None", "Boise, ID"],
        ["Whole Foods (online, chilled)", "$9.59", "About 1.75 lb", "$5.48", "None", "wholefoodsmarket.com listing"],
        ["Safeway", "$9.99", "Not stated", "", "None", "Oakland, CA"],
        ["Wegmans", "$9.99", "34 oz", "$4.70", "None", "Reston, VA"],
        ["Sprouts", "$9.99", "25 oz", "$6.39", "None", "Manassas, VA"],
      ],
      note: "Per-pound figures are calculated from the weight the retailer lists and are blank where no weight is published. Aldi does not sell a hot whole rotisserie chicken." },
    faq: [["Who has the cheapest rotisserie chicken?", "The warehouse clubs: Sam's Club at $4.98 and Costco and BJ's at $4.99, each for a bird of about 3 pounds. All three require a paid membership. H-E-B's Hill Country Fare chicken is $4.97 with no membership, in Texas."],
      ["What is the cheapest rotisserie chicken without a membership?", "Walmart at $5.97 for 2.25 pounds is the cheapest that is available nationwide. In Texas, H-E-B's Hill Country Fare chicken is $4.97. Target sells a fully cooked chicken for $5.99, but it is refrigerated, not hot."],
      ["Is Costco's rotisserie chicken still $4.99?", "Yes, by the most recent reporting: Consumer Reports listed it at $4.99 for about 3 pounds in June 2026. Costco does not show the price on its website, so this is the one number here that was not read from the retailer's own page."],
      ["Which store gives the most chicken for the money?", "The warehouse clubs, at about $1.66 a pound. Among regular supermarkets with a listed weight, Walmart is $2.65 a pound, Food Lion about $4, Kroger $4, Giant Food $4.26 and Wegmans $4.70. Sprouts is the most expensive per pound at about $6.39."],
      ["Are there discount days for rotisserie chicken?", "Whole Foods takes $2 off on Tuesdays, but only for Amazon Prime members, in store, in dated offer windows that it has renewed before. Safeway's $5 Friday lineup rotates and did not include rotisserie chicken in the ads checked this week. Reports of a Kroger chicken Thursday could not be confirmed on an official page."],
      ["Why is the same chicken a different price at another store?", "Supermarkets price by store and division. Safeway was $9.99 in Oakland while Albertsons, the same company, was $8.99 in Boise. Set your own store on the retailer's site to see the price near you."]],
    more: `<p>Rotisserie chicken is one of the cheapest sources of cooked protein in a grocery store, and the sticker price hides most of the difference: a $9.99 chicken at one store can weigh half as much as a $4.99 one at a warehouse club. For other ready-to-eat value, see the <a href="/cheap-healthy-meals" style="color:var(--accent2)">cheapest healthy meals index</a>, ranked by protein per dollar, and the <a href="/sushi-deals" style="color:var(--accent2)">grocery sushi guide</a>.</p>` },
  // Cheap Japanese food hub (owner request, 2026-10-03: Japanese-style food is the benchmark for a
  // genuinely healthy meal under $10). Every price was read on the chain's own ordering site or
  // in the source named in the table that day. Chains whose price could not be read (Sarku
  // Japan's app needs a login) say so instead of guessing. Re-check before changing a number.
  { slug: "cheap-japanese-food", brand: "Japanese",
    title: "Cheap Japanese Food in the US: Real Meals Under $10 (2026)",
    h1: "Cheap Japanese Food: Real Meals Under $10",
    desc: "Where a Japanese-style meal is actually cheap in the US: $5.99 udon at Marugame, Yoshinoya bowls from $4.69, Kura Sushi by the plate, Sarku Japan teriyaki, $4 onigiri in DC, and grocery sushi days. Prices read on each chain's own site on October 3, 2026, with what is and is not near Washington, DC.",
    answer: "Japanese fast casual is where the US comes closest to a cheap meal that is also good for you: broth, rice, grilled protein and vegetables at a fixed everyday price. The catch is geography. The two chains that publish mains under $7, <strong>Marugame Udon ($5.99 kake udon)</strong> and <strong>Yoshinoya ($4.69 vegetable bowl, $8.99 grilled chicken bowl)</strong>, are West Coast only. Near Washington, DC the verified options are <strong>Sarku Japan</strong> (teriyaki bowls, nutrition published, price varies by mall), <strong>Kura Sushi in Tysons</strong> (about $3.79 a plate), <strong>Hana Japanese Market's $4 onigiri</strong> in DC, and the <a href=\"/sushi-deals\" style=\"color:var(--accent2)\">grocery sushi days</a>.",
    facts: [["Cheapest full meal", "Yoshinoya Regular Mixed Vegetables bowl, $4.69 (California only)"], ["Cheapest noodle bowl", "Marugame Udon kake or bukkake udon, regular, $5.99 (California, Hawaii, Washington)"], ["Best protein per dollar", "Yoshinoya grilled chicken bowl, $8.99, 580 calories, 37 g protein"], ["Near Washington, DC", "Sarku Japan (Dulles Town Center, Fairfax, Pentagon City and more), Kura Sushi Tysons, Hana Japanese Market in DC, Wegmans Reston ($6.99 California roll)"], ["Not near DC", "Marugame Udon and Yoshinoya have no Virginia, Maryland or DC stores"], ["Checked", "October 3, 2026, on each chain's own ordering site, locator or nutrition page; the Hana price is from the GW Hatchet, April 2026"]],
    table: { head: ["Place", "Item", "Price", "Calories, protein", "Where", "Nearest to Reston, VA"],
      rows: [
        ["Yoshinoya", "Regular Mixed Vegetables bowl", "$4.69", "470 cal, 11 g protein, 530 mg sodium", "California only", "None"],
        ["Marugame Udon", "Kake udon (dashi broth), regular", "$5.99 (large $7.49)", "Not published", "California, Hawaii, Washington (27 stores)", "None"],
        ["Marugame Udon", "Bukkake udon, hot or cold, regular", "$5.99 (large $7.49)", "Not published", "California, Hawaii, Washington", "None"],
        ["Hana Japanese Market", "Onigiri (salmon, chicken mayo, kinpira gobo, ume)", "$4 each, 2 for $7", "Not published", "Washington, DC (one store), Wednesday to Sunday", "2000 17th St NW, Washington, DC"],
        ["Trader Joe's", "Teriyaki Chicken Bowl (frozen)", "$4.79", "370 cal, 18 g protein, 880 mg sodium", "National", "Reston"],
        ["Wegmans", "California roll (5 oz)", "$6.99", "Not published", "Price read at the Reston store, December 31, 2026", "Reston"],
        ["Kura Sushi", "Revolving sushi, per plate", "About $3.79 average (company filing, 2025)", "60 to 100 cal per nigiri plate", "22 states and DC (88 stores)", "Tysons Corner, 8461 Leesburg Pike"],
        ["Yoshinoya", "Regular grilled chicken bowl (teriyaki or habanero)", "$8.99", "580 cal, 37 g protein, 920 mg sodium", "California only", "None"],
        ["Yoshinoya", "Regular Original Gyudon beef bowl", "$8.99", "Ordering site says 600 cal; the nutrition sheet says more", "California only", "None"],
        ["Marugame Udon", "Kitsune udon or curry udon, regular", "$9.65", "Not published", "California, Hawaii, Washington", "None"],
        ["Sarku Japan","Marugame Udon","Yoshinoya", "Chicken Teriyaki Bowl", "Varies by mall; not published online", "430 cal, 19 g protein, 580 mg sodium", "About 170 mall locations in 34 states", "Dulles Town Center, Suite 238; also Fairfax (Turnpike Shopping Center)"],
      ],
      note: "Prices are for the store named on each chain's ordering site (Marugame: Victoria Gardens, CA; Yoshinoya: Alhambra, CA) and vary by location. Kura Sushi's figure is the average plate price in its fiscal 2025 annual report; the chain raised prices about 3.5% in November 2025 and publishes no 2026 plate price." },
    faq: [["What is the cheapest Japanese meal in the US?", "At a standing price with nutrition published, Yoshinoya's Regular Mixed Vegetables bowl at $4.69 (470 calories). It is California only. Marugame Udon's kake udon is $5.99 in California, Hawaii and Washington, but Marugame publishes no nutrition."],
      ["Is there cheap Japanese food near Washington, DC?", "Sarku Japan has nine Virginia and sixteen Maryland mall locations, including Dulles Town Center and Fairfax, and publishes nutrition for its teriyaki bowls (430 calories and 19 g protein for the chicken bowl); its prices are set by location and were not readable online, so check the counter. Kura Sushi in Tysons prices by the plate, about $3.79 on average. Hana Japanese Market in DC sells onigiri for $4, two for $7. For a sit-down-quality roll under $6, the grocery sushi days are the real answer."],
      ["Is Marugame Udon in Virginia?", "No. As of October 2026 Marugame's own locator lists 27 US stores in California, Hawaii and Washington state. Reports of a Dulles Town Center location are a mix-up: the Japanese counter there is Sarku Japan."],
      ["Is Kura Sushi a cheap meal?", "Only in small amounts. At about $3.79 a plate, two plates (four pieces) are around $7.60 before tax and three plates pass $10. It is a cheap snack or a light lunch, not a full meal under $10."],
      ["Is Japanese fast food healthy?", "The bowls here are mostly rice, broth, grilled chicken or beef and vegetables, with 430 to 600 calories and 19 to 37 g protein. Sodium is the weak point: 530 mg for Yoshinoya's vegetable bowl, 920 mg for its chicken bowl, 880 mg for Trader Joe's teriyaki bowl. Fried items (katsu, tempura) are not counted here."],
      ["Why isn't Sarku Japan's price listed?", "Sarku prices by location and its ordering app requires a login, so no price could be read from an official page. DailyBite does not publish prices from delivery apps or third-party menu sites. If you see the price at a counter, send it in and it will be added with the date and location."]],
    more: `<p>The pattern across every chain here is the same: the cheap, healthy item is the plain one. Kake udon, the vegetable bowl, the onigiri, the California roll. Add protein and the price climbs toward $10; add fried toppings and the nutrition falls apart. For a Japanese-style meal that is cheap everywhere, the frozen <a href="/cheap-healthy-meals" style="color:var(--accent2)">Trader Joe's teriyaki bowl</a> and the weekly <a href="/sushi-deals" style="color:var(--accent2)">grocery sushi days</a> are the two that work in every state. This page will grow as prices verify: Maruichi in Rockville, Mitsuwa, Nijiya, Tokyo Central and H Mart's prepared-food counters are next.</p>` },
];
EXPLAINERS.push(...EXTRA_EXPLAINERS);
// A guide's title may carry the new year only once its facts were re-read on the official pages for that year.
// slug -> date of that check. Everything else keeps the year it was last checked in.
const GUIDE_CHECKED = {
  "yoshinoya-coupons": "2026-12-31",
  "chipotle-rewards": "2026-12-31",
  "panera-mypanera-rewards": "2026-12-31",
  "noodles-rewards": "2026-12-31",
  "starbucks-rewards": "2026-12-31",
  "chick-fil-a-one-rewards": "2026-12-31",
  "sweetgreen-rewards": "2026-12-31",
  "subway-rewards": "2026-12-31",
  "jamba-rewards": "2026-12-31",
  "dierbergs-sushi-tuesday": "2026-12-31",
  "whole-foods-sushi-friday": "2026-12-31",
  "hannaford-sushi-wednesday": "2026-12-31",
  "safeway-5-friday-sushi": "2026-12-31",
  "albertsons-5-friday": "2026-12-31",
  "sprouts-sushi-wednesday": "2026-12-31",
  "publix-sub-of-the-week": "2026-12-31",
  "wegmans-sushi-prices": "2026-12-31",
  "rotisserie-chicken-prices": "2026-12-31",
};
for (const x of EXPLAINERS) {
  x.checked = GUIDE_CHECKED[x.slug] || null;
  if (x.checked && iso >= "2027-01-01") x.title = x.title.replace("(2026)", "(2027)");
}
const REWARDS_PAGES = EXPLAINERS.filter(x => x.day == null && /rewards|perks|gift-card/.test(x.slug));
const REWARDS_NAV = `<nav class="chains"><strong>Rewards programs explained:</strong> ${REWARDS_PAGES.map(x => `<a href="/${x.slug}">${esc(x.h1.replace(/,? Explained$/i, "").replace(/^(.*?):.*$/, "$1"))}</a>`).join(" &middot; ")}</nav>`;
const EXPLAINER_NAV = `<nav class="chains"><strong>Weekly deals explained:</strong> ${EXPLAINERS.map(x => `<a href="/${x.slug}">${esc(x.h1)}</a>`).join(" &middot; ")} &middot; <a href="/food-deals-by-day">Deals by day</a></nav>`;

// Deals report (2026-10-02): a dated, citable snapshot built from report-data.json, which
// scripts/deal-history-report.mjs generates from the repo's own daily history. The page does
// not change day to day: a new edition is a deliberate re-run of that script. Original data
// is the one thing here other sites can cite, which is how the site earns its first links.
const REPORT_SLUG = "healthy-food-deals-report";
function loadReport() {
  try { return JSON.parse(readFileSync(join(root, "report-data.json"), "utf8")); } catch { return null; }
}
function reportPage(R) {
  const fmtDate = d => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  const span = `${fmtDate(R.start)} to ${fmtDate(R.end)}`;
  const daysOf = name => (R.chainDays.find(c => c.chain === name) || { days: 0 }).days;
  const HEADLINE = ["Panera Bread", "Subway", "Noodles & Company", "Chipotle", "Tropical Smoothie Cafe", "Smoothie King", "Potbelly", "Qdoba", "Sweetgreen", "Chick-fil-A", "CAVA", "Starbucks", "Just Salad", "Jamba"];
  const headlineRows = HEADLINE.map(n => [n, daysOf(n)]).sort((a, b) => b[1] - a[1]);
  const bar = n => `<span class="bar"><i style="width:${Math.max(2, Math.round(100 * n / R.days))}%"></i></span>`;
  const sushiRows = R.sushi.filter(s => s.daysSeen >= 2);
  const money = n => "$" + (n % 1 ? n.toFixed(2) : n);
  const best = [...R.byWeekday].sort((a, b) => b.average - a.average);
  const nDays = n => { const d = daysOf(n); return d + (d === 1 ? " day" : " days"); };
  const title = `What Healthy Food Deals Actually Exist: ${R.days} Days of Daily Checks (2026 Report)`;
  const desc = `We checked healthy restaurant chains and grocery counters every morning for ${R.days} days and logged ${R.listings.toLocaleString("en-US")} verified deal listings across ${R.chains} chains. Which chains really discount, which days are best, what grocery sushi costs, and the full dataset to download.`;
  const artLd = { "@context": "https://schema.org", "@type": "Article", "headline": title, "datePublished": R.generated, "dateModified": R.generated, "author": { "@type": "Person", "name": "Jacob Elsayed" }, "publisher": { "@type": "Organization", "name": "DailyBite", "url": SITE } };
  const dataLd = { "@context": "https://schema.org", "@type": "Dataset", "name": `DailyBite healthy food deals dataset, ${R.edition}`, "description": `Every verified healthy food deal listed by DailyBite on each of ${R.days} days (${R.listings.toLocaleString("en-US")} rows): date, chain, deal, category, region, expiry, estimated saving, whether it was free and whether it needed a free account.`, "url": `${SITE}/${REPORT_SLUG}`, "temporalCoverage": `${R.start}/${R.end}`, "spatialCoverage": "United States", "creator": { "@type": "Organization", "name": "DailyBite", "url": SITE }, "license": "https://creativecommons.org/licenses/by/4.0/", "isAccessibleForFree": true, "distribution": [{ "@type": "DataDownload", "encodingFormat": "text/csv", "contentUrl": `${SITE}/healthy-food-deals-dataset.csv` }] };
  const css = `.tblwrap{overflow-x:auto;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:4px 12px;margin:12px 0}.tbl{width:100%;border-collapse:collapse;font-size:14px}.tbl th,.tbl td{text-align:left;padding:8px 6px;border-bottom:1px solid var(--line);vertical-align:middle}.tbl tr:last-child td{border-bottom:0}.tbl th{color:var(--muted);font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:.04em}.tbl td.n,.tbl th.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.bar{display:inline-block;width:120px;max-width:30vw;height:8px;border-radius:99px;background:var(--chip);vertical-align:middle;overflow:hidden}.bar i{display:block;height:100%;background:var(--accent);border-radius:99px}.cite{background:var(--card);border:1px dashed var(--line);border-radius:12px;padding:12px 14px;font-size:13px;line-height:1.55;color:var(--ink);margin:12px 0}.dl{display:inline-block;background:var(--accent);color:#fff;text-decoration:none;font-weight:700;font-size:14px;padding:10px 14px;border-radius:10px;margin:6px 0}details.all{margin:10px 2px}details.all summary{cursor:pointer;color:var(--accent2);font-size:14px;font-weight:600}`;
  return pageHead(title, desc, REPORT_SLUG, [artLd, dataLd], css) + `
  <div class="date">Edition: ${esc(span)}</div>
  <h1>What Healthy Food Deals Actually Exist: ${R.days} Days of Daily Checks</h1>
  <p class="answer">Every morning from ${esc(span)}, DailyBite checked healthy restaurant chains and grocery prepared-food counters for deals anyone could claim that day, and listed what passed its checks against official sources. Over <strong>${R.days} days</strong> that produced <strong>${R.listings.toLocaleString("en-US")} deal listings</strong> from <strong>${R.chains} chains</strong>, about ${R.perDay.average} a day. The short version: the best-known healthy chains rarely discount, grocery sushi days are the deals that come back every week, and "free" nearly always means free with a purchase.</p>
  <div class="facts">
    <b>Period</b><span>${esc(span)} (${R.days} daily checks)</span>
    <b>Deal listings</b><span>${R.listings.toLocaleString("en-US")}, from ${R.chains} chains</span>
    <b>Per day</b><span>${R.perDay.average} on average (median ${R.perDay.median}, range ${R.perDay.min} to ${R.perDay.max})</span>
    <b>Free item</b><span>${R.shares.free}% of listings, nearly all of them free with a purchase</span>
    <b>Needs a free account</b><span>${R.shares.needsFreeAccount}% of listings (an app, rewards program or store card that costs nothing)</span>
    <b>Offers with no end date</b><span>${R.shares.standing}% of listings; dated promotions were ${R.shares.dated}% and weekly day specials ${R.shares.weeklyDay}%</span>
    <b>Regional</b><span>${R.shares.regional}% of listings were not available nationwide</span>
    <b>Typical saving</b><span>About ${money(R.medianStatedSaving)} per order (median of ${R.listingsWithSaving.toLocaleString("en-US")} listings with an estimate)</span>
  </div>
  <div class="prose">
  <h2>1. The best-known healthy chains rarely run a deal</h2>
  <p>The table counts the days, out of ${R.days}, on which the daily check found and verified at least one deal for each chain. CAVA appeared on ${nDays("CAVA")}, Starbucks on ${nDays("Starbucks")}, Chick-fil-A on ${nDays("Chick-fil-A")} and Sweetgreen on ${nDays("Sweetgreen")}. Chipotle, which markets promotions heavily, had one on ${nDays("Chipotle")}. The most frequent names were ${R.chainDays.slice(0, 4).map(c => esc(c.chain) + " (" + c.days + " days)").join(", ")}.</p>
  </div>
  <div class="tblwrap"><table class="tbl"><thead><tr><th>Chain</th><th class="n">Days with a verified deal</th><th>Share of ${R.days} days</th></tr></thead><tbody>
  ${headlineRows.map(([n, d]) => `<tr><td>${esc(n)}</td><td class="n">${d}</td><td>${bar(d)}</td></tr>`).join("\n  ")}
  </tbody></table></div>
  <details class="all"><summary>All ${R.chains} chains</summary>
  <div class="tblwrap"><table class="tbl"><thead><tr><th>Chain</th><th class="n">Days</th></tr></thead><tbody>
  ${R.chainDays.map(c => `<tr><td>${esc(c.chain)}</td><td class="n">${c.days}</td></tr>`).join("\n  ")}
  </tbody></table></div></details>
  <div class="prose">
  <h2>2. Grocery sushi days come back every week</h2>
  <p>Grocery chains were only ${R.shares.grocery}% of listings, but their weekly sushi days returned on schedule at a stated price, with no app in most cases. These are the prices logged, for every chain and weekday seen on at least two check days. Prices are per select roll and vary by store and division.</p>
  <p>The last column is a separate source check made on ${esc(fmtDate(R.recheckDate || R.end))}: it looked for a current official page (the store, its weekly ad, or the company that runs the sushi counter) for each one. Three were confirmed (Harris Teeter in person by the owner, who found the price is now $6), three had no current official source, and Safeway's $5 Friday sushi ran in some divisions and not others that week. Treat every price here as what was logged, not a guarantee: check the sushi case or call the store.</p>
  </div>
  <div class="tblwrap"><table class="tbl"><thead><tr><th>Day</th><th>Chain</th><th class="n">Price logged</th><th>Source re-check</th></tr></thead><tbody>
  ${sushiRows.map(s => `<tr><td>${esc(s.day)}</td><td>${esc(s.chain)}</td><td class="n">${money(s.low)}${s.high !== s.low ? " to " + money(s.high) : ""}</td><td>${esc(s.recheck || "Not re-checked")}</td></tr>`).join("\n  ")}
  </tbody></table></div>
  <div class="prose">
  <p>The full weekday guide, with what each store includes and whether a card is needed, is on the <a href="/sushi-deals" style="color:var(--accent2)">grocery sushi days page</a>.</p>
  <h2>3. ${esc(best[0].day)} and ${esc(best[1].day)} are the best days to look</h2>
  <p>${esc(best[0].day)} averaged ${best[0].average} verified deals and ${esc(best[1].day)} ${best[1].average}, against ${best[best.length - 1].average} on ${esc(best[best.length - 1].day)}, the thinnest day. Wednesday is grocery sushi day at most chains, and Tuesday is taco day.</p>
  </div>
  <div class="tblwrap"><table class="tbl"><thead><tr><th>Weekday</th><th class="n">Average verified deals</th><th></th></tr></thead><tbody>
  ${R.byWeekday.map(w => `<tr><td>${esc(w.day)}</td><td class="n">${w.average}</td><td><span class="bar"><i style="width:${Math.round(100 * w.average / best[0].average)}%"></i></span></td></tr>`).join("\n  ")}
  </tbody></table></div>
  <div class="prose">
  <h2>4. Most deals have a date or a weekday, and "free" comes with a purchase</h2>
  <p>${R.shares.dated}% of listings were promotions with an end date, ${R.shares.weeklyDay}% ran only on certain weekdays and ${R.shares.standing}% had no end date. ${R.shares.free}% offered something free, but nearly all of those needed a purchase first: buy one get one free, or a free kids meal with an adult one. About a third (${R.shares.needsFreeAccount}%) needed a free account, which is where healthy chains put most of their offers: inside an app, where web search does not see them.</p>
  <h2>How this was measured, and what it cannot tell you</h2>
  <p>Each morning at about 7 AM Eastern an automated check searches official chain pages, weekly ads and newsrooms, and keeps only deals that pass the site's rules: claimable by anyone that day, a stated price or discount, an official source. Paid memberships, first-order promotions, birthday rewards, points games and targeted offers are excluded. Standing weekly grocery deals that were verified once are listed on their day without a new search. One snapshot per calendar day was taken from the site's public history.</p>
  <p>So this is a record of what one daily check found and listed, not a census of every promotion that ran. Weekly grocery deals that were verified once were carried forward on their day, and the source re-check above shows that some of those could not be confirmed again from an official page. A chain with zero or one day here may have run app-only offers the check could not see. The list of chains covered changed during the period (four casual-dining chains were dropped on September 7, 2026 and more bowl, Mediterranean, taco and grocery chains were added later), and so did the rules: in November and December the site stopped listing everyday low prices and began listing smaller savings and more regional offers. That is part of why the daily count rose, so do not read the rise as chains discounting more. The saving is an editorial estimate against the regular price. The numbers are counts, not rankings of quality.</p>
  <h2>Download and cite</h2>
  <p>The dataset is one row per listing per day: date, weekday, chain, deal, category, region, expiry, estimated saving, free or not, account needed or not, and the source link.</p>
  <p><a class="dl" href="/healthy-food-deals-dataset.csv" download>Download the dataset (CSV, ${R.listings.toLocaleString("en-US")} rows)</a></p>
  <div class="cite">Cite as: DailyBite, "What Healthy Food Deals Actually Exist: ${R.days} Days of Daily Checks", ${esc(span)}. ${SITE}/${REPORT_SLUG}. Data free to reuse with attribution (CC BY 4.0).</div>
  <p>Questions or corrections: jacob@dailybitedeals.com. See also the <a href="/verification-log" style="color:var(--accent2)">daily verification log</a> and the <a href="/cheap-healthy-meals" style="color:var(--accent2)">cheapest healthy meals index</a>.</p>
  </div>
  <nav class="chains"><strong>More:</strong> <a href="/sushi-deals">Grocery sushi days</a> &middot; <a href="/food-deals-by-day">Deals by day of the week</a> &middot; <a href="/">All of today's deals</a></nav>
  ${GUIDES_NAV}
  ${REWARDS_NAV}
` + PAGE_FOOT;
}

// Optional comparison table on an explainer (2026-10-02, rotisserie chicken prices).
const EXPLAINER_TBL_CSS = `.tblwrap{overflow-x:auto;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:4px 12px;margin:12px 0}.tbl{width:100%;border-collapse:collapse;font-size:14px}.tbl th,.tbl td{text-align:left;padding:8px 6px;border-bottom:1px solid var(--line);vertical-align:top}.tbl tr:last-child td{border-bottom:0}.tbl th{color:var(--muted);font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;white-space:nowrap}.tblnote{color:var(--muted);font-size:13px;line-height:1.5;margin:6px 2px}`;
function explainerPage(x, deals) {
  const tableBlock = x.table ? `<div class="tblwrap"><table class="tbl"><thead><tr>${x.table.head.map(h => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${x.table.rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>${x.table.note ? `<p class="tblnote">${esc(x.table.note)}</p>` : ""}` : "";
  const live = deals.filter(d => canonBrand(d.brand) === canonBrand(x.brand));
  const faqLd = { "@context": "https://schema.org", "@type": "FAQPage", "mainEntity": x.faq.map(([q, a]) => ({ "@type": "Question", "name": q, "acceptedAnswer": { "@type": "Answer", "text": a } })) };
  const artLd = { "@context": "https://schema.org", "@type": "Article", "headline": x.title, "dateModified": live.length || !x.checked ? iso : x.checked, "author": { "@type": "Person", "name": "Jacob Elsayed", "url": SITE + "/about" }, "publisher": { "@type": "Organization", "name": "DailyBite", "url": SITE, "logo": { "@type": "ImageObject", "url": SITE + "/icon-512.png" } } };
  const todayNote = x.day != null ? (dowET === x.day ? `<div class="note" style="border-color:var(--accent)">Today is ${WEEKDAYS[x.day]}: this deal is on right now.</div>` : `<div class="note">Next ${WEEKDAYS[x.day]} is the next time this deal runs. The daily list shows it on the day.</div>`) : "";
  const liveBlock = live.length ? `<h2 style="font-size:19px;margin:26px 2px 8px">Verified ${esc(x.brand)} deals live today</h2><div class="grid">${groupCards(live)}</div>` : "";
  return pageHead(x.title, x.desc, x.slug, [faqLd, artLd], x.table ? EXPLAINER_TBL_CSS : "") + `
  <div class="date">Updated ${esc(prettyDate)}</div>
  <h1>${esc(x.h1)}</h1>
  <p class="tag" style="margin:0 2px 6px;font-size:12.5px">By <a href="/about" style="color:var(--accent2);text-decoration:none">Jacob Elsayed</a>${x.checked ? `. Facts checked on official pages ${esc(new Date(x.checked + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }))}` : ""}. Live deals re-checked every morning</p>
  <p class="quick"><strong>In short:</strong> ${esc(x.desc)}</p>
  <p class="answer">${x.answer}</p>
  <div class="facts">${x.facts.map(([k, v]) => `<b>${esc(k)}</b><span>${esc(v)}</span>`).join("")}</div>
  ${tableBlock}
  ${todayNote}
  <div class="prose">${x.more}</div>
  <div class="faq"><h2 style="font-size:19px;margin:24px 2px 4px">Questions people ask</h2>${x.faq.map(([q, a]) => `<h3>${esc(q)}</h3><p>${esc(a)}</p>`).join("")}</div>
  ${liveBlock}
  <div class="note">How DailyBite verifies this: the daily refresh re-checks each weekly grocery deal against the store's own site, weekly ad or FAQ, and the owner tests deals in person. Prices vary by store and division, and counters sell out: the price you pay is the one on the shelf tag that day.</div>
  ${EMAIL_CAPTURE}
  ${EXPLAINER_NAV}
  <nav class="chains"><strong>More:</strong> ${x.chainSlug ? `<a href="/${x.chainSlug}">${esc(x.brand)} deals today</a> &middot; ` : ""}<a href="/sushi-deals">Grocery sushi days</a> &middot; <a href="/">All of today's deals</a></nav>
  ${GUIDES_NAV}
  ${REWARDS_NAV}
` + PAGE_FOOT;
}

// Late-night guide, rebuilt 2026-12-31 around closing times from the chains' own store finders. Google shows the page
// for "healthy food open late"; the old hand-kept version listed Chipotle twice and gave no real hours.
const LATE_RESTAURANTS = [["Pollo Tropical", "pollotropical", "Grilled chicken with rice, beans or salad (Florida)"], ["Shah's Halal", "shahshalal", "Chicken or falafel over rice or salad"], ["Chipotle", "chipotle", "Burrito bowl or salad"], ["Pancheros", "pancheros", "Burrito bowl or salad"], ["CAVA", "cava", "Greens and grains bowl"], ["Moe's Southwest Grill", "moes", "Burrito bowl or salad"], ["Noodles & Company", "noodles", "Zucchini noodles or a salad with chicken"], ["Qdoba", "qdoba", "Burrito bowl or salad"], ["honeygrow", "honeygrow", "Stir-fry or salad"], ["Chick-fil-A", "chickfila", "Grilled nuggets or a grilled chicken salad"], ["Potbelly", "potbelly", "Salad or a skinny sandwich"], ["Jimmy John's", "jimmyjohns", "Any sub as a lettuce-wrap Unwich"], ["Sweetgreen", "sweetgreen", "Salad or warm bowl"], ["Tropical Smoothie Cafe", "tropicalsmoothie", "Wrap or flatbread"], ["Panera", "panera", "Soup, salad or half sandwich"], ["Nando's", "nandos", "Grilled peri-peri chicken"], ["Just Salad", "justsalad", "Salad or warm bowl"]];
const LATE_GROCERS = [["Wegmans", "wegmans"], ["Meijer", "meijer"], ["Ralphs", "ralphs"], ["QFC", "qfc"], ["Jewel-Osco", "jewelosco"], ["Smith's", "smiths"], ["Safeway", "safeway"], ["H-E-B", "heb"], ["King Soopers", "kingsoopers"], ["Tom Thumb", "tomthumb"], ["Food Lion", "foodlion"], ["Kroger", "kroger"]];
function lateNightPage(deals) {
  const row = ([name, key, order]) => ({ name, order, h: hoursFor(LOCATIONS, key) });
  const eat = LATE_RESTAURANTS.map(row).filter(r => r.h).sort((a, b) => b.h.past10 - a.h.past10 || b.h.weekendPast10 - a.h.weekendPast10);
  const shops = LATE_GROCERS.map(row).filter(r => r.h).sort((a, b) => b.h.midnight - a.h.midnight || b.h.past10 - a.h.past10);
  if (eat.length < 8) return null;
  const by = n => eat.find(r => r.name === n);
  const link = n => { const c = CHAINS.find(x => !x.banned && canonBrand(x.name) === canonBrand(n)); return c ? `<a href="/${c.slug}" style="color:var(--accent2)">${esc(n)}</a>` : esc(n); };
  const p = x => x ? x + "%" : "None";
  const built = new Date(LOCATIONS.built + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const total = eat.reduce((a, r) => a + r.h.stores, 0).toLocaleString("en-US");
  const chip = by("Chipotle"), top = eat[0], cava = by("CAVA"), panera = by("Panera"), sg = by("Sweetgreen");
  const title = "Healthy Food Open Late: Which Chains Stay Open Past 10 PM";
  const desc = `${chip.h.past10}% of Chipotles stay open past 10 PM on weeknights, against ${cava.h.past10}% of CAVAs and ${panera.h.past10}% of Paneras. ${eat.length} healthier chains ranked by real closing times, plus grocery stores open until midnight.`;
  const faq = [
    ["What healthy fast food is open late?", `Chipotle is the easiest to find: ${chip.h.past10}% of its restaurants close after 10 PM on weeknights, most at ${clock(chip.h.usualClose)}. ${top.name} stays open latest (${top.h.midnight}% are open until midnight or later) but is only in Florida. Shah's Halal and Pancheros are the other late options.`],
    ["What healthy food is open after 11 PM?", `Very little. Of the ${eat.length} chains here, only ${eat.filter(r => r.h.past11 >= 10).map(r => r.name).join(", ")} have more than one in ten locations open past 11 PM on a weeknight. A late grocery store is the better bet: ${shops[0].name}, ${shops[1].name} and ${shops[2].name} mostly close at midnight or later.`],
    ["Is Panera open late?", `No. The most common weeknight closing time is ${clock(panera.h.usualClose)}, and only ${panera.h.past10}% of locations stay open past 10 PM.`],
    ["Is Sweetgreen open late?", `Rarely. The most common weeknight closing time is ${clock(sg.h.usualClose)}, and ${sg.h.past10}% of locations stay open past 10 PM.`],
  ];
  const ld = [{ "@context": "https://schema.org", "@type": "FAQPage", "mainEntity": faq.map(([q, a]) => ({ "@type": "Question", "name": q, "acceptedAnswer": { "@type": "Answer", "text": a } })) }];
  const table = (head, rows) => `<div class="tblwrap"><table class="tbl"><thead><tr>${head.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  return pageHead(title, desc, "late-night-food-deals", ld, EXPLAINER_TBL_CSS) + `
  <div class="date">Store hours read ${esc(built)}</div>
  <h1>Healthy Food Open Late</h1>
  <p class="answer">Most healthier chains close by 9 or 10 PM. The main exception is <strong>Chipotle: ${chip.h.past10}% of its restaurants stay open past 10 PM</strong>, most until ${clock(chip.h.usualClose)}. We counted the posted closing times of ${total} restaurants to rank the rest.</p>
  <h2 style="font-size:19px;margin:24px 2px 4px">Restaurants, most often open late first</h2>
  ${table(["Chain", "Usual close", "Open past 10 PM", "Past 11 PM", "Past 10 PM Fri or Sat", "What to order"], eat.map(r => [link(r.name), clock(r.h.usualClose), p(r.h.past10), p(r.h.past11), p(r.h.weekendPast10), esc(r.order)]))}
  <p class="tblnote">Share of each chain's locations. Closing times are for weeknights (Wednesday).</p>
  <h2 style="font-size:19px;margin:24px 2px 4px">Grocery stores open late</h2>
  <p class="tag">After 11 PM, a grocery store is usually the healthiest thing open. The hot bar and sushi counter stop earlier than the store does, so expect packaged salads, fruit, yogurt and whatever sushi is left in the case.</p>
  ${table(["Store", "Usual close", "Open to midnight or later", "Open past 10 PM"], shops.map(r => [link(r.name), clock(r.h.usualClose), p(r.h.midnight), p(r.h.past10)]))}
  <div class="faq"><h2 style="font-size:19px;margin:24px 2px 4px">Questions people ask</h2>${faq.map(([q, a]) => `<h3>${esc(q)}</h3><p>${esc(a)}</p>`).join("")}</div>
  <h2 style="font-size:19px;margin:26px 2px 8px">Today's top deals</h2>
  <div class="grid">${groupCards([...deals].sort((a, b) => (b.value || 0) - (a.value || 0)).slice(0, 6))}</div>
  <div class="note">Where the numbers come from: opening hours that each chain publishes in its own store finder, collected by the open All The Places project and counted by DailyBite in ${esc(built)}. Hours change and holidays differ, so check your store before you go.</div>
  ${EXPLAINER_NAV}
  ${GUIDES_NAV}
  ${REWARDS_NAV}
` + PAGE_FOOT;
}

// One page for the week (owner request, 2026-09-08): the seven day-of-week pages were
// near-duplicates that Google left in "discovered, not indexed"; they now redirect here.
function byDayPage(deals) {
  const title = "Food Deals by Day of the Week: Sushi Wednesday, $5 Friday, Taco Tuesday & More (" + iso.slice(0, 4) + ")";
  const desc = `Which healthy food deals repeat on which weekday: Wednesday sushi days at Publix, Sprouts and Kroger, $5 Friday at Safeway and $6 Zenshi rolls at Harris Teeter, Taco Tuesdaze at Tijuana Flats, and what refreshes on Mondays. Updated ${prettyDate}.`;
  const sections = DAYS.map((day, i) => {
    const cap = day[0].toUpperCase() + day.slice(1);
    const rx = new RegExp(day, "i");
    const todays = deals.filter(d => rx.test(d.expires || "") || rx.test(d.deal || ""));
    const isToday = dowET === (i + 1) % 7;
    const cards = todays.length ? `<div class="grid">${groupCards(todays)}</div>` : "";
    return `<section id="${day}"><h2 style="font-size:19px;margin:26px 2px 4px">${cap}${isToday ? ' <span class="pill todaypill" style="vertical-align:middle">TODAY</span>' : ""}</h2><p class="tag">${esc(DAY_NOTES[day] || "")}</p>${dayLinksHtml(day)}${cards}</section>`;
  }).join("\n");
  const everyday = deals.filter(d => /ongoing|every day|daily/i.test(d.expires || "")).slice(0, 8);
  const everydayBlock = everyday.length ? `<h2 style="font-size:19px;margin:26px 2px 8px">Great any day of the week</h2><div class="grid">${groupCards(everyday)}</div>` : "";
  const ld = { "@context": "https://schema.org", "@type": "ItemList", "name": "Recurring food deals by weekday", "itemListElement": DAYS.map((d, i) => ({ "@type": "ListItem", "position": i + 1, "name": d[0].toUpperCase() + d.slice(1), "url": `${SITE}/food-deals-by-day#${d}` })) };
  return pageHead(title, desc, "food-deals-by-day", [ld], ".pill.todaypill{background:rgba(49,201,110,.16);color:var(--accent);font-size:11px}") + `
  <div class="date">Updated ${esc(prettyDate)}</div>
  <h1>Food Deals by Day of the Week</h1>
  <p class="tag">Healthy chains rarely run day-of-week specials, but grocery prepared-food counters and a few regional chains do, and they repeat every week. This page is the calendar; each deal also appears in the daily list on its day. Jump to: ${DAYS.map(d => `<a href="#${d}" style="color:var(--accent2)">${d[0].toUpperCase() + d.slice(1)}</a>`).join(" &middot; ")}.</p>
  ${sections}
  ${everydayBlock}
  ${EMAIL_CAPTURE}
  ${EXPLAINER_NAV}
  <nav class="chains"><strong>Deals by restaurant:</strong> ${chainNav("")} &middot; <a href="/free-food-today">Free Food Today</a></nav>
  ${GUIDES_NAV}
  ${REWARDS_NAV}
` + PAGE_FOOT;
}


// ---------------------------------------------------------------------------
// MEAL INDEX page + homepage section (2026-09-18). See scripts/meals.mjs.
// ---------------------------------------------------------------------------

function mealsSectionInner(meals, updated) {
  const top = meals.slice(0, 8);
  return `
  <h2>Cheapest healthy meals, ranked by value</h2>
  <p class="msub">Real orders at real prices, ranked by grams of protein per dollar. No promo needed: these are the best-value healthy meals every day. <span id="mealscount">${meals.length} meals from ${new Set(meals.map(m => m.brand)).size} places</span></p>
  <div class="mealchips" id="mealsorts"></div>
  <div class="meallist" id="meallist">
${top.map((m, i) => mealRow(m, i + 1, { esc, brandDomain })).join("\n")}
  </div>
  <div class="mealsfoot"><button id="mealsmore" type="button">Show all ${meals.length} meals</button><span>Nutrition from each chain&#39;s official data. Prices are typical menu prices${updated ? `, checked ${esc(updated)},` : ""} and vary by location. <a href="/cheap-healthy-meals">How the ranking works</a></span></div>
`;
}

function mealsPage(meals, updated) {
  const title = "Cheapest Healthy Fast-Casual Meals, Ranked by Protein per Dollar (2026)";
  const desc = `${meals.length} real orders at ${new Set(meals.map(m => m.brand)).size} healthy chains and grocery counters, with price, calories and protein from official sources, ranked by grams of protein per dollar. Updated ${prettyDate}.`;
  const rows = list => list.map((m, i) => `<tr><td>${i + 1}</td><td><strong style="color:var(--ink)">${esc(m.meal)}</strong><br><span style="font-size:12px">${esc(m.brand)}${m.build ? ": " + esc(m.build) : ""}</span></td><td>~${money(m.price)}</td><td>${m.calories}</td><td>${m.protein}g</td><td>${m.sodium != null ? m.sodium + "mg" : "<span style=\"color:var(--muted)\">n/a</span>"}</td><td><strong style="color:var(--accent)">${m.protein_per_dollar.toFixed(1)}</strong>${m.meets_standard ? `<br><span style="font-size:11px;font-weight:700;color:var(--accent)" title="Under $10, 25 g protein or more, 690 mg sodium or less">Standard</span>` : ""}</td><td><a style="color:var(--accent2)" href="${esc(m.order_url)}" target="_blank" rel="noopener">Order</a> &middot; <a style="color:var(--muted)" href="${esc(m.nutrition_url)}" target="_blank" rel="noopener">nutrition</a></td></tr>`).join("\n");
  const table = (h, list) => list.length ? `<h2 style="font-size:19px;margin:26px 2px 8px">${h}</h2><div class="tblwrap"><table class="tbl"><tr><th>#</th><th>Meal</th><th>Price</th><th>Cal</th><th>Protein</th><th>Sodium</th><th>g / $1</th><th>Links</th></tr>\n${rows(list)}\n</table></div>` : "";
  const ld = { "@context": "https://schema.org", "@type": "ItemList", "name": "Cheapest healthy meals ranked by protein per dollar", "numberOfItems": meals.length,
    "itemListElement": meals.slice(0, 25).map((m, i) => ({ "@type": "ListItem", "position": i + 1, "name": `${m.brand}: ${m.meal} (~${money(m.price)}, ${m.calories} cal, ${m.protein}g protein)` })) };
  return pageHead(title, desc, "cheap-healthy-meals", [ld], ".tblwrap{overflow-x:auto;margin-top:6px}.tbl{width:100%;border-collapse:collapse;font-size:13px;line-height:1.45;font-variant-numeric:tabular-nums}.tbl th,.tbl td{border:1px solid var(--line);padding:8px 10px;text-align:left;vertical-align:top}.tbl th{background:var(--card2);color:var(--ink)}.tbl td{color:var(--muted)}") + `
  <div class="date">Updated ${esc(prettyDate)}</div>
  <h1>Cheapest Healthy Meals, Ranked by Protein per Dollar</h1>
  <p class="answer">Healthy chains rarely run promotions, so the best value is usually a smart order at the regular price. This index lists specific orders, what they cost, and what you get for the money, ranked by <strong>grams of protein per dollar</strong>.</p>
  <div class="facts"><b>Nutrition</b><span>From each chain&#39;s official nutrition page, calculator or PDF (linked on every row). For build-your-own bowls it is the sum of the official per-ingredient numbers.</span><b>Prices</b><span>Typical menu prices${updated ? ` checked ${esc(updated)}` : ""}. Restaurant prices vary by location, so treat them as close, not exact; grocery prices (Trader Joe&#39;s) are national.</span><b>Ranking</b><span>Protein grams divided by price. It rewards filling, high-protein meals and ignores marketing.</span><b>What is excluded</b><span>Desserts, sugary drinks, fried headline items, and anything whose numbers could not be verified from a real source.</span></div>
  ${table("Meets the DailyBite standard: under $10, 25 g protein or more, 690 mg sodium or less", meals.filter(m => m.meets_standard))}
  <p class="tag" style="margin:6px 2px 0">The 690 mg line is the FDA's 2024 sodium limit for a main dish to be labeled healthy. Sodium comes from each chain's own nutrition data, checked October 4, 2026. Most cheap, high-protein restaurant items fail on sodium alone: a typical sandwich or chili runs 750 to 1,300 mg.</p>
  ${table("All meals, best value first", meals)}
  ${table("Full meals at or under 600 calories", meals.filter(m => m.calories <= 600))}
  ${table("30 grams of protein or more", meals.filter(m => m.protein >= 30))}
  ${table("Vegetarian", meals.filter(m => m.vegetarian))}
  <div class="note">Order direct for pickup when you can: delivery apps typically add 15 to 30 percent menu markup plus fees on top of these prices. See <a href="/delivery-vs-pickup" style="color:var(--accent2)">the delivery math</a>, and <a href="/" style="color:var(--accent2)">today&#39;s verified deals</a> for anything that makes these meals cheaper still.</div>
  ${EMAIL_CAPTURE}
  ${EXPLAINER_NAV}
  ${GUIDES_NAV}
  ${REWARDS_NAV}
` + PAGE_FOOT;
}


// ---------------------------------------------------------------------------
// /app and /press (marketing pass, 2026-10-19). /app replaces the old App Store redirect
// with a conversion page; /press gives journalists facts, data links and images without a
// form. Numbers are computed at build time from verify-log.json, CHAINS and the meal index,
// never typed in. Copy: marketing/site-pages-copy.md.
// ---------------------------------------------------------------------------
const APP_URL = "https://apps.apple.com/us/app/dailybite-healthy-food-deals/id6802622518";
const APP_CTA = `<div class="appcta"><div class="appcta-top">Free on the App Store.</div><a class="appbadge" href="${APP_URL}" target="_blank" rel="noopener" aria-label="Download DailyBite on the App Store" data-goatcounter-click="app/install" data-goatcounter-title="App Store badge on /app">&#63743; Download on the App Store</a><div class="appcta-sub">No account. No ads. The same list as this site, sorted by distance.</div></div>`;
const APP_CSS = `.appcta{text-align:center;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:22px 16px;margin:18px 0}.appcta-top{font-weight:800;font-size:17px;margin-bottom:10px}.appbadge{display:inline-block;background:#000;color:#fff;text-decoration:none;font-weight:700;font-size:16px;padding:12px 22px;border-radius:12px}.appbadge:hover{opacity:.9}.appcta-sub{color:var(--muted);font-size:13px;margin-top:10px}.feat{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:12px 0}.feat div{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 16px;font-size:14px;line-height:1.5;color:var(--muted)}.feat b{display:block;color:var(--ink);margin-bottom:4px}.steps{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:12px 0}.steps div{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px 14px;font-size:13px;line-height:1.5;color:var(--muted)}.steps b{display:block;color:var(--accent);font-size:13px;margin-bottom:4px}.steps span{display:block;color:var(--ink);font-weight:700;margin-bottom:4px}@media(max-width:640px){.feat,.steps{grid-template-columns:1fr}}.prose a{color:var(--accent2)}.prose ul{color:var(--muted);font-size:14px;line-height:1.6;padding-left:20px}`;

function appPage(approvedCount, bannedCount) {
  const title = "DailyBite iPhone App: Verified Healthy Food Deals Near You";
  const desc = "Free iPhone app with today's verified healthy food deals, sorted by distance, with open-now status and one-tap ordering. No account. Same list as the site.";
  const faq = [
    ["Is the DailyBite app free?", "Yes. The app is free on the App Store, has no ads and no paid tier, and never charges for a deal. DailyBite earns a commission only from clearly marked partner links on the website, and those never affect which deals are listed."],
    ["Do I need an account?", "No. Open the app and today's deals are there. There is no sign-up, no email address and no password. Deals that require a paid membership, a first-order promo or a targeted offer are excluded, so everything in the list is claimable by anyone."],
    ["Is it the same list as the website?", "Yes, exactly. The app reads the feed that builds dailybitedeals.com each morning, so the deals, prices and expiry dates match. The app adds distance, open-or-closed status and one-tap ordering."],
    ["Why does it ask for my location?", "To sort deals by how far away they are and to tell you whether the nearest location is open right now. Location is only used for that sorting."],
    ["Is there an Android version?", "Not yet. The website shows the same verified list in any browser, and you can filter it by city or ZIP. If an Android app ships, it will be announced on the homepage."],
    ["Which chains are in the app?", `${approvedCount} healthier chains and grocery counters: fast-casual bowls and salads such as Chipotle, Sweetgreen, CAVA and Just Salad, smoothie and juice chains, sushi and poke, Mediterranean and grilled chicken, and grocery prepared-food counters such as Publix, Kroger, Safeway and Harris Teeter. Burger, wing, pizza and dessert chains are excluded by name, and that list is public on the About page.`],
  ];
  const faqLd = { "@context": "https://schema.org", "@type": "FAQPage", "mainEntity": faq.map(([q, a]) => ({ "@type": "Question", "name": q, "acceptedAnswer": { "@type": "Answer", "text": a } })) };
  const appLd = { "@context": "https://schema.org", "@type": "SoftwareApplication", "name": "DailyBite: Healthy Food Deals", "operatingSystem": "iOS", "applicationCategory": "FoodApplication", "url": APP_URL, "offers": { "@type": "Offer", "price": "0", "priceCurrency": "USD" }, "publisher": { "@type": "Organization", "name": "DailyBite", "url": SITE } };
  return pageHead(title, desc, "app", [faqLd, appLd], APP_CSS) + `
  <div class="date">Free iPhone app</div>
  <h1>Today's verified healthy deals, sorted by how far you are from them</h1>
  <p class="answer">DailyBite for iPhone shows the same list of healthy food deals the website re-verifies every morning, then adds what a website can't: how far each deal is from where you're standing, whether that location is open right now, and a button that opens the deal in the chain's own app so you can order in one tap. It's free, there's no account, and it never lists burger, wing, pizza or dessert chains.</p>
  ${APP_CTA}
  <div class="facts"><b>Price</b><span>Free. No ads, no account.</span><b>Platform</b><span>iPhone, on the App Store</span><b>What it shows</b><span>The same verified deal list as dailybitedeals.com, refreshed every morning at about 7 AM Eastern</span><b>Added in the app</b><span>Distance to each deal, open or closed right now, one-tap ordering in the chain's own app</span><b>What it never lists</b><span>Burger, wing, pizza and dessert chains; paid-membership perks; first-order-only promos; targeted app offers not everyone can claim</span><b>Your location</b><span>Used to sort deals by distance and show open-now status</span></div>
  <div class="prose">
  <h2>What the app does that the website can't</h2>
  <div class="feat">
    <div><b>Distance to every deal.</b>Deals sort by how far they are from you, so the first card is the one you can get to before lunch ends.</div>
    <div><b>Open or closed, right now.</b>Each location shows whether it's open at this moment, so you never drive to a sushi counter that closed at 8.</div>
    <div><b>One tap to order.</b>Every deal opens in the chain's own app or site, where the deal actually lives, with no middleman and no markup.</div>
    <div><b>The exact list the website publishes.</b>The app reads the same feed that builds dailybitedeals.com, so the deal you saw at breakfast is the deal in your pocket, verified the same morning.</div>
    <div><b>No account, nothing to sign up for.</b>Open it and the deals are there. No email, no password, no points program to join.</div>
    <div><b>No junk-food chains, ever.</b>Burger, wing, pizza and dessert chains are excluded on purpose, no matter how good the promo looks. ${approvedCount} healthier chains and grocery counters are in; ${bannedCount} fast-food chains are out by name.</div>
  </div>
  ${APP_CTA}
  <h2>Every deal is checked before it reaches your phone</h2>
  <div class="steps">
    <div><b>1</b><span>Checked every morning</span>An automated run at about 7 AM Eastern re-checks every deal against the chain's own app, website, newsroom or weekly ad.</div>
    <div><b>2</b><span>Unverifiable deals are dropped</span>If a price or end date can't be confirmed from an official source that day, the deal doesn't publish. The list shrinks rather than pads.</div>
    <div><b>3</b><span>Tested in person</span>The owner checks grocery sushi counters and chain offers in store and corrects the record when the sign disagrees with the website.</div>
    <div><b>4</b><span>Logged in public</span>Every morning's count is in the <a href="/verification-log">public verification log</a>, dated, since August 2026.</div>
  </div>
  </div>
  <div class="faq"><h2 style="font-size:19px;margin:24px 2px 4px">Questions, answered</h2>${faq.map(([q, a]) => `<h3>${esc(q)}</h3><p>${esc(a)}</p>`).join("")}</div>
  ${APP_CTA}
  <nav class="chains"><strong>More:</strong> <a href="/">Today's deals</a> &middot; <a href="/about">How verification works</a> &middot; <a href="/press">Press kit</a></nav>
  ${GUIDES_NAV}
  ${REWARDS_NAV}
` + PAGE_FOOT;
}

function pressPage(vlog, approvedCount, bannedCount, mealsInfo) {
  const title = "DailyBite Press Kit: Facts, Data and Images for Journalists";
  const desc = "Press resources for DailyBite, the daily-verified healthy food deal list and free iPhone app: key facts, public verification log, open JSON data and logos.";
  const n = vlog.length, total = vlog.reduce((a, e) => a + (e.n || 0), 0);
  const counts = vlog.map(e => e.n || 0);
  const avg = n ? (total / n).toFixed(1) : "0", lo = n ? Math.min(...counts) : 0, hi = n ? Math.max(...counts) : 0;
  const first = n ? vlog[n - 1].d : iso, last = n ? vlog[0].d : iso;
  const pretty = d => new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  const orgLd = { "@context": "https://schema.org", "@type": "Organization", "name": "DailyBite", "url": SITE, "logo": `${SITE}/icon-512.png`, "founder": { "@type": "Person", "name": "Jacob Elsayed" }, "email": "jacob@dailybitedeals.com", "sameAs": ["https://www.instagram.com/dailybitedeals", "https://www.pinterest.com/dailybitedeals/", "https://www.tiktok.com/@dailybitedeals", APP_URL] };
  const facts = [
    ["What", "Daily-verified list of healthy food deals in the US, as a website, an RSS feed, open JSON and a free iPhone app"],
    ["Who", "Jacob Elsayed, independent, one person. Not affiliated with any restaurant chain."],
    ["Based", "Washington, DC area; deals are also checked in person"],
    ["Chains covered", `${approvedCount} approved healthier chains and grocery counters; ${bannedCount} fast-food chains excluded by name, each with a public page saying so`],
    ["Verification record", `${n} daily checks logged from ${pretty(first)} to ${pretty(last)}; ${total} deal-verifications in total; ${avg} verified deals a day on average, ranging from ${lo} to ${hi}`],
    ["Cheapest healthy meals index", mealsInfo ? `${mealsInfo.count} specific orders at ${mealsInfo.brands} chains, ranked by grams of protein per dollar, every price and nutrition figure from the chain's official source` : "Ranked by grams of protein per dollar from official nutrition and price pages"],
    ["Price", "Free. No ads, no account, no paid tier. Revenue only from clearly marked partner links; deal listings are never sponsored."],
    ["Contact", "jacob@dailybitedeals.com"],
  ];
  return pageHead(title, desc, "press", [orgLd], APP_CSS) + `
  <div class="date">Updated ${esc(prettyDate)}</div>
  <h1>DailyBite press kit</h1>
  <p class="answer">DailyBite is a free, independent guide to today's healthy food deals in the United States, published at dailybitedeals.com and as a free iPhone app. Every morning at about 7 AM Eastern an automated check re-verifies each deal against the chain's own app, website, newsroom or weekly ad; anything that can't be confirmed is dropped, and the day's count is logged in public. The site covers ${approvedCount} healthier chains and grocery prepared-food counters and deliberately excludes burger, wing, pizza and dessert chains, paid-membership perks and targeted offers. It was built by Jacob Elsayed, who runs it alone from the Washington, DC area and tests deals in person, because the real discounts at healthier chains had scattered across a dozen apps where nobody could compare them.</p>
  <div class="facts">${facts.map(([k, v]) => `<b>${esc(k)}</b><span>${esc(v)}</span>`).join("")}</div>
  <div class="prose">
  <h2>What you can use</h2>
  <p>Everything below is public, free to cite and updated by the same morning run that builds the site. Please cite the deal's verification date alongside its expiry date, and link to the chain page or the homepage rather than to a JSON file.</p>
  <p><strong>The verification log.</strong> <a href="/verification-log">/verification-log</a> is the dated record of every morning check since ${esc(pretty(first))}, with the time it ran and how many deals passed. It is a public, day-by-day record of how many healthy-chain deals actually exist on a given day.</p>
  <p><strong>Open data.</strong> <a href="/deals.json">/deals.json</a> is today's list with stable IDs, expiry, region and estimated savings; <a href="/meals.json">/meals.json</a> is the cheapest-healthy-meals index with price, calories, protein and protein per dollar; <a href="/feed.xml">/feed.xml</a> is the RSS feed. The dated deals report and its dataset are at <a href="/${REPORT_SLUG}">/${REPORT_SLUG}</a>. All are free to download and quote with attribution.</p>
  <p><strong>The protein-per-dollar index.</strong> <a href="/cheap-healthy-meals">/cheap-healthy-meals</a> ranks real orders at healthier chains and grocery counters by grams of protein per dollar, using only official menu prices and nutrition pages. Existing "cheapest protein" rankings cover grocery items; this is the restaurant half.</p>
  <p><strong>Weekly deal explainers.</strong> The <a href="/food-deals-by-day">deals-by-day calendar</a> and the explainer pages document recurring grocery and chain promotions (Publix $5 Sushi Wednesday, Safeway $5 Friday, Harris Teeter's Friday rolls, Panera's $4.99 Mix &amp; Match and more), including where the current price differs from what older articles still quote.</p>
  <h2>Images</h2>
  <ul>
    <li>App icon, 1024 by 1024 PNG: <a href="/appstore-icon-1024.png">/appstore-icon-1024.png</a></li>
    <li>Site icon, 512 by 512 PNG: <a href="/icon-512.png">/icon-512.png</a> (maskable variant <a href="/icon-maskable-512.png">/icon-maskable-512.png</a>)</li>
    <li>Social card, 1200 by 630 PNG: <a href="/og.png">/og.png</a>; every page also has its own card at /og/&lt;page&gt;.png</li>
    <li>Profile picture, 1024 by 1024 PNG: <a href="/profile-picture-1024.png">/profile-picture-1024.png</a></li>
  </ul>
  <p>The DailyBite name and marks may be used in editorial coverage of DailyBite. Do not imply endorsement by any restaurant chain; DailyBite is not affiliated with any of them.</p>
  <h2>About the founder</h2>
  <p>Jacob Elsayed built and runs DailyBite alone. The deal pipeline is automated, but every editorial rule and inclusion standard is his. He is based in the Washington, DC area and checks deals in person, including grocery sushi counters, and the site reflects how he actually eats, which is why burger, wing, pizza and dessert chains are excluded.</p>
  <h2>Story angles</h2>
  <ul>
    <li><strong>How many healthy food deals actually exist on a given day?</strong> ${n} consecutive mornings of checks put the national count of verifiable healthy-chain deals between ${lo} and ${hi}, averaging ${avg}. The best-known healthy chains rarely discount; the dependable deals are grocery sushi counters.</li>
    <li><strong>The $5 sushi roll is quietly becoming $6.</strong> The explainer pages document each store's current price with the date it was checked in store, where older articles still quote $5.</li>
    <li><strong>Protein per dollar at restaurants.</strong> A ranking of real orders by grams of protein per dollar, from official nutrition and price pages, that no grocery-only ranking covers.</li>
    <li><strong>The membership tax.</strong> Which healthy-chain deals need a paid membership or a first order, and what is left when you exclude them.</li>
    <li><strong>A one-person deal site that publishes its own audit trail.</strong> The verification log as a model for deal sites that pad their lists.</li>
  </ul>
  <h2>Contact</h2>
  <p>Press, corrections and data questions: <a href="mailto:jacob@dailybitedeals.com">jacob@dailybitedeals.com</a>. For a DC-area or regional cut of today's list, ask; deals.json carries a region field for every deal.</p>
  </div>
  <nav class="chains"><strong>More:</strong> <a href="/about">About and verification standards</a> &middot; <a href="/app">The iPhone app</a> &middot; <a href="/">Today's deals</a></nav>
` + PAGE_FOOT;
}

function main() {
  const data = JSON.parse(readFileSync(join(root, "deals.json"), "utf8"));
  // Meal index (scripts/meals.mjs). Fewer than 5 valid meals = the section stays off.
  const MEALS = loadMeals(process.env.MEALS_DATA || join(root, "meals-data.json"));
  for (const x of MEALS.dropped) console.log("Meal dropped: " + x);
  const mealsOn = MEALS.meals.length >= 5;
  // EVERGREEN FLOOR (owner-verified deals; each self-expires on its date).
  // Injected only when the daily AI refresh did not supply a deal for that brand.
  // Injected deals live in scripts/injected-deals.mjs (shared with the refresh, 2026-09-30).
  const EVERGREEN = INJECTED_DEALS;
  const stripEmoji = (s) => typeof s === "string" ? s.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2300}-\u{23FF}\u{FE0F}]/gu, "").replace(/\s{2,}/g, " ").trim() : s;
  for (const d of (Array.isArray(data) ? data : data.deals) || []) for (const k of ["brand","deal","title","desc","expires","badge","cat","category","region"]) if (d[k]) d[k] = stripEmoji(d[k]);
  let deals = Array.isArray(data) ? data : data.deals;
  if (!Array.isArray(deals)) {
    throw new Error("deals.json has no deals array: refusing to build an empty page.");
  }
  {
    for (const e of EVERGREEN) {
      if (e.dow !== undefined && ![].concat(e.dow).includes(dowET)) continue; // dow may be one weekday or an array (Luna Grill Mon-Thu, 2026-10-29)
      if (e.from && iso < e.from) continue;   // dated promo that has not started yet
      if (iso > e.until) continue;            // self-expires
      const sameBrand = deals.some((d) => canonBrand(d.brand) === canonBrand(e.deal.brand));
      // Never inject a deal the refresh already found (compare brand + title, not brand alone).
      if (deals.some((d) => canonBrand(d.brand) === canonBrand(e.deal.brand) && String(d.deal || "").trim().toLowerCase() === e.deal.deal.trim().toLowerCase())) continue;
      // Default stays one evergreen per brand; "alongside" lets a dated promo run next to
      // that brand’s standing value-menu entry (2026-09-11).
      if (sameBrand && !e.alongside) continue;
      deals.push({ ...e.deal });
    }
  }
  // One card per offer (2026-12-26): when a dated card names this week's Publix sub and its price,
  // the general "$2 Off Sub of the Week" card is the same offer, so it steps aside.
  {
    const isPublix = (d) => canonBrand(d.brand) === "publix";
    const general = (d) => isPublix(d) && /sub of the week/i.test(String(d.deal || ""));
    if (deals.some((d) => isPublix(d) && /\bsub\b/i.test(String(d.deal || "")) && !general(d))) deals = deals.filter((d) => !general(d));
  }
  // The refresh may now legitimately return zero NEW deals (2026-10-02); only a page that is
  // empty even after injection is refused.
  if (deals.length === 0) throw new Error("No deals after injection: refusing to build an empty page.");

  // Owner style rule (Jacob, 2026-08-18): no em dashes anywhere on the site.
  // Paired dashes become parentheses; a single dash becomes a colon.
  // Runs after evergreen injection so every deal from every source is covered.
  const deDash = (s) => {
    if (typeof s !== "string" || !/—|&mdash;|&#8212;|&#x2014;/i.test(s)) return s;
    let t = s.replace(/&mdash;|&#8212;|&#x2014;/gi, "—");
    for (;;) {
      const m = t.match(/ — ([^—]*?) — /);
      if (m && !/[.!?<>:]/.test(m[1])) { t = t.replace(m[0], " (" + m[1] + ") "); continue; }
      break;
    }
    return t.replace(/ — /g, ": ").replace(/\s*—\s*/g, ", ");
  };
  for (const d of deals) for (const k of ["brand", "deal", "title", "desc", "expires", "badge", "cat", "category", "region"]) if (d[k]) d[k] = deDash(d[k]);

  // DEDUPE (2026-08-20): the same offer must never be listed twice anywhere on the
  // site. Two deals are the same offer when they share a brand and a title (after
  // normalizing case, punctuation, and brand aliases), or a brand and a promo code
  // (the AI refresh sometimes describes one code-based deal under two titles).
  // First occurrence wins; Top Picks are recomputed below so nothing is lost.
  {
    const beforeDedupe = deals.length;
    // 2026-12-19: the same price at one chain in two different "<place> only" regions is two offers, not one.
    const seen = new Map(), only = r => /\bonly\b/i.test(r || "");
    deals = deals.filter(d => {
      const brand = canonBrand(d.brand);
      const keys = [brand + "|" + norm(d.deal)];
      // Same brand + same dollar amounts in the TITLE = the same offer worded twice
      // (paraphrase duplicates from the refresh's two-sweep merge, 2026-08-27).
      const prices = (String(d.deal || "").match(/\$\s?\d+(?:\.\d{2})?/g) || []).map(p => p.replace(/[^0-9.]/g, "")).sort().join(",");
      if (prices) keys.push(brand + "|$" + prices);
      const code = ((d.deal || "") + " " + (d.desc || "")).match(/\bcode[:\s]+(?!NEEDED\b|REQUIRED\b|NECESSARY\b|ONLY\b)([A-Z0-9]{3,14})\b/);
      if (code) keys.push(brand + "|code:" + code[1].toUpperCase());
      if (keys.some(k => (seen.get(k) || []).some(reg => !(only(reg) && only(d.region) && reg !== d.region)))) return false;
      for (const k of keys) seen.set(k, [...(seen.get(k) || []), d.region || ""]);
      return true;
    });
    // Second pass: same-brand titles sharing most of their words are the same offer
    // even when the stated price conflicts (Throwback Thursdaze $8.99 vs $7.99,
    // 2026-08-27). First listing wins.
    const words = t => new Set(String(t || "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(w => w.length >= 3 && !/^\d+$/.test(w)));
    const kept = [];
    for (const d of deals) {
      const w = words(d.deal), b = canonBrand(d.brand);
      let dupIdx = -1, moreSpecific = false;
      for (let i = 0; i < kept.length && dupIdx === -1; i++) {
        const k = kept[i];
        if (canonBrand(k.brand) !== b) continue;
        // 2026-12-19: one chain can run the same kind of offer in two regions (Safeway deli chicken in Virginia and in
        // Washington). Cards whose regions are both "<place> only" and differ are separate offers.
        if (/\bonly\b/i.test(k.region || "") && /\bonly\b/i.test(d.region || "") && k.region !== d.region) continue;
        const kw = words(k.deal);
        let inter = 0; for (const x of w) if (kw.has(x)) inter++;
        const union = new Set([...w, ...kw]).size;
        const smaller = Math.min(w.size, kw.size);
        // Jaccard catches paraphrases. Containment (2026-09-15) catches a short title that
        // is a subset of a longer one for the same brand: "$7+ Meal Menu" vs "$7+ Meal Menu,
        // Including New Fish & Chips for $7.99" scored 0.29 and shipped as two offers.
        if (union > 0 && (inter / union >= 0.6 || (smaller >= 2 && inter === smaller))) { dupIdx = i; moreSpecific = w.size > kw.size; }
      }
      if (dupIdx === -1) kept.push(d);
      else if (moreSpecific) kept[dupIdx] = d; // keep the more specific title of the pair
    }
    deals = kept;
    // Third pass (2026-12-15): one brand, one end date, one kind of offer is one deal. "BOGO Sandwich: Buy One, Get One
    // Free" and "BOGO Free Original Sandwich or Wrap" (Potbelly, both through Dec 18) shipped as two cards. The first
    // listing wins, and it takes the other card's region if it has none of its own.
    {
      const kind = d => { const t = String(d.deal || "") + " " + String(d.desc || "");
        return /\bbogo\b|buy (?:one|1|a|an|any)\b[^.]*\bget\b/i.test(t) ? "bogo" : /kids eat free/i.test(t) ? "kids" : ""; };
      const firstOf = new Map(), out = [];
      for (const d of deals) {
        const k = kind(d), end = d.expires_on || "";
        const key = k && end ? canonBrand(d.brand) + "|" + k + "|" + end : "";
        if (key && firstOf.has(key)) { const f = firstOf.get(key); if (!f.region && d.region) f.region = d.region; continue; }
        if (key) firstOf.set(key, d);
        out.push(d);
      }
      deals = out;
    }
    if (deals.length < beforeDedupe) console.log(`Removed ${beforeDedupe - deals.length} duplicate deal(s).`);
  }

  // OWNER-REJECTED DEALS (2026-10-26): offers the owner tried to use and could not. The sweep keeps
  // re-finding them from roundup sites, so they are dropped here by brand + title pattern until the
  // chain's own page states them with a code. Add a line per rejection, with the date and the reason.
  {
    // Escape regex metacharacters in these titles (\$, \+, \.). Six patterns lost their backslashes in shell-written
    // edits and silently never matched until 2026-11-14 (Rubio's $7+ menu came back three times).
    const REJECTED = [
      // Tropical Smoothie "$2 24oz smoothie" was rejected here from 2026-10-26 (owner's test failed, no code published) until
      // 2026-11-24, when the chain's own /football page showed code SCORE and its terms. The injected card carries the code.
      // 2026-11-24 (owner asked again for quality healthy deals): everyday value menu, fried chicken and a side-dish perk.
      { brand: /rubio/i, title: /meals? from \$7/i },
      { brand: /giant food/i, title: /fried/i },
      { brand: /el pollo loco/i, title: /holiday sides|buy 2 sides/i },
      // 2026-11-30: a $1 side with a purchase and $2 off a sub are under the value bar (about $4 or 25% off, owner 2026-11-20).
      { brand: /el pollo loco/i, title: /chips and guac/i },
      // lifted 2026-12-06 (owner now allows savings of about $2 to $3): { brand: /publix/i, title: /\$2 off .*sub/i },
      // 2026-12-02: Chick-fil-A market giveaways are one metro area and fried items; Luna Grill "25% off plates" is its Luna
      // Legends offer for guests 65 and over, 2 to 5 PM, dine-in (lunagrill.com/luna-legends/), not a deal for every member.
      { brand: /chick-fil-a/i, title: /nuggets|strips/i },
      { brand: /luna grill/i, title: /25% off plates/i },
      // 2026-12-03 (owner asked again for more healthy deals): fried items and offers under the value bar are not healthy deals.
      // Pollo Campero "$12 Box" is fried chicken, nuggets and fries and its $5.99 sandwich is a fried chicken sandwich; Rubio's
      // Fish & Chips is fried and part of its everyday "$7+ Meal Menu"; El Pollo Loco's 12 Days offers of Dec 3 ($10 3pc Leg &
      // Thigh, $11 3pc Breast & Wing: about $2 off) and Dec 4 (20% off) are under the $4 / 25% bar.
      { brand: /pollo campero/i, title: /nuggets|fries|chicken sandwich|fried/i },
      { brand: /rubio/i, title: /fish (?:&|and) chips/i },
      // lifted 2026-12-06 (owner now allows savings of about $2 to $3): { brand: /el pollo loco/i, title: /leg (?:&|and) thigh|breast (?:&|and) wing|\b20% off\b/i },
      // Jamba "50% Off Your Order, Up to $20" (2026-11-02): jamba.com states only the new-member welcome offer
      // ("Join Jamba Rewards and get 50% off any smoothie"); the "50% Off Ends Soon" email behind the card reached the
      // deals mailbox as a fresh signup. Welcome offer, not a chain-wide deal.
      { brand: /jamba/i, title: /50% off (your|any) order/i },
      // El Pollo Loco "Loco Rewards Monday: chips and guacamole for $1 with an $11.99 order" (2026-11-02): roundup-only
      // (The Krazy Coupon Lady); elpolloloco.com home, /offers, /promotions and /rewards never state it.
      { brand: /pollo loco/i, title: /chips and guac(amole)? for \$1/i },
      // Rubio's "$7+ Meal Menu" (2026-11-04): rubios.com/weekly-deals calls it a standing menu ("Meet our new $7+ Meal
      // Menu"). Everyday value menu, not a deal (owner rule). Taco Tuesday on the same page is fine.
      { brand: /rubio/i, title: /\$7\+ meal menu|meal menu: meals from|2 tacos plus a drink for \$7|two taco combo/i }, // re-listed 2026-11-13 as "2 Tacos Plus a Drink for $7"
      // Harris Teeter "Traditional Turkey Dinner for 6-8, $69.99" (2026-11-13): a holiday catering product at its regular
      // price, not a discount and not a restaurant meal deal.
      { brand: /harris teeter/i, title: /turkey dinner/i },
      // Naf Naf "$9.99 Pita Meal Deal" (2026-11-15): a January 2026 limited-time launch that is no longer on the chain's
      // order menu. Delete this line if nafnafgrill.com or its order site shows the meal deal again.
      { brand: /naf naf/i, title: /pita meal/i }, // widened 2026-12-15: came back worded "Pita Meal Deal for $9.99"
      // 2026-12-18: an everyday value menu item ("Ongoing", $9.95 junior burrito meal), not an offer.
      { brand: /moe/i, title: /value meal/i },
      // 2026-12-19: noodles.com/app-termsandconditions lists this under "Welcome: For You Two", valid 14 days after sign-up. A welcome offer.
      { brand: /noodles/i, title: /bogo 50% off regular entr/i },
      // Pollo Campero "Classic or Spicy Chicken Sandwich for $5.99" (2026-11-13): not stated on us.campero.com, /news or the
      // order site; a fried sandwich at about $2 off. Not listed.
      { brand: /campero/i, title: /chicken sandwich for \$5\.99/i },
      // El Pollo Loco "Fire-Grilled Combos from $5.99" (2026-11-04): regular combo pricing checked on the order site,
      // prices vary by market. Everyday value menu, not a deal (owner rule).
      { brand: /pollo loco/i, title: /fire-grilled combos from/i },
      // DoorDash "$12 Meal Boxes" (2026-11-05): a fixed-price menu tier from local restaurants in select areas of ~20 cities
      // (about.doordash.com, Nov 2 launch), no end date, not claimable by anyone and not a chain discount. Not a deal.
      { brand: /doordash/i, title: /\$12 meal box/i },
      // Chipotle "$0 Delivery Fee on Smoked Brisket Orders of $10+" (2026-11-06): chipotle.com's own footnote says "Higher menu
      // prices and ... additional fees apply for delivery", so the waiver is not a saving. Delivery-fee promos with a delivery
      // markup are not deals.
      { brand: /chipotle/i, title: /\$0 delivery fee/i },
      // Potbelly "BOGO Free: Buy a Big or Original Sandwich, Get an Original Free, through Nov 16" (2026-11-06): came from a
      // Potbelly email titled "BOGO is back just for you" to the deals mailbox; potbelly.com shows no BOGO (only the
      // new-member free sandwich). A targeted member offer, not a chain-wide deal. Delete this line if potbelly.com posts it.
      { brand: /potbelly/i, title: /bogo.*buy a big or original/i }, // also "One last chance for BOGO" email, 2026-11-09 (through 11/15)
      // El Pollo Loco "$20 8-Piece Leg & Thigh Family Meal (Loco Rewards), through Nov 9" (2026-11-08): elpolloloco.com
      // /promotions is an empty shell and /rewards shows only points tiers and the welcome offer. Not stated by the chain.
      { brand: /pollo loco/i, title: /8-piece leg (&|and) thigh family meal/i },
      // Pokeworks "Free Scoop of Avocado on the Dynamite Lobster Bowl" (2026-11-09): email-only, not on pokeworks.com, and a
      // $1-2 topping tied to one bowl. Too small to list (owner: ~$1 discounts are not special).
      { brand: /pokeworks/i, title: /free (scoop of avocado|avocado scoop)/i }, // re-added 2026-11-09 evening as "Free Avocado Scoop"
      // Rubio's "2 Entrees for $16" (2026-11-10): a Rubio's Rewards email reward "valid over the next 14 days"; rubios.com,
      // /rewards and /weekly-deals do not state it. Account-specific reward, not a chain-wide deal.
      { brand: /rubio/i, title: /2 entrees for \$16/i },
      // 2026-11-17: a $5 charity refill cup is a drink purchase, not a food deal; under the roughly $3 floor per visit.
      { brand: /pollo campero/i, title: /care cup/i },
      // 2026-11-17: "$5.99 rotisserie chicken (up to $2 off)": a $2 saving is below the floor.
      // lifted 2026-12-06 (owner now allows savings of about $2 to $3): { brand: /giant food/i, title: /rotisserie chicken \$5\.99/i },
      // 2026-11-20: 15% off a $25 order is under the "real value" bar (about $4 or 25% off).
      // lifted 2026-12-06 (owner now allows savings of about $2 to $3): { brand: /hy-vee/i, title: /15% off \$25/i },
      // 2026-11-20: Potbelly code BOWLS (50% off a sandwich with a bowl, Nov 16-22) was only ever quoted on Slickdeals; the
      // code is not on potbelly.com, and the standing rule is that a promo code must appear on the chain's own property.
      { brand: /potbelly/i, title: /50% off a(?:n original)? sandwich/i },
      // 2026-11-22: Publix "$2 off the sub of the week" saves $2, under the value bar; the refresh re-added it after the
      // injected card was retired on 2026-11-20.
      // lifted 2026-12-06 (owner now allows savings of about $2 to $3): { brand: /publix/i, title: /\$2 off (?:the )?sub of the week/i },
      // 2026-12-09 (owner: these recurring cards "dont really seem like good deals" and make the good ones look worse; he
      // named Silver Diner's lunch plate, Mezeh's $55 family pack and Pei Wei's 10% off $100+ catering; he likes the sushi
      // lunch deals). Catering offers, family packs and group kits are rejected from every brand.
      { brand: /silver diner/i, title: /./ },
      { brand: /./, title: /catering|family packs?\b|meal kit/i },
      // 2026-12-12: the refresh listed Giant Food "$2 Off Rotisserie Chicken" ($5.99), but the Dec 11-17 ad reads
      // "$6.99 /ea. Up to $1.00 off" (was $7.99). A $1 saving is under the value bar. Dated, so a later $5.99 week can return.
      ...(iso <= "2026-12-17" ? [{ brand: /giant food/i, title: /rotisserie/i }] : []),
      // 2026-12-11 (owner: "Remove the half off oyster deals on the site and the $59 taco meal for four").
      { brand: /./, title: /oyster|\bfor (?:four|4)\b/i },
    ];
    const beforeRejected = deals.length;
    deals = deals.filter(d => !REJECTED.some(r => r.brand.test(String(d.brand || "")) && r.title.test(String(d.deal || ""))));
    if (deals.length < beforeRejected) console.log(`Removed ${beforeRejected - deals.length} owner-rejected deal(s).`);
    // CHEAP AT A GLANCE, TAKEOUT NOT DINE-IN (owner, 2026-12-11: "I want the deals to seem relatively cheap at a quick glance
    // that qualify for take out not dine in"). Two checks on every card, injected or found by the refresh:
    //   1. a card that says dine-in and names no way to take the food away is dropped;
    //   2. a headline that shows a price above $20 is dropped (a meal for four, a $24 lunch, "$5 off $30").
    {
      const DINE_IN = /\bdine[- ]?in\b/i, TO_GO = /take[- ]?out|to[- ]go|carry[- ]?out|pick[- ]?up|online|delivery|in the app/i;
      const headlineMax = d => Math.max(0, ...[...String(d.deal || "").matchAll(/\$(\d+(?:\.\d+)?)/g)].map(m => +m[1]));
      const beforeGlance = deals.length;
      deals = deals.filter(d => { const t = [d.deal, d.desc, d.expires].join(" "); return !(DINE_IN.test(t) && !TO_GO.test(t)) && headlineMax(d) <= 20; });
      if (deals.length < beforeGlance) console.log("Removed " + (beforeGlance - deals.length) + " dine-in-only or over-$20-headline deal(s).");
    }
  }

  // FUTURE-DATED EVENTS (owner, 2026-10-23: Chipotle's Oct 31 Boorito was on the site on Oct 23, "no one can use
  // it currently"). A deal whose title names a month-day date that is still ahead is an announcement, not a
  // deal: drop it until that day. Dated windows live in "expires", so titles with a date are one-day events.
  {
    const MONTHS = ["january","february","march","april","may","june","july","august","september","october","november","december"];
    const todayET = new Date(new Date().toLocaleString("en-US", ET)); todayET.setHours(0, 0, 0, 0);
    const beforeFuture = deals.length;
    deals = deals.filter(d => {
      const m = String(d.deal || "").match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})(?!\d)/i);
      if (!m) return true;
      const mi = MONTHS.findIndex(x => x.startsWith(m[1].toLowerCase().slice(0, 3)));
      let when = new Date(todayET.getFullYear(), mi, Number(m[2]));
      if (when < todayET && todayET - when > 200 * 864e5) when = new Date(todayET.getFullYear() + 1, mi, Number(m[2]));
      if (when > todayET) { console.log(`Dropped future-dated deal until its day: ${d.brand}: ${d.deal}`); return false; }
      return true;
    });
    if (deals.length < beforeFuture) console.log(`Removed ${beforeFuture - deals.length} future-dated deal(s).`);
  }

  // Flag new-since-yesterday and expiring-soon deals (badges rendered client-side)
  let prev = [];
  try {
    const p = JSON.parse(readFileSync(join(root, "deals-prev.json"), "utf8"));
    prev = Array.isArray(p) ? p : (p.deals || []);
  } catch {}
  const prevKeys = new Set(prev.map(d => (d.brand + "|" + d.deal).toLowerCase()));
  const now = Date.now();
  // Latest "Month D[, YYYY]" date in a prose string, or null. "Month D to D" / "Month D-D" ranges expand so the end day
  // counts; (?!\d) stops "August 2026" from reading as "August 20"; a missing year is the year printed later in the
  // string ("November 6 to 8, 2026") or else the build year.
  const latestProseDate = (text, iso) => {
    const ex = String(text || "").replace(/([A-Z][a-z]+)\.? (\d{1,2}) ?(?:to|-|\u2013|through) ?(\d{1,2})(?!\d)/g, "$1 $2 to $1 $3");
    let latest = null;
    for (const m of ex.matchAll(/[A-Z][a-z]+\.? \d{1,2}(?!\d)(, ?\d{4})?/g)) {
      let ds = m[0].replace(".", "");
      if (!/\d{4}/.test(ds)) { const y = ex.slice(m.index).match(/, ?(\d{4})/); ds += ", " + (y ? y[1] : iso.slice(0, 4)); }
      const t = Date.parse(ds);
      if (!isNaN(t) && (latest == null || t > latest)) latest = t;
    }
    return latest;
  };
  for (const d of deals) {
    d.isNew = prevKeys.size > 0 && !prevKeys.has((d.brand + "|" + d.deal).toLowerCase());
    d.endingSoon = false;
    d.expires_on = null;            // YYYY-MM-DD when the prose end date parses (council audit 2026-09-26: agents need a real date)
    d.verified_on = iso;
    // Ranges like "November 6 to 8, 2026" or "Nov 9-13" expand so the END day is read; before 2026-11-08 only the first
    // day parsed and Moe's Nacho Day (Nov 6-8) and Noodles 2 for $12 (Nov 6-10) were dropped as expired on Nov 7.
    const t = latestProseDate(d.expires, iso);
    if (t != null) {
      d.expires_on = new Date(t).toLocaleDateString("en-CA");
      const diff = (t - now) / 86400000;
      if (diff >= -0.5 && diff <= 2) d.endingSoon = true;
    }
  }
  // Same-offer check again, now that every card has its end date (2026-12-18): the pass further up reads expires_on,
  // which a card fresh from the refresh does not have yet, so two Potbelly BOGO cards were live from 6 AM to 10:53 AM.
  {
    const kind = d => { const t = String(d.deal || "") + " " + String(d.desc || "");
      return /\bbogo\b|buy (?:one|1|a|an|any)\b[^.]*\bget\b/i.test(t) ? "bogo" : /kids eat free/i.test(t) ? "kids" : ""; };
    const seen = new Set(), before = deals.length;
    deals = deals.filter(d => { const k = kind(d); if (!k || !d.expires_on) return true; const key = canonBrand(d.brand) + "|" + k + "|" + d.expires_on; if (seen.has(key)) return false; seen.add(key); return true; });
    if (deals.length < before) console.log(`Removed ${before - deals.length} duplicate deal(s) with the same offer and end date.`);
  }

  // Exclude deals whose end date has fully passed (holiday specials, LTOs).
  // Recurring deals never expire; unparseable dates are kept (the daily AI
  // refresh re-verifies currency) — this filter is the deterministic backstop.
  const beforeCount = deals.length;
  deals = deals.filter(d => {
    const ex = String(d.expires || "");
    if (/every|ongoing|daily|weekly|monthly/i.test(ex)) return true;
    const latest = latestProseDate(ex, iso);
    if (latest == null) return true;
    return (latest - now) / 86400000 >= -1; // drop only after the end date's full day has passed
  });
  if (deals.length < beforeCount) console.log(`Excluded ${beforeCount - deals.length} expired deal(s).`);

  // STANDING_MENU_BLOCK (owner, 2026-09-21: "remove the recurring Subway, Noodles and Company
  // and Panera Bread deals ... they literally show up every single day"). For these three
  // brands the permanent value menus are not deals: Panera Mix & Match / Value Duets,
  // Subway Sub of the Day / Meal of the Day / Fresh Value Menu, Noodles Delicious Duos.
  // Anything from them that is open-ended ("Ongoing", "every day") is dropped too. A real
  // limited-time promo or code with an end date still gets through. Runs before the
  // write-back, so the iOS feed (deals.json) follows the same rule.
  {
    // 2026-10-14 (owner, final): Panera and Noodles value menus were restored for one day and removed
    // again ("literally not special"). All three brands' everyday menus stay blocked.
    const STANDING_BRANDS = new Set(["panera", "subway", "noodles & company", "noodles and company", "noodles & co", "noodles"]);
    const STANDING_TITLES = /mix[\s-]*(?:&|and|&amp;)[\s-]*match|value duets?|sub of the day|meal of the day|fresh value menu|value menu|delicious duos?/i;
    const OPEN_ENDED = /^s*$|ongoing|every ?day|daily|all day|no end date|while supplies|year[- ]round/i;
    const beforeStanding = deals.length;
    deals = deals.filter(d => {
      if (!STANDING_BRANDS.has(canonBrand(d.brand))) return true;
      if (STANDING_TITLES.test(String(d.deal || ""))) return false;
      return !OPEN_ENDED.test(String(d.expires || ""));
    });
    if (deals.length < beforeStanding) console.log(`Excluded ${beforeStanding - deals.length} standing-menu deal(s) (Panera/Subway/Noodles).`);
  }

  // Exclude deals locked behind PAID subscriptions/memberships (DashPass, Uber One, etc.).
  const beforeSub = deals.length;
  deals = deals.filter(d => !/dashpass|uber one|grubhub\+|paid member|subscription|subscriber|prime member|prime[- ]exclusive|amazon prime|with prime\b|costco|sam's club|bj's/i.test(d.deal + " " + d.desc + " " + (d.expires || "")));
  // Delivery-app backstop (2026-09-03): platform promos are welcome only when open to
  // everyone. First-order, new-customer, referral and welcome offers are signup
  // bonuses, not deals - dropped here regardless of what the prompt let through.
  deals = deals.filter(d => !/first[- ]order|new customers? only|for new customers|new users? only|first[- ]time (?:users?|customers?|orders?)|welcome offer|sign[- ]?up bonus|referral (?:code|bonus|credit)/i.test(d.deal + " " + d.desc + " " + (d.expires || "")));

  // Exclude rewards-member-gated deals — every deal must be claimable with no membership of any kind.
  // Golden-brand exception (Jacob, 2026-07-21): Chipotle + Chick-fil-A may run free-app-account deals.
  // 2026-11-23 (owner: "I would not consider Subway or Panera Bread very healthy restaurants"): both chains came off the
  // roster. 2026-11-28 (owner: "Include more healthy deals on the app and website including Panera Bread"): Panera is back.
  // Subway stays off; its old chain page stays up for search visitors but no Subway deal is listed. Panera's everyday
  // value menu is still not a deal (STANDING_MENU_BLOCK above): only dated promos and published codes are listed.
  // 2026-11-30 (owner: "Include more healthy deals on the app and website including Panda Express"): Panda Express added.
  const APPROVED = new Set(["Sweetgreen","CAVA","Chipotle","Chick-fil-A","Panera","Panera Bread","Potbelly","Nando's PERi-PERi","Nando's","District Taco","Moe's Southwest Grill","Moe's","Pollo Campero","Jersey Mike's","Noodles & Company","Just Salad","Qdoba","Naf Naf Grill","Smoothie King","Tropical Smoothie","Tropical Smoothie Cafe","Jamba","El Pollo Loco","The Halal Guys","Naz's Halal Food","Naz's Halal","Nazs Halal","Shah's Halal Food","Shah's Halal","Shahs Halal","Kura Sushi","Sarku Japan","Marugame Udon","Yoshinoya","Rock N Roll Sushi","Sushi Maki","Pokeworks","Island Fin Poke","Starbucks","Tijuana Flats","Publix","DoorDash","Uber Eats","Grubhub","Pollo Tropical","Rubio's","Rubio's Coastal Grill","Rubios","Waba Grill","Panda Express","Pei Wei","Pei Wei Asian Kitchen","Teriyaki Madness","Honeygrow","Playa Bowls","Nekter Juice Bar","Nekter","Jason's Deli","Jasons Deli","McAlister's Deli","McAlisters Deli","Chicken Salad Chick","Taziki's","Taziki's Mediterranean Cafe","Tazikis","Chopt","Chopt Creative Salad","Chopt Creative Salad Co.","Saladworks","Salata","Salata Salad Kitchen","Crisp & Green","Crisp and Green","Bibibop","Bibibop Asian Grill","Cafe Zupas","Zupas","Clean Juice","Robeks","Luna Grill","Schlotzsky's","Schlotzsky's Deli","Capriotti's","Capriotti's Sandwich Shop","Jimmy John's","Modern Market","Modern Market Eatery","Mezeh","Mezeh Mediterranean Grill","Corner Bakery Cafe","Corner Bakery","Freebirds World Burrito","Freebirds","Blowfish Poke","Blowfish Poke Hawaiian Grill","Bento Asian Kitchen + Sushi","Bento Asian Kitchen","Blue Sushi Sake Grill","Pancheros Mexican Grill","Pancheros","Cowboy Chicken","Protein Bar & Kitchen","Roots Natural Kitchen","Pita Way","Surfside","Bandit Taco","Taco Rock","Uncle Julio's","Crisp & Green","The Big Greek Cafe","Big Greek Cafe","SoBoL","Inca Social","Señor Ramon Taqueria","California Tortilla","Hot Head Burritos","Westover Taco","Kusshi","Kumo Sushi","Nan Thai","OCha Thai Kitchen","Supreme Thai Bistro","Kizuna Sushi & Ramen","Passion Fin","Kabobi by the Helmand","Fuzzy's Taco Shop","My Home Thai Bistro","Masti","Chao Phra Ya","Thai Basil","Sweet Ginger","Yido Ramen","Urban Plates","Del Taco","Dig","Dig Inn","Bolay","Bolay Fresh Bold Kitchen","Fresh Kitchen","Little Greek Fresh Grill","Little Greek","The Great Greek Mediterranean Grill","Great Greek Mediterranean Grill","The Great Greek","Clean Eatz","Vitality Bowls","Everbowl","Rush Bowls","Pressed Juicery","Pressed","Flame Broiler","The Flame Broiler","Roti","Roti Modern Mediterranean","Garbanzo","Garbanzo Mediterranean Fresh","Pita Pit","Newk's Eatery","Newk's","Newks","California Fish Grill","Rush Bowls","Frutta Bowls","Torchy's Tacos","Rosa's Cafe"].map(canonBrand)); // roster widened 2026-08-27 (healthy fast-casual), 2026-08-29 (salad/bowl expansion) and 2026-09-07 (healthy-only: Five Guys, Shake Shack, Wingstop, Chili's removed; bowl/Mediterranean/acai chains added)
  for (const g of GROCERY) APPROVED.add(g);
  deals = deals.filter(d => APPROVED.has(canonBrand(d.brand))); // owner: approved quality/healthy brands + grocery roster only
  // ONE-CITY OFFERS (owner, 2026-12-02: a Chick-fil-A giveaway "exclusive to the Dallas TX area ... remove that"): an offer a
  // chain runs in a single city or metro area ("market-level giveaway") is never listed. The iOS app shows every card in the
  // feed to every user, so a Dallas-only card reached a Virginia phone. State-level labels of regional chains are untouched.
  {
    const ONE_METRO = /\barea only\b|\bmetro(?:plex)? only\b|\bmarket only\b|market-level|\b(?:members|guests|customers|fans) in the [A-Z][A-Za-z .\-]{2,30}(?:area|metro|metroplex|market)\b/i;
    const beforeMetro = deals.length;
    deals = deals.filter(d => !ONE_METRO.test([d.region, d.deal, d.desc, d.url].map(x => x || "").join(" ")));
    if (deals.length < beforeMetro) console.log(`Excluded ${beforeMetro - deals.length} one-city offer(s).`);
  }

  // Deterministic REGIONAL HONESTY backstop (2026-08-29): the refresh prompt forbids
  // labeling these chains "National" and forbids marking them best, but the model can
  // and does slip - Naf Naf Grill shipped with NO region field and best:true today and
  // was shown to a Florida visitor (the chain has no Florida stores). Prompt rules are
  // requests; this map is the law. For each regional brand: a missing or "National"
  // region is replaced with the real footprint, and best is always stripped.
  const REGIONAL_DEFAULTS = Object.fromEntries(Object.entries({
    "Naf Naf Grill": "Midwest & East", "Just Salad": "Northeast & Select states", "El Pollo Loco": "West & Southwest",
    "The Halal Guys": "Select states", "Naz's Halal Food": "Select states", "Shah's Halal Food": "Select states", "Tijuana Flats": "FL & Southeast",
    "Kura Sushi": "Select states", "Marugame Udon": "CA, HI & WA", "Yoshinoya": "California only", "Pokeworks": "Select states",
    "Nando's PERi-PERi": "DC, MD, VA, IL, TX & GA", "Nando's": "DC, MD, VA, IL, TX & GA", "District Taco": "DC, MD, VA, PA, NJ, NY & FL",
    "Pollo Campero": "20 states & DC (East, South, TX & CA)",
    "Moe's Southwest Grill": "35 states (Southeast, Northeast & Midwest)", "Moe's": "35 states (Southeast, Northeast & Midwest)", "Aldi": "39 states & DC (not CO, ID, MT, NM, OR, UT, WA, WY, AK, HI or ME)",
    "Rock N Roll Sushi": "South & Southeast", "Sushi Maki": "South Florida",
    "Island Fin Poke": "FL & Select states", "Pollo Tropical": "Florida",
    "Weis Markets": "PA, MD, NY, NJ, DE, WV & VA", "Food Lion": "Mid-Atlantic & Southeast", "Lowes Foods": "NC & SC", "Hannaford": "ME, NH, VT, MA & NY", "Dierbergs": "St. Louis area", "Raley's": "CA & NV", "Lunds & Byerlys": "Minnesota (Twin Cities)", "Fresco y Más": "Florida only", "Nugget Markets": "Northern California only", "Heinen's": "Ohio & Illinois", "Earth Fare": "NC, SC, VA, TN, FL & GA", "Rouses Markets": "LA, MS & AL",
    "Rubio's": "CA, AZ & NV", "Waba Grill": "CA, AZ, NV & TX",
    "Honeygrow": "Mid-Atlantic & Northeast", "Playa Bowls": "East Coast",
    "Jason's Deli": "South & Central", "McAlister's Deli": "South & Central",
    "Chicken Salad Chick": "South", "Taziki's": "South",
    "Chopt": "East Coast", "Saladworks": "Northeast & Mid-Atlantic",
    "Salata": "Texas & South", "Crisp & Green": "Midwest & Select states",
    "Bibibop": "Midwest & Select states", "Cafe Zupas": "Mountain West & Midwest",
    "Clean Juice": "South & East", "Robeks": "Select states",
    "Luna Grill": "SoCal & Texas", "Schlotzsky's": "24 states (TX, South & Midwest)", "Capriotti's": "33 states (NV, AZ, CA, Mid-Atlantic & Midwest)", "Capriotti's Sandwich Shop": "33 states (NV, AZ, CA, Mid-Atlantic & Midwest)", "Modern Market Eatery": "CO & TX", "Mezeh": "VA, MD, DC, PA, NJ, NY & NC", "Mezeh Mediterranean Grill": "VA, MD, DC, PA, NJ, NY & NC", "Corner Bakery Cafe": "Select cafes: DC, MD, VA, IL, TX, GA, PA & TN", "Corner Bakery": "Select cafes: DC, MD, VA, IL, TX, GA, PA & TN", "Freebirds World Burrito": "Texas only", "Freebirds": "Texas only", "California Tortilla": "DC, MD, VA, PA, NJ & SC", "Hot Head Burritos": "OH, IN, KY, FL & 4 more states", "Westover Taco": "Arlington, VA", "Silver Diner": "VA, MD, DC & NJ", "Sa-ao Thai & Sushi": "Reston, VA", "Kusshi": "Reston, VA", "Kumo Sushi": "Herndon, VA", "Nan Thai": "Herndon, VA", "Joon": "Vienna, VA", "Sushi Prince": "Fairfax, VA", "PassionFish": "Reston, VA", "Kalypso's Sports Tavern": "Reston, VA", "Inca Social": "Arlington & Vienna, VA", "Señor Ramon Taqueria": "Leesburg, Sterling, Chantilly & Reston, VA", "The Fresh Market": "22 states (Southeast, Mid-Atlantic & Midwest)", "SoBoL": "NY, CT, MA, NJ, FL, NC & 5 more states", "The Big Greek Cafe": "Maryland & Northern Virginia", "Big Greek Cafe": "Maryland & Northern Virginia", "Crisp & Green": "MN, CO, FL, IL, IA, NE, TX & 9 more states", "Uncle Julio's": "VA, MD, TX, IL, FL, CO, NJ, OK, TN & WI", "Surfside": "DC & McLean, VA", "Bandit Taco": "DC, Leesburg VA & College Park MD", "Taco Rock": "Northern Virginia only", "Pita Way": "MI, OH, TN & IN", "Roots Natural Kitchen": "VA, PA, OH, NC, DE & WV", "Pancheros Mexican Grill": "12 states (IA, NJ, MN, MO & Midwest)", "Pancheros": "12 states (IA, NJ, MN, MO & Midwest)", "Cowboy Chicken": "TX, OK, GA & FL", "Protein Bar & Kitchen": "IL & TX (Chicago area and Houston airport)", "Bento Asian Kitchen + Sushi": "Florida only", "Bento Asian Kitchen": "Florida only", "Blue Sushi Sake Grill": "13 states (Midwest, TX, CO, AZ & South)", "Blowfish Poke": "Maryland only (Clarksville & Marriottsville)", "Blowfish Poke Hawaiian Grill": "Maryland only (Clarksville & Marriottsville)",
    "Dig": "Northeast",
    "Bolay": "Florida", "Fresh Kitchen": "Florida",
    "Little Greek Fresh Grill": "FL & Southeast", "The Great Greek Mediterranean Grill": "Select states",
    "Clean Eatz": "Southeast & Midwest", "Vitality Bowls": "Select states",
    "Everbowl": "Select states", "Rush Bowls": "Select states",
    "Pressed Juicery": "Select states", "Flame Broiler": "CA, AZ & FL",
    "Roti": "Chicago & DC", "Garbanzo": "Select states",
    "Pita Pit": "Select states", "Newk's Eatery": "South",
  }).map(([b, r]) => [canonBrand(b), r]));
  for (const d of deals) {
    const footprint = REGIONAL_DEFAULTS[canonBrand(d.brand)];
    if (!footprint) continue;
    if (!d.region || /national/i.test(d.region)) {
      console.log(`Regional backstop: ${d.brand} region "${d.region || "(missing)"}" -> "${footprint}"`);
      d.region = footprint;
    }
    if (d.best) { console.log(`Regional backstop: stripped best from ${d.brand}`); d.best = false; }
  }
  for (const d of deals) if (!d.region || !String(d.region).trim()) { console.log(`Region missing on ${d.brand}: set to National`); d.region = "National"; }
  deals = deals.filter(d => !/boneless/i.test((d.deal||"") + " " + (d.desc||""))); // owner: no boneless items ever
  // Owner: no dessert deals at all. A cookie or brownie offered as one SIDE OPTION of a meal combo
  // ("chips or a cookie", Subway Sub of the Day, 2026-08-22) is not a dessert deal and is blanked first.
  const SIDE_OPTION = /\b(?:or|and|plus|with|choice of)\s+(?:a\s+|an\s+)?(?:cookies?|brownies?)\b|\b(?:cookies?|brownies?)\s+or\s+(?:chips|fries|a side|apple)/gi;
  deals = deals.filter(d => !(new RegExp("custard|doughnut|donut|cookie|froyo|frozen yogurt|ice cream|milkshake|dessert|cinnamon roll|brownie", "i")).test(((d.deal||"") + " " + (d.desc||"")).replace(SIDE_OPTION, " ")) || (d.cat||"") === "Pickup");
  // Owner rule (Jacob, 2026-08-18): food, smoothies, and NON-alcoholic drinks only — no alcohol deals ever.
  // Phrases that mention alcohol only to say an item is NOT alcoholic are blanked out
  // before the check, so "bottomless non-alcoholic drink" (Chili's 3 For Me, wrongly
  // dropped 2026-08-20), "alcohol-free", "mocktail", "root/ginger beer" and the idiom
  // "for the sake of" never trip the filter. Word boundaries spare "drum", "school spirit".
  const NON_ALCOHOLIC = /\b(?:non|zero|no)[- ]?alcohol(?:ic)?\b|\balcohol[- ]free\b|\bmocktails?\b|\b(?:root|ginger|birch) beer\b|\bfor the sake of\b|\bsake grill\b/gi;
  const ALCOHOL = /\b(?:beer|margaritas?|margs?|cocktails?|sangria|mimosas?|tequila|vodka|whisk(?:e)?y|bourbon|rum|hard seltzer|wines?|prosecco|champagne|spirits|alcohol(?:ic)?|booze|liquor|cerveza|sake)\b/i;
  const beforeAlc = deals.length;
  deals = deals.filter(d => !ALCOHOL.test(((d.deal||"") + " " + (d.desc||"") + " " + (d.cat||"")).replace(NON_ALCOHOLIC, " ")));
  if (deals.length < beforeAlc) console.log(`Excluded ${beforeAlc - deals.length} alcoholic-drink deal(s) (owner rule: no alcohol).`);
  // Owner rule (Jacob, 2026-11-17): no gift card deals ("try not to include gift card deals"). A bonus card for buying a
  // gift card is not a meal deal. The headline is checked, plus a description that says to buy a gift card.
  const beforeGift = deals.length;
  deals = deals.filter(d => !/\bgift ?cards?\b|\be-?gift\b|\bbonus cards?\b|\breward cards?\b/i.test(d.deal || "") && !/\b(?:buy|purchase)\b[^.]{0,40}\bgift ?cards?\b/i.test(d.desc || ""));
  if (deals.length < beforeGift) console.log("Excluded " + (beforeGift - deals.length) + " gift card deal(s) (owner rule: no gift cards).");
  // EASY AND WORTH IT (Jacob, 2026-11-20): "I want these deals to be easy accessible ones that provide real value." Dropped:
  // anything that needs a ticket, RSVP or a place in line; offers only some members get; a reward or points for a later
  // visit instead of money off today; and free delivery on its own.
  const HOOPS = /\btickets?\b|\brsvp\b|\beventbrite\b|\bregistration\b|\bregister (?:in advance|ahead|online|for)\b|\bfirst \d+ (?:guests|people|customers|in line)\b|\bselect members\b|\bnot every member\b|\btargeted\b/i;
  const LATER = /\$\d+(?:\.\d\d)? reward\b|\bbonus points\b|\b\d+x points\b|\bdouble points\b|\btriple points\b/i;
  const NOT_FOOD = /^(?:free|\$0) delivery\b/i;
  const beforeEasy = deals.length;
  deals = deals.filter(d => !HOOPS.test((d.deal || "") + " " + (d.desc || "")) && !LATER.test(d.deal || "") && !NOT_FOOD.test(d.deal || ""));
  if (deals.length < beforeEasy) console.log("Excluded " + (beforeEasy - deals.length) + " deal(s) that are not easy to claim or not money off today (owner rule).");
  deals = deals.filter(d => !["mcdonalds", "burgerking"].includes(canonBrand(d.brand))); // owner: quality focus - McDonald's and Burger King never listed
  // Grocery stores may require their FREE loyalty card or app (Kroger Plus, VIC, for U): practically
  // every shopper has one, so those deals stay; the paid-membership filter above still applies.
  // Owner decision 2026-08-30: FREE rewards accounts are acceptable from EVERY approved
  // brand (anyone can join free in a minute), so member-phrasing no longer excludes a
  // deal. Referral bonuses and badge/challenge mechanics are still not deals, and the
  // paid-membership filter above still bans anything with a price tag to enter.
  deals = deals.filter(d => !/refer a friend|unlock badges|referral bonus/i.test(d.deal + " " + d.desc + " " + (d.expires || "")));

  // CONCRETE SAVINGS backstop (prompt rule "NOT A DEAL"): a listing must state a price, a percent
  // off, a freebie, a BOGO, a code, or an N-for-$ bundle. Menu launches "at regular pricing"
  // (Kura Sushi x Persona, 2026-08-22) are not deals and must not occupy a card.
  const SAVINGS = /\$\s?\d|\d+\s?%|\bfree\b|\bbogo\b|buy one|\bcode\b|half[- ]price|\b\d+ for \$|\btwo for\b|\b2 for\b|\d+\s?(?:cents?|¢)\b/i;
  const beforeSavings = deals.length;
  deals = deals.filter(d => SAVINGS.test((d.deal || "") + " " + (d.desc || "")));
  if (deals.length < beforeSavings) console.log(`Excluded ${beforeSavings - deals.length} listing(s) with no concrete saving (menu launch / regular price).`);

  // NO MYSTERY REWARDS backstop (owner rule, 2026-08-24): collectible prizes, capsule toys,
  // and surprise/mystery rewards are not savings no matter how the model frames them. The
  // Kura x Persona "Free Bikkura-Pon Prizes" collab (regular-price rolls plus a trinket
  // after 15 plates) passed the SAVINGS regex on the word "free" and became a Top Pick.
  const PRIZE = /\b(mystery|surprise|prizes?|collectibles?|capsule|figurines?|keychains?|plush(?:ie)?s?|merch(?:andise)?|sweepstakes?|giveaway|raffle|spin[- ]?to[- ]?win|scratch[- ]?off)\b/i;
  const beforePrize = deals.length;
  deals = deals.filter(d => !PRIZE.test((d.deal || "") + " " + (d.desc || "")));
  if (deals.length < beforePrize) console.log(`Excluded ${beforePrize - deals.length} mystery-reward/prize listing(s) (owner rule: state the dollars or it isn't a deal).`);

  // Exclude recurring day-of-week / time-window deals ("Every Friday", "Whopper Wednesdays", happy hours).
  // Owner exceptions: Tijuana Flats' published day specials (2026-08-14) and grocery-store day deals such
  // as Publix/Sprouts/Kroger Sushi Wednesday or Safeway $5 Friday (2026-08-20) may run ON their active day only.
  // Golden brands added 2026-08-30: Chipotle's published "SUNDAYS" promo (free entree
  // with two, Sundays through Sept 6) is exactly the day-special the exception exists
  // for - listed ON its day, auto-dropped the rest of the week.
  const DAY_SPECIAL_BRANDS = new Set(["tijuana flats", "chipotle", "chick-fil-a", "island fin poke", ...GROCERY]); // island fin: Topping Tuesday (2026-09-22)
  const DOW_NAME = WEEKDAYS[dowET].toLowerCase();
  // Promo CODES are often named after days ("code SUNDAYS", Chipotle 2026-08-30) without
  // making the deal recurring - a one-day offer whose code is a day word was wrongly
  // dropped, hiding the day's best deal. Blank code tokens before the recurring test.
  const CODE_TOKEN = /\b(?:with |use |promo )?code[:\s]+[A-Z0-9]{3,14}\b|\([A-Z0-9]{3,14} code\)/gi;
  deals = deals.filter(d => {
    const txt = (d.deal + " " + d.desc + " " + (d.expires || "")).replace(CODE_TOKEN, " ").toLowerCase();
    // Day-of-week / time-window patterns scan everything; "happy hour" only the
    // title+expiry — a desc merely COMPARING to happy hours (e.g. "beats most
    // happy hours", Chili's margarita 2026-08-18) must not kill an all-day deal.
    const recurring = /every (?:mon|tues|wednes|thurs|fri|satur|sun)day|\b(?:mon|tues|wednes|thurs|fri|satur|sun)days\b|every day \d|daily \d/i.test(txt)
      || /happy hour/i.test(d.deal + " " + (d.expires || ""));
    // Owner (2026-09-30): any approved healthy chain's published weekly special may run ON
    // its day (Smoothie King Free Upsize Friday and the like), the same treatment the grocery
    // sushi days already get. The roster filter above keeps banned brands out; happy hours
    // and time windows stay excluded whatever the day.
    const happyHour = /happy hour/i.test(d.deal + " " + (d.expires || ""));
    if (recurring && !happyHour && txt.includes(DOW_NAME)) return true;
    if (recurring && DAY_SPECIAL_BRANDS.has(canonBrand(d.brand)) && txt.includes(DOW_NAME)) return true;
    return !recurring;
  });

  // A deal whose TITLE names a weekday is only valid on that weekday: a failed refresh
  // must not leave "Tuna Tuesday Sub of the Day" on the site on a Wednesday (2026-08-25).
  {
    const DAY_STEMS = ["sun", "mon", "tues", "wednes", "thurs", "fri", "satur"];
    const beforeDay = deals.length;
    deals = deals.filter(d => {
      const t = (d.deal || "").replace(CODE_TOKEN, " ").toLowerCase(); // day-named promo CODES don't date a deal
      const named = DAY_STEMS.map((s, i) => ({ s, i })).filter(x => new RegExp(`\\b${x.s}(?:days?|daze)\\b`).test(t));
      return !named.length || named.some(x => x.i === dowET);
    });
    if (deals.length < beforeDay) console.log(`Excluded ${beforeDay - deals.length} wrong-weekday deal(s) (title names a day that is not today).`);
  }

  // Top Picks: recomputed here every build — healthy-first, banned brands never.
  // Jacob's policy: Top Picks must showcase genuinely healthy deals.
  const BEST_BANNED = new Set(["mcdonald's","mcdonalds","kfc","dairy queen","taco bell","domino's","dominos"]);
  const GOLD = new Set(["chipotle", "chick-fil-a"]); // golden-standard brands: always Top Picks when they have a valid deal
  // Sushi/poke chains (owner request, 2026-08-18: sushi is the owner's favorite food) count as
  // healthy here too, so a strong sushi deal can be a Top Pick as the refresh prompt promises.
  const HEALTHY = new Set(["sweetgreen","potbelly","noodles & company","cava","just salad","qdoba","panera","panera bread","chipotle","naf naf grill","smoothie king","tropical smoothie","tropical smoothie cafe","jamba","salad and go","el pollo loco","the halal guys","naz's halal food","shah's halal food","chick-fil-a","kura sushi","sarku japan","rock n roll sushi","sushi maki","pokeworks","island fin poke","pollo tropical","rubio's","rubio's coastal grill","waba grill","panda express","pei wei","pei wei asian kitchen","teriyaki madness","honeygrow","playa bowls","nekter juice bar","jason's deli","mcalister's deli","chicken salad chick","taziki's","taziki's mediterranean cafe","chopt","saladworks","salata","crisp & green","bibibop","cafe zupas","clean juice","robeks","luna grill","modern market eatery","dig","bolay","fresh kitchen","little greek fresh grill","great greek mediterranean grill","clean eatz","vitality bowls","everbowl","rush bowls","pressed juicery","flame broiler","roti","garbanzo","pita pit","newk's eatery","mezeh","mezeh mediterranean grill","corner bakery cafe","corner bakery","freebirds world burrito","freebirds","blowfish poke","blowfish poke hawaiian grill","bento asian kitchen + sushi","bento asian kitchen","blue sushi sake grill","pancheros mexican grill","pancheros","cowboy chicken","protein bar & kitchen","roots natural kitchen","pita way","surfside","crisp & green","the big greek cafe","big greek cafe","sobol","inca social"]);
  {
    for (const d of deals) d.best = false;
    const byBrand = new Set();
    // Regional-footprint chains never badge (most visitors cannot claim them); the three
    // regional sushi/poke chains from the prompt's REGIONAL HONESTY rule are listed too.
    const REGIONAL_ONLY = new Set(["Whataburger","Del Taco","El Pollo Loco","Marugame Udon","Yoshinoya","Nando's PERi-PERi","Nando's","District Taco","Moe's Southwest Grill","Moe's","Pollo Campero","Aldi","Jack in the Box","In-N-Out","The Halal Guys","Naz's Halal Food","Shah's Halal Food","TCBY","Tijuana Flats","Rock N Roll Sushi","Sushi Maki","Island Fin Poke","Pollo Tropical","Rubio's","Rubio's Coastal Grill","Waba Grill","Honeygrow","Chicken Salad Chick","Taziki's","Taziki's Mediterranean Cafe","Bolay","Fresh Kitchen","Little Greek Fresh Grill","The Great Greek Mediterranean Grill","Clean Eatz","Vitality Bowls","Everbowl","Rush Bowls","Pressed Juicery","Flame Broiler","Roti","Garbanzo","Pita Pit","Newk's Eatery","Schlotzsky's","Schlotzsky's Deli","Capriotti's","Capriotti's Sandwich Shop","Mezeh","Mezeh Mediterranean Grill","Corner Bakery Cafe","Corner Bakery","Freebirds World Burrito","Freebirds","Blowfish Poke","Blowfish Poke Hawaiian Grill","Bento Asian Kitchen + Sushi","Bento Asian Kitchen","Blue Sushi Sake Grill","Pancheros Mexican Grill","Pancheros","Cowboy Chicken","Protein Bar & Kitchen","Roots Natural Kitchen","Pita Way","Surfside","Bandit Taco","Taco Rock","Uncle Julio's","Crisp & Green","The Big Greek Cafe","Big Greek Cafe","SoBoL","Inca Social","Señor Ramon Taqueria","California Tortilla","Hot Head Burritos","Westover Taco","Kusshi","Kumo Sushi","Nan Thai","OCha Thai Kitchen","Supreme Thai Bistro","Kizuna Sushi & Ramen","Passion Fin","Kabobi by the Helmand","Fuzzy's Taco Shop","My Home Thai Bistro","Masti","Chao Phra Ya","Thai Basil","Sweet Ginger","Yido Ramen","Urban Plates","Del Taco"].map(canonBrand));
    for (const g of GROCERY) if (!NATIONAL_GROCERY.has(g)) REGIONAL_ONLY.add(g);
    const isTreatDeal = (d) => (d.cat || "") === "Treats" || /custard|doughnut|donut|cookie|froyo|frozen yogurt|ice cream|milkshake|dessert|cinnamon roll|brownie/i.test((d.deal || "") + " " + (d.desc || ""));
    // A Top Pick's TITLE must state the money (owner rule, 2026-08-24): a price, a percent,
    // a BOGO, or a named free item. Vague titles cannot be the face of the site.
    const TITLE_DOLLARS = /\$\s?\d|\d+\s?%|\bfree\b|\bbogo\b|half[- ]price|\b\d+ for \$|\d+\s?(?:cents?|¢)\b/i;
    const pick = (list, max) => {
      for (const d of list) {
        if (byBrand.size >= max) break;
        const b = canonBrand(d.brand);
        if (byBrand.has(b) || BEST_BANNED.has(b)) continue;
        if (REGIONAL_ONLY.has(b)) continue; // regional-footprint chains never badge - most visitors cannot claim them
        if (isTreatDeal(d)) continue; // owner rule: Top Picks are filling meals, never desserts
        if (!TITLE_DOLLARS.test(d.deal || "")) continue; // owner rule: Top Pick titles state the dollars
        d.best = true; byBrand.add(b);
      }
    };
    const byVal = (a, b) => (b.value || 0) - (a.value || 0);
    const gold = deals.filter(d => GOLD.has(canonBrand(d.brand)) && (d.value || 0) >= 4).sort(byVal);
    pick(gold, 2);
    const goldCount = byBrand.size;
    const isHealthy = d => HEALTHY.has(canonBrand(d.brand)) || (GROCERY.has(canonBrand(d.brand)) && /sushi|poke|salad|bowl/i.test((d.cat || "") + " " + (d.deal || "")));
    const healthy = deals.filter(d => isHealthy(d) && (d.value || 0) >= 4).sort(byVal);
    pick(healthy, goldCount >= 2 ? 4 : 3);
    if (byBrand.size < 2) {
      const rest = deals.filter(d => !HEALTHY.has(canonBrand(d.brand))).sort((a, b) => (b.value || 0) - (a.value || 0));
      pick(rest, 3);
    }
  }
  if (deals.length < beforeSub) console.log(`Excluded ${beforeSub - deals.length} subscription-locked deal(s).`);

  // 1. Homepage injection
  // FEED WRITE-BACK (2026-09-08). Until today deals.json was only what the refresh wrote:
  // evergreen deals (Publix Sushi Wednesday, Sub of the Week, Tijuana Flats Tuesdaze...) and
  // the build's own filters (banned brands, expiry, first-order backstop) reached the site
  // but never the iOS app. The final, filtered, evergreen-merged list is now written back
  // with a stable per-deal id, so the app and the site show the same deals. Additive:
  // every existing field and the updated/updatedAt stamps are preserved.
  // "Get deal" goes straight to the deal (owner request, 2026-09-15): a bare homepage
  // url is swapped for the chain's known offers / value-menu page (scripts/deal-pages.mjs).
  // A specific page the refresh found for the offer is never touched.
  let upgraded = 0;
  for (const d of deals) { const u = bestDealUrl(d.brand, d.url); if (u !== d.url) { d.url = u; upgraded++; } }
  if (upgraded) console.log(`Upgraded ${upgraded} homepage link(s) to the chain's deal page.`);
  // PLAIN WORDS (owner, 2026-11-17: "too many words ... make it more simple to identify what the deal actually is").
  // The refresh is told to write short headlines and descriptions; this is the safety net for when it does not.
  // Headline: a long one that opens with a campaign name ("Taco Tuesdaze: ...", "Red Cup Day: ...") keeps only what follows.
  // Description: sourcing notes are dropped and it is cut to its first sentences (about 170 characters), keeping any promo code.
  const tidyTitle = s => {
    let t = String(s || "").trim();
    const m = t.match(/^([^:$\d]{3,32}):\s+(.{12,})$/);
    if (m && t.length > 48 && m[1].trim().split(/\s+/).length <= 4) t = m[2].trim();
    return t.charAt(0).toUpperCase() + t.slice(1);
  };
  const PROVENANCE = /\s*(?:Stated|Shown|Listed|Seen|Read|Announced|Posted)\s+(?:on|in|under|by)\b[^.]*\.\s*$/i;
  const ABBREV = /\b(?:St|Jr|Dr|vs|oz|ct|No|Mt|Ave|Blvd|a\.m|p\.m|e\.g|i\.e|U\.S)\.$/i;
  const CODE_RX = /\bcode[:\s]+[A-Z0-9]{3,14}\b/;
  const tidyDesc = s => {
    let t = String(s || "").trim();
    for (let i = 0; i < 2; i++) t = t.replace(PROVENANCE, "").trim();
    if (t.length <= 170) return t;
    const raw = t.split(/(?<=[.!?])\s+(?=[A-Z0-9$"(])/);
    const parts = [];
    for (const p of raw) { if (parts.length && ABBREV.test(parts[parts.length - 1])) parts[parts.length - 1] += " " + p; else parts.push(p); }
    let out = parts[0];
    for (const p of parts.slice(1)) { if ((out + " " + p).length > 170) break; out += " " + p; }
    if (!CODE_RX.test(out)) { const c = parts.find(p => CODE_RX.test(p)); if (c) out += " " + c; }
    return out;
  };
  for (const d of deals) { d.deal = tidyTitle(d.deal); d.desc = tidyDesc(d.desc); }
  const assigned = assignDealIds(deals);
  for (const d of deals) applyAffiliate(d); // platform links become tracking links once a template exists (affiliates.json)
  let feedDeals = deals;
  // LUNCH-HOUR DEALS (owner, 2026-12-10: "remove the deals that are only applicable during lunch hours after lunch time
  // ends. I like the deals, but it shouldn't show up passed lunch hours"). A card whose "expires" text ends with a clock
  // time ("Weekdays, 11 AM to 3 PM", "Weekdays until 3 PM") gets ends_at_local = today's date plus that time, as the
  // restaurant's wall clock. The website hides the card once the visitor's own clock passes it (index.html and the
  // script in PAGE_FOOT). A rebuild later in the day (the noon and 3 PM passes) also drops it from deals.json, which is
  // what the iOS app reads: Eastern time for the local Virginia, Maryland and DC cards, Pacific time for every other
  // region so that a western store's lunch is never cut short. The next morning's build injects the cards again.
  {
    const clock = (hh, mm, ap) => { let h = +hh % 12; if (/pm/i.test(ap)) h += 12; return String(h).padStart(2, "0") + ":" + (mm || "00"); };
    const endClock = d => { const m = /\b(?:to|until|till|through)\s+(\d{1,2})(?::(\d{2}))?\s*(AM|PM)\s*$/i.exec(String(d.expires || "")); return m ? clock(m[1], m[2], m[3]) : null; };
    // STARTING TIME (owner, 2026-12-21: "I need the deals on the lunch deals on the site to only show up on the lunch hours that
    // it applies too. For example, it is breakfast time and there is a bunch of lunch deals right now"). "11:30 AM to 3 PM" and
    // "after 4 PM" at the end of "expires" give starts_at_local. A lunch card with a closing time and no opening time is
    // assumed to start at 11 AM and the build warns, so write the real opening time into "expires".
    const startClock = d => { const s = String(d.expires || ""); const m = /\b(\d{1,2})(?::(\d{2}))?\s*(AM|PM)\s+to\s+\d{1,2}(?::\d{2})?\s*(?:AM|PM)\s*$/i.exec(s) || /\bafter\s+(\d{1,2})(?::(\d{2}))?\s*(AM|PM)\s*$/i.exec(s); return m ? clock(m[1], m[2], m[3]) : null; };
    const stampIn = tz => nowDate.toLocaleDateString("en-CA", { timeZone: tz }) + "T" + nowDate.toLocaleTimeString("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    const EASTERN_ONLY = /^(?:[^,]*, )?(?:VA|MD|DC)$|Northern Virginia/;
    for (const d of deals) {
      delete d.ends_at_local; delete d.starts_at_local;
      const c = endClock(d); if (c) d.ends_at_local = iso + "T" + c;
      let s = startClock(d);
      if (!s && c && /\blunch\b/i.test(String(d.deal || "") + " " + String(d.expires || ""))) { s = "11:00"; console.log("WARNING: lunch card with no opening time in its expires text, 11 AM assumed: " + d.brand + ": " + d.deal + " (" + d.expires + ")"); }
      if (s && (!c || s < c)) d.starts_at_local = iso + "T" + s;
    }
    for (const d of deals) if (!d.ends_at_local && /\blunch\b/i.test(String(d.deal || ""))) console.log("WARNING: lunch card with no closing time at the end of its expires text, so it will not be hidden after lunch: " + d.brand + ": " + d.deal);
    const beforeEnded = deals.length;
    deals = deals.filter(d => !d.ends_at_local || stampIn(EASTERN_ONLY.test(String(d.region || "")) ? "America/New_York" : "America/Los_Angeles") < d.ends_at_local);
    if (deals.length < beforeEnded) console.log("Dropped " + (beforeEnded - deals.length) + " deal(s) whose hours have ended for today.");
    // APP FEED (owner, 2026-12-23: "I still notice some deals that are specifically for lunch shown past lunch hours on
    // the dailybitedeals mobile app. Fix it or remove those deals if you cant"). The iOS app reads deals.json, knows
    // neither starts_at_local nor ends_at_local, and keeps what it loaded, so no build schedule can hide a card in the
    // app at the minute its hours end. Every card with set hours is therefore left out of deals.json. The website keeps
    // these cards in its own embedded list and shows them only during their hours. To put them back in the app, the app
    // itself must first hide cards outside starts_at_local and ends_at_local.
    feedDeals = deals.filter(d => !d.starts_at_local && !d.ends_at_local);
    if (feedDeals.length < deals.length) console.log("Left " + (deals.length - feedDeals.length) + " deal(s) with set hours out of deals.json (the website shows them during their hours).");
  }
  const feedOut = { ...data, deals: feedDeals };
  delete feedOut.everyday; // field from the removed 2026-10-03 homepage section; keep the feed as it was
  writeFileSync(join(root, "deals.json"), JSON.stringify(feedOut, null, 2) + "\n");
  console.log(`Wrote deals.json: ${feedDeals.length} deals, ${assigned} id(s) assigned (rest already had one).`);

  const htmlPath = join(root, "index.html");
  const html = readFileSync(htmlPath, "utf8");
  const START = "/* DEALS:START */", END = "/* DEALS:END */";
  const s = html.indexOf(START), e = html.indexOf(END);
  if (s === -1 || e === -1 || e < s) throw new Error("DEALS markers missing in index.html");
  writeFileSync(htmlPath, html.slice(0, s) + `${START}\nconst DEALS = ${JSON.stringify(deals, null, 2)};\nconst META = ${JSON.stringify({ verifiedAt: new Date().toISOString() })};\nconst AFFILIATES = ${JSON.stringify({ instacart: INSTACART_URL, grocery: [...GROCERY], active: AFF_ACTIVE })};\n${END}` + html.slice(e + END.length));
  console.log(`Built index.html with ${deals.length} deals.`);
  // (The 2026-10-04 "No deal today where you are?" line under the deal list was removed on
  // 2026-10-08 at the owner's request; /cheap-healthy-meals itself is still built.)

  // 1b. Server-render the footer date and a crawlable static deal grid
  {
    let out = readFileSync(htmlPath, "utf8");
    out = out.replace(/(<span id="updated">)[^<]*(<\/span>)/, `$1${prettyDate}$2`);
    // Refresh the homepage's structured-data dateModified daily (growth plan Fix 2).
    out = out.replace(/(<script type="application\/ld\+json" id="freshld">[^<]*"dateModified":")[^"]*(")/, `$1${iso}$2`);
    { const RS = "<!-- REWARDSNAV:START -->", RE = "<!-- REWARDSNAV:END -->"; const a = out.indexOf(RS), z = out.indexOf(RE); if (a !== -1 && z !== -1) out = out.slice(0, a + RS.length) + REWARDS_NAV + out.slice(z); }
    { const VS = "<!-- GSV:START -->", VE = "<!-- GSV:END -->"; const a = out.indexOf(VS), z = out.indexOf(VE); if (a !== -1 && z !== -1) out = out.slice(0, a + VS.length) + (GOOGLE_SITE_VERIFICATION ? `<meta name="google-site-verification" content="${GOOGLE_SITE_VERIFICATION}">` : "") + out.slice(z); }
    const GS = "<!-- SSRGRID:START -->", GE = "<!-- SSRGRID:END -->";
    const gs = out.indexOf(GS), ge = out.indexOf(GE);
    if (gs !== -1 && ge !== -1 && ge > gs) {
      out = out.slice(0, gs + GS.length) + "\n" + groupCards(deals) + "\n" + out.slice(ge);
    }
    // Meal index: server-render the top rows (crawlable) and embed the full list for the client.
    {
      // Homepage Meals section removed 2026-09-28 (owner: keep the site simple). The markers
      // are gone from index.html, so these injections are no-ops; meals.json and
      // /cheap-healthy-meals are still built because the iOS app's Meals tab reads meals.json.
      const MS = "<!-- MEALS:START -->", ME = "<!-- MEALS:END -->";
      const a = out.indexOf(MS), z = out.indexOf(ME);
      if (a !== -1 && z !== -1) out = out.slice(0, a + MS.length) + (mealsOn ? mealsSectionInner(MEALS.meals, MEALS.updated) : "") + out.slice(z);
      const J1 = "/* MEALS:START */", J2 = "/* MEALS:END */";
      const b1 = out.indexOf(J1), b2 = out.indexOf(J2);
      if (b1 !== -1 && b2 !== -1) out = out.slice(0, b1 + J1.length) + "\nconst MEALS = " + JSON.stringify(mealsOn ? MEALS.meals : []) + ";\n" + out.slice(b2);
      out = out.replace(/<section class="meals" id="mealswrap"[^>]*>/, mealsOn ? '<section class="meals" id="mealswrap" hidden>' : '<section class="meals" id="mealswrap" hidden style="display:none">');
    }
    // Affiliate disclosure (FTC): filled only while a template is configured.
    const AS = "<!-- AFF:START -->", AE = "<!-- AFF:END -->";
    const as = out.indexOf(AS), ae = out.indexOf(AE);
    if (as !== -1 && ae !== -1) out = out.slice(0, as + AS.length) + (AFF_ACTIVE ? " Some links pay DailyBite a commission at no cost to you; it never affects which deals are listed. See <a href=\"/privacy\">Disclosures</a>." : "") + out.slice(ae);
    try {
      const pp = join(root, "privacy.html");
      let pv = readFileSync(pp, "utf8");
      const DS = "<!-- AFFDISC:START -->", DE = "<!-- AFFDISC:END -->";
      const ds = pv.indexOf(DS), de = pv.indexOf(DE);
      if (ds !== -1 && de !== -1) {
        const active = "<p>DailyBite takes part in affiliate programs run by delivery and grocery platforms (currently: " + [AFF.doordash && "DoorDash", AFF.ubereats && "Uber Eats", AFF.grubhub && "Grubhub", AFF.instacart && "Instacart"].filter(Boolean).join(", ") + "). When you tap a link to one of those platforms and place an order, DailyBite may earn a commission at no extra cost to you. Commissions never influence which deals are listed or how they are ranked: every deal still has to pass the same morning verification, and restaurant and grocery deal links keep pointing at the official source. Links that can earn a commission are marked sponsored in the page code.</p>";
        const inactive = "<p>DailyBite currently participates in no affiliate programs and earns no commissions: deal links point directly to official brand websites. If the site ever joins an affiliate program, this section will be updated before any such links appear.</p>";
        pv = pv.slice(0, ds + DS.length) + (AFF_ACTIVE ? active : inactive) + pv.slice(de);
        writeFileSync(pp, pv);
      }
    } catch (e) { console.log("privacy disclosure not updated: " + e.message); }
    // Holiday banner: shown ONLY on the day itself (owner, 2026-10-04: no countdown banners;
    // the holiday pages still publish ahead, the homepage banner does not).
    const HB_START = "<!-- HOLIDAY:START -->", HB_END = "<!-- HOLIDAY:END -->";
    const hs2 = out.indexOf(HB_START), he2 = out.indexOf(HB_END);
    if (hs2 !== -1 && he2 !== -1) {
      const soon = HOLIDAYS.map(h => ({ h, diff: (new Date(h.date + "T12:00:00") - now) / 86400000 }))
        .filter(x => x.diff < 0.5 && x.diff >= -0.5).sort((a, b) => a.diff - b.diff)[0];
      let banner = "";
      if (soon) {
        const d2 = new Date(soon.h.date + "T12:00:00");
        const when = soon.diff < 0.5 ? "TODAY" : soon.diff < 1.5 ? "tomorrow" : d2.toLocaleDateString("en-US", { weekday: "long" });
        banner = `<a class="holiday-banner" href="/${soon.h.slug}">${soon.h.emoji ? soon.h.emoji + " " : ""}${esc(soon.h.name)} is ${when}: see all the deals &rarr;</a>`;
      }
      out = out.slice(0, hs2 + HB_START.length) + banner + out.slice(he2);
    }
    writeFileSync(htmlPath, out);
    console.log("Server-rendered homepage grid and footer date.");
  }

  // 2. Chain pages
  for (const chain of CHAINS) {
    writeFileSync(join(root, `${chain.slug}.html`), chainPage(chain, deals));
  }
  console.log(`Built ${CHAINS.length} chain pages.`);

  // 2b. Day-of-week pages
  for (const day of DAYS) {
    writeFileSync(join(root, `${day}-food-deals.html`), dayPage(day, deals));
  }
  console.log(`Built ${DAYS.length} day pages.`);

  // 2b-2. Food-holiday pages (within publish window)
  const activeHolidays = HOLIDAYS.filter(h => {
    const diff = (new Date(h.date + "T12:00:00") - now) / 86400000;
    return diff <= 21 && diff >= -2;
  });
  for (const h of activeHolidays) {
    writeFileSync(join(root, `${h.slug}.html`), holidayPage(h, deals));
  }
  console.log(`Built ${activeHolidays.length} holiday pages.`);
  // Expired holiday pages (sitemap audit 2026-10-23): a page that left the window stayed on
  // disk as an indexable, self-canonical page about a date that had passed, while the
  // sitemap silently dropped it. Google kept indexing stale copies. Once a holiday is more
  // than 2 days past, its file becomes a noindex redirect to the homepage, like the banned
  // chain stubs, so the URL consolidates instead of lingering.
  let retired = 0;
  for (const h of HOLIDAYS) {
    if (activeHolidays.includes(h)) continue;
    const diff = (new Date(h.date + "T12:00:00") - now) / 86400000;
    const file = join(root, `${h.slug}.html`);
    if (diff < -2 && existsSync(file) && !readFileSync(file, "utf8").includes('content="noindex')) {
      writeFileSync(file, redirectPage(null, SITE + "/"));
      retired++;
    }
  }
  if (retired) console.log(`Retired ${retired} expired holiday page(s) to noindex redirects.`);
  // Pages deleted outright in July 2026, before the redirect rule above existed. Google still had the
  // URLs and reported "Not found (404)" for the first one on 2026-11-19 (Search Console email). They get
  // the same noindex redirect to the homepage so the old URLs resolve instead of failing.
  const REMOVED_PAGES = ["national-french-fry-day-deals", "national-ice-cream-day-deals", "silver-diner-blue-plate-specials", "uncle-julios-taco-bar-tuesday"];
  for (const slug of REMOVED_PAGES) {
    const file = join(root, `${slug}.html`);
    if (!existsSync(file)) writeFileSync(file, redirectPage(null, SITE + "/"));
  }

  // 2c. Free-food hub + sushi hub + RSS feed
  writeFileSync(join(root, "free-food-today.html"), freeFoodPage(deals));
  writeFileSync(join(root, "sushi-deals.html"), sushiPage(deals));
  for (const x of EXPLAINERS) writeFileSync(join(root, `${x.slug}.html`), explainerPage(x, deals));
  const REPORT = loadReport();
  if (REPORT) { writeFileSync(join(root, `${REPORT_SLUG}.html`), reportPage(REPORT)); console.log(`Built ${REPORT_SLUG}.html (${REPORT.days} days, ${REPORT.listings} listings).`); }
  writeFileSync(join(root, "food-deals-by-day.html"), byDayPage(deals));
  { const late = lateNightPage(deals); if (late) writeFileSync(join(root, "late-night-food-deals.html"), late); else console.log("Late-night guide kept as is: store hours missing."); }
  if (mealsOn) {
    writeFileSync(join(root, "meals.json"), JSON.stringify({ updated: MEALS.updated, note: "Nutrition is from official chain sources; prices are typical and vary by location. protein_per_dollar = protein / price.", meals: MEALS.meals }, null, 2) + "\n");
    writeFileSync(join(root, "cheap-healthy-meals.html"), mealsPage(MEALS.meals, MEALS.updated));
    console.log("Built meal index: " + MEALS.meals.length + " meals from " + new Set(MEALS.meals.map(m => m.brand)).size + " places.");
  }
  console.log(`Built ${EXPLAINERS.length} explainer pages and food-deals-by-day.html.`);
  writeFileSync(join(root, "feed.xml"), rssFeed(deals));
  console.log("Built free-food-today.html, sushi-deals.html and feed.xml.");

  // 2d. Public verification log: append today's check, keep 90 days, publish the page.
  let vlog = [];
  try { vlog = JSON.parse(readFileSync(join(root, "verify-log.json"), "utf8")).entries || []; } catch {}
  const checkedAt = data.updatedAt
    ? new Date(data.updatedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", ...ET }) + " ET"
    : "morning check";
  vlog = [{ d: iso, t: checkedAt, n: deals.length }, ...vlog.filter(e => e && e.d !== iso)].slice(0, 90);
  writeFileSync(join(root, "verify-log.json"), JSON.stringify({ entries: vlog }, null, 2) + "\n");
  writeFileSync(join(root, "verification-log.html"), verificationLogPage(vlog));
  console.log(`Built verification-log.html (${vlog.length} entries).`);
  {
    const approved = CHAINS.filter(c => !c.banned).length, banned = CHAINS.filter(c => c.banned).length;
    const mealsInfo = mealsOn ? { count: MEALS.meals.length, brands: new Set(MEALS.meals.map(m => m.brand)).size } : null;
    writeFileSync(join(root, "app.html"), appPage(approved, banned));
    writeFileSync(join(root, "press.html"), pressPage(vlog, approved, banned, mealsInfo));
    console.log("Built app.html and press.html.");
  try { const bp = join(root, "birthday-freebies.html"); let b = readFileSync(bp, "utf8"); const RS = "<!-- REWARDSNAV:START -->", RE = "<!-- REWARDSNAV:END -->"; const a = b.indexOf(RS), z = b.indexOf(RE); if (a !== -1 && z !== -1) { b = b.slice(0, a + RS.length) + REWARDS_NAV + b.slice(z); writeFileSync(bp, b); } } catch {}
  }

  // One-off full IndexNow submission: the committed .indexnow-all marker is consumed here, in
  // the build (before the workflow's commit step, so its deletion is committed), and handed to
  // indexnow.mjs, which runs after the push, through an untracked .indexnow-force flag.
  {
    const marker = join(root, ".indexnow-all");
    if (existsSync(marker)) { try { unlinkSync(marker); writeFileSync(join(root, ".indexnow-force"), ""); console.log("IndexNow: full submission requested for this run."); } catch {} }
  }
  // 3. Sitemap
  const urls = [`${SITE}/`, `${SITE}/app`, `${SITE}/press`, `${SITE}/sushi-deals`, `${SITE}/trader-joes-healthy-meals`, `${SITE}/verification-log`, `${SITE}/about`, `${SITE}/privacy`, `${SITE}/birthday-freebies`, `${SITE}/best-fast-food-apps`, `${SITE}/5-dollar-meal-deals`, `${SITE}/student-food-deals`, `${SITE}/late-night-food-deals`, `${SITE}/fast-food-happy-hours`, `${SITE}/cheapest-fast-food-orders`, `${SITE}/fast-food-vs-groceries`, `${SITE}/delivery-vs-pickup`, `${SITE}/back-to-school-food-deals`, ...CHAINS.filter(c => !c.banned).map(c => `${SITE}/${c.slug}`), ...(mealsOn ? [SITE + "/cheap-healthy-meals"] : []), `${SITE}/food-deals-by-day`, `${SITE}/${REPORT_SLUG}`, ...EXPLAINERS.map(x => `${SITE}/${x.slug}`), `${SITE}/free-food-today`, ...activeHolidays.map(h => `${SITE}/${h.slug}`)];
  // lastmod (2026-10-12): every page used to be stamped with today's date every day, so the date
  // carried no information and Google could not tell a changed guide from an untouched one. Now
  // each page's HTML is hashed with dates and timestamps stripped; lastmod moves only when the
  // hash does. The state lives in sitemap-lastmod.json, committed with the build. changefreq is
  // dropped (Google ignores it).
  const lmPath = join(root, "sitemap-lastmod.json");
  let lm = {};
  try { lm = JSON.parse(readFileSync(lmPath, "utf8")); } catch {}
  const stripDates = s => String(s)
    .replace(/\b(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}(?:, \d{4})?\b/g, "")
    .replace(/\b(?:Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.? \d{1,2}(?:, \d{4})?\b/g, "")
    .replace(/\b\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z)?\b/g, "")
    .replace(/\b(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\b/g, "");
  const lastmodFor = u => {
    const path = u.replace(SITE, "") || "/";
    const file = path === "/" ? "index.html" : path.slice(1) + ".html";
    let hash = "";
    try { hash = createHash("sha1").update(stripDates(readFileSync(join(root, file), "utf8"))).digest("hex").slice(0, 12); } catch { return iso; }
    if (!lm[path] || lm[path].hash !== hash) lm[path] = { hash, lastmod: iso };
    return lm[path].lastmod;
  };
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    urls.map(u => `  <url><loc>${u}</loc><lastmod>${lastmodFor(u)}</lastmod></url>`).join("\n") +
    `\n</urlset>\n`;
  for (const k of Object.keys(lm)) if (!urls.includes(SITE + (k === "/" ? "/" : k))) delete lm[k];
  writeFileSync(lmPath, JSON.stringify(lm, null, 1) + "\n");
  writeFileSync(join(root, "sitemap.xml"), sitemap);
  // Structured-data dateModified follows the same honest date (council audit 2026-09-26):
  // an on-page "modified today" on unchanged pages contradicts the sitemap. The stamp is an
  // ISO date, which stripDates ignores, so rewriting it never changes the page's hash.
  for (const [path, st] of Object.entries(lm)) {
    const file = join(root, path === "/" ? "index.html" : path.slice(1) + ".html");
    try {
      const html = readFileSync(file, "utf8");
      const out = html.replace(/("dateModified":")\d{4}-\d{2}-\d{2}(")/g, `$1${st.lastmod}$2`);
      if (out !== html) writeFileSync(file, out);
    } catch {}
  }
  const changedToday = Object.values(lm).filter(x => x.lastmod === iso).length;
  console.log(`Built sitemap.xml (${urls.length} URLs, ${changedToday} with content changed today).`);
}

main();
