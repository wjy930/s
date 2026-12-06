# Data sources — fetchability & CORS research

Probed 2026-12-04 (UTC ~12:40) with `curl` from this VM, plus web search.
Current context at probe time: ranked season **M9**, regulation **M-D**.
Rule applied throughout: only report what `curl` actually returned; no invented
endpoints or headers.

## Verdict summary

| Source | Server GET | CORS (`Access-Control-Allow-Origin`) | Strategy |
|---|---|---|---|
| championsbattledata.com API | ✅ 200, JSON | ✅ `*` | **Direct browser fetch** |
| PokeAPI (`pokeapi.co`) | ✅ 200, JSON | ✅ `*` | **Direct browser fetch** |
| OP.GG CDN type icons (`s-stats-platform-cdn.op.gg`) | ✅ 200, SVG/WebP | ✅ `*` | **Direct browser use** (`<img>` or `fetch`) |
| MetaPulse (`metapulse.minim-labs.app`) | ✅ 200, SSR HTML | ❌ none | **Build-time seed only** (fetch + parse HTML) |
| poch.ms | ✅ 200, SSR HTML | ⚠️ inconsistent (`*` on `/en`, none on `/en/leaderboard`, `/en/stats`) | **Build-time seed only** |
| pokemonchamp.club | ✅ 200 with browser UA; ❌ 403 with default curl UA | ❌ none | **Build-time seed only** (browser UA + parse HTML) |
| PokeFeed (`pokefeed.app`) | ✅ 200, Next.js RSC payload | ❌ none | **Build-time seed only** (parse RSC payload; no per-team date published) |

No source requires a CORS proxy for the recommended strategy. A public CORS proxy
is a documented last-resort fallback only for the three HTML team sources, not
something to rely on (see each section).

---

## 1. championsbattledata.com — official Pokémon HOME ranked data

Base: `https://championsbattledata.com`

### Endpoints (all verified)

- `GET /api/rankings?format=Doubles|Singles&season=M1..M9|Current`
- `GET /api/battle/<Format>/<pokemon>?season=<season>` — e.g.
  `/api/battle/Doubles/rillaboom?season=M9` (task example with `season=M8` also
  verified 200, 14,736 bytes)

### Server fetch

✅ Plain GET returns JSON, HTTP 200. Cloudflare-fronted.
`Cache-Control: public, max-age=120, s-maxage=900` on rankings.

### CORS

✅ `Access-Control-Allow-Origin: *` (plus `Access-Control-Allow-Headers: *`,
`Access-Control-Allow-Methods: GET, OPTIONS`) on **both** endpoints, verified
with `-H "Origin: https://example.com"` on GET. Note: `HEAD` on
`/api/battle/...` returns 404 — use GET only.

### Seasons / formats matrix (verified, `total` = `count` in every cell)

| Season | Doubles | Singles |
|---|---|---|
| M9 | 274 | 282 |
| M8 | 262 | 262 |
| M7 | 262 | 262 |
| M6 | 262 | 262 |
| M5 | 235 | 235 |
| M4 | 235 | 235 |
| M3 | 235 | 235 |
| M2 | 213 | 213 |
| M1 | 213 | 213 |

No-params call defaults to `season: "Current"`, `format: "Doubles"`.
Pagination works: `?offset=270&limit=10` returned `offset: 270, count: 4`.
Invalid season (`M99`) → HTTP 400. Unknown Pokémon
(`/api/battle/Doubles/missingno?season=M9`) → 200 with
`{"error":"Pokemon not found.","name":"missingno"}`.

### Response shape

**`/api/rankings`:**

```json
{
  "generatedAt": "2026-12-04T08:00:59.590Z",
  "dataVersion": "20261204080059590",
  "season": "M9", "format": "Doubles",
  "seasons": ["Current", "M9", "M8", "M7", "M6", "M5", "M4", "M3", "M2", "M1"],
  "formats": ["Doubles", "Singles"],
  "total": 274, "offset": 0, "count": 274,
  "rankings": [
    {"position": 1, "name": "Rillaboom", "battleName": "Rillaboom",
     "slug": "rillaboom", "showdownId": "rillaboom"}
  ]
}
```

Rankings carry **rank only — no per-Pokémon usage %** (confirmed: no percentage
field exists in any ranking entry). `slug` is the lowercase hyphenated name
(`indeedee-f`, `rotom-mow`); `showdownId` is the unhyphenated form
(`indeedeef`, `rotommow`).

**`/api/battle/<format>/<pokemon>?season=<season>`:**

```json
{
  "pokemon": "Rillaboom", "showdownId": "rillaboom",
  "format": "Doubles", "season": "M8",
  "date": "01_12_2026",
  "source": "pokemon_champions_assets/battle_data/M8/01_12_2026/Doubles/Rillaboom.csv",
  "columns": ["pokemon", "column_position", "category", "rank", "name",
              "percentage", "stat_up", "stat_down", "hp_points",
              "attack_points", "defense_points", "sp_atk_points",
              "sp_def_points", "speed_points"],
  "rows": [ { "pokemon": "Rillaboom", "column_position": 2,
              "category": "move", "rank": 1, "name": "Grassy Glide",
              "percentage": "97.7%", "percentage_value": 97.7, ... } ]
}
```

Row `category` values (M8 Rillaboom, 52 rows total):
`move` ×10, `held_item` ×10, `teammate` ×10, `stat_alignment` ×10,
`stat_points` ×10, `ability` ×2. Field semantics:

- `move` / `held_item` / `ability`: `name` + `percentage` (string, e.g. `"97.7%"`)
  + numeric `percentage_value`.
- `stat_alignment` is the **nature** table (there is no separate `nature`
  category): `name` = nature (e.g. `Adamant`, 81.5%), `stat_up` / `stat_down`
  (e.g. `Attack` / `Sp. Atk`).
- `stat_points` is the **spread** table: `name` is empty; `hp_points`,
  `attack_points`, `defense_points`, `sp_atk_points`, `sp_def_points`,
  `speed_points` are 0–32 Stat Points, plus `percentage`.
- `teammate`: `name` only — **`percentage` is empty and `percentage_value`
  is `null`** (teammates are ranked with no share given).
- `date` is the daily snapshot date (`DD_MM_YYYY`); `source` names the
  underlying CSV, i.e. data refreshes daily, not live.

### Recommended strategy

**Direct browser fetch.** No key, no auth, CORS `*`. Fetch rankings per
season/format on demand; fetch `/api/battle/...` per Pokémon on demand.
Cache aggressively (data is a daily snapshot; rankings `s-maxage=900`).

---

## 2. PokeAPI — Pokédex / moves / types / calculator data

Base: `https://pokeapi.co/api/v2/` (no key, GET only)

### Server fetch

✅ Plain GET returns JSON, HTTP 200 (Cloudflare cache, `Cache-Control:
public, max-age=86400`).

### CORS

✅ `Access-Control-Allow-Origin: *` on every endpoint probed (also exposes
`X-PokeAPI-Hash`, `X-PokeAPI-Deploy-Date`).

### Endpoints verified (all 200)

| Need | Endpoint | Verified result |
|---|---|---|
| Generation list | `GET /api/v2/generation/` | 9 generations, `generation-i` … `generation-ix` |
| One generation | `GET /api/v2/generation/9/` | `generation-ix`, main region `paldea`, 120 `pokemon_species` |
| Pokémon list | `GET /api/v2/pokemon?limit=1` | `count: 1351` (includes forms) |
| Pokémon | `GET /api/v2/pokemon/rillaboom` | id 812, types, `stats[{stat{name}, base_stat}]`, abilities (+ hidden flag), `sprites.front_default` / `front_shiny` / `other.official-artwork.front_default`, `moves[]` (77 for Rillaboom) |
| Species / forms | `GET /api/v2/pokemon-species/charizard` | `varieties`: `charizard`, `charizard-mega-x`, `charizard-mega-y`, `charizard-gmax`; `genera` (EN: "Flame Pokémon") |
| Form | `GET /api/v2/pokemon-form/charizard-mega-y/` | `form_name: mega-y`, `is_mega: true`, sprites |
| Move | `GET /api/v2/move/thunderbolt` | `power: 90`, `type: electric`, `damage_class: special`, `accuracy: 100`, `pp: 15`, `priority: 0` |
| Type | `GET /api/v2/type/ground` | `damage_relations`: `double_damage_to` / `half_damage_to` / `no_damage_to` / `double_damage_from` / `half_damage_from` / `no_damage_from` |
| Type list | `GET /api/v2/type?limit=100` | 21 types (18 standard + `stellar`, `unknown`, `shadow`) |
| Ability | `GET /api/v2/ability/grassy-surge` | `effect_entries` (EN: "When this Pokémon enters battle, it changes the terrain to Grassy Terrain.") |
| Item | `GET /api/v2/item/life-orb` | id 247, `category: held-items`, `effect_entries`, `fling_power: 30` |

Mega coverage for Champions is good: `/api/v2/pokemon/raichu-mega-y`,
`raichu-mega-x`, `garchomp-mega-z`, `floette-mega`, `froslass-mega`,
`gengar-mega`, `slowbro-mega` **all returned 200**. Mega Charizard Y base
stats verified: HP 78 / Atk 104 / Def 78 / SpA 159 / SpD 115 / Spe 100.
Sprites live on `raw.githubusercontent.com/PokeAPI/sprites/...`
(e.g. `sprites/pokemon/10035.png`, `sprites/pokemon/shiny/10035.png`,
`other/official-artwork/10035.png`).

### Learnsets — important caveat

`pokemon.moves[]` entries carry `version_group_details[]` with
`move_learn_method` (`level-up` / `machine` / …), `version_group`
(`sword-shield`, `scarlet-violet`, …) and `level_learned_at`. These are
**mainline-game learnsets, not Champions learnsets** — there is no Champions
version group in PokeAPI. Champions move availability must be curated from
another source (e.g. OP.GG / poch.ms / pokemonchamp.club move pages) or
maintained as an override list. Do not present PokeAPI learnsets as
"learnable in Champions" without that check.

### Rate limits

No hard rate limit on the REST API. Per PokeAPI's own docs
(`pokeapi.co/docs/v2`, also mirrored at `staging.pokeapi.co/v2`): "Since the
move to static hosting in November 2018, rate limiting has been removed
entirely, but we still encourage you to limit the frequency of requests."
Fair-use policy: **cache responses locally**; non-compliance can mean a
permanent IP ban. (The frequently quoted "100 req/min" is outdated; the
GraphQL endpoint `graphql.pokeapi.co/v1beta2` is the one with a stated
100 calls/hour/IP limit.) Firewall rules: only GET/HEAD/OPTIONS allowed;
URL path/query must not contain `.,*%;:'!@+[`; only `limit` and `offset`
query parameters allowed. Practical guidance from the docs/community:
cache 24 h+, keep parallelism low, back off on 429.

### Recommended strategy

**Direct browser fetch**, with a local cache (Cache Storage / IndexedDB) and
request batching at build/seed time for the static bulk data (all Pokémon,
all moves, all types) so the PWA ships pre-seeded and only fetches
incrementally at runtime. Note PokeAPI has no Chinese names in the default
payload — localized names need `names[]` arrays (present on species/move/
ability resources) or a separate localization pass.

---

## 3. MetaPulse — winning teams (Showdown-replay meta)

Site: `https://metapulse.minim-labs.app/en` (Astro static site, Cloudflare)

### Real URLs (verified)

- Home / meta overview: `/en`
- Teams list: `/en/usage/vgc-reg-md/teams`
- Team detail: `/en/usage/vgc-reg-md/teams/<slug>` — e.g.
  `/en/usage/vgc-reg-md/teams/charizard-gholdengo-regidrago-rillaboom-sneasler-whimsicott`
- Team builder deep link: `/en/team-builder?team=rillaboom,sneasler,whimsicott,regidrago,gholdengo,charizard&f=vgc-reg-md`
- Methodology / data source: `/en/methodology`
- Also: `/en/pokemon/<slug>` (usage pages), `/en/reports/vgc-reg-md`,
  `/en/megas`, `/en/moves`, `/en/items`, `/en/calculator`, `/en/speed-tiers`
- `/en/teams` → **404** (no such route). Sitemap exists at `/sitemap.xml`.

### Server fetch

✅ Plain GET 200. Full data is **server-rendered in the HTML** — no JS
rendering needed. Team detail page contains a full Showdown paste in
`<pre id="paste">` (verified: `Rillaboom @ Life Orb`, EVs, nature, 4 moves per
mon) plus win rate / players / games (verified example: `55% win`,
`88 players · 309 games`). Teams list page at probe time showed **3 teams**
(top repeated teams: 55% / 55% / 42% win rate). No JSON API exists: no
`/api/` references anywhere in the HTML, no `__NEXT_DATA__`, no `fetch(`.

### CORS

❌ **No `Access-Control-Allow-Origin` header** on any page (verified with
`Origin: https://example.com` on GET `/en` and
`/en/usage/vgc-reg-md/teams`). Browser `fetch()` will be blocked.

### Data provenance (from `/en/methodology`)

Built from **public Pokémon Showdown replays** of the Champions formats
("not data from the official game"), re-downloaded every 10 minutes;
24 h / 7 d windows. Teams = exact same 6 Pokémon grouped across ≥5 distinct
players. **Replays do not show Stat Points or nature** — spreads on Pokémon
pages / in the calculator come from Smogon monthly stats. No rental/replica
codes on MetaPulse (Showdown paste only).

### Recommended strategy

**Build-time seed only.** At build time (Node/curl), GET the teams list +
each team detail page, parse `<pre id="paste">` + win-rate/players/games,
store as JSON in the PWA bundle. Refresh on a schedule (data changes every
~10 min; daily is plenty for a PWA seed). Browser cannot fetch it directly
(no CORS); no JS rendering required, so plain HTML parsing suffices.

---

## 4. poch.ms — weekly reports, leaderboard teams, usage stats

Site: `https://poch.ms` (Next.js on Vercel; `/` → 307 to `/en`)

### Real URLs (verified)

- Home: `https://poch.ms/en`
- Leaderboard teams: `https://poch.ms/en/leaderboard?team=<numeric-id>` —
  e.g. `?team=2128740398738927651` (IDs are long integers; linked from the
  homepage). **There is no `/teams` route** (`/teams` → 307 → `/en/teams` →
  404).
- Weekly meta reports: `https://poch.ms/en/report/2026-w48` (report #22,
  11/23–11/29), `.../2026-w46`, `.../2026-w45`; index at `/en/report`;
  RSS at `https://poch.ms/en/rss.xml`.
- Usage stats: `https://poch.ms/en/stats` (verified: "Usage — Garchomp 46%,
  Primarina 32%, Golisopod 25% …").
- Pokédex pages: `https://poch.ms/en/pokedex/<slug>` — e.g.
  `/en/pokedex/persian`, `/en/pokedex/persianalola` (usage %, common
  moves/items/abilities/spreads, "Recent teams running this Pokémon").
- Tools: `/en/calculator`, `/en/tools/speed`, `/en/tools/type-chart`,
  `/en/tools/preview`. Locales: `/en`, `/ja`, `/ko`, `/zh-CN`.
- `robots.txt` disallows `/v2/` (only). Sitemap at `/sitemap.xml`.

### Server fetch

✅ Plain GET 200. Pages are server-rendered; **full team data is embedded
in the HTML** as Next.js flight payload (`self.__next_f`). Verified in the
leaderboard HTML (2,256,402 bytes): JSON fragments such as
`{"tera":null,"nature":"Adamant","moves":["Fake Out","Wood Hammer",
"Grassy Glide","High Horsepower"],"abilityLoc":"Grassy Surge",...}` plus
rental/replica-code mentions. The weekly reports contain usage top-20s,
core-pick builds (ability/move %), risers/fallers and "Notable teams"
(highest-rated teams with rating + author).
No public JSON API was found: no `/api/` references in homepage HTML or in
the sampled JS chunk; no `__NEXT_DATA__`.

### CORS — inconsistent (verified per-route with GET + `Origin`)

- `GET /en` → ✅ `Access-Control-Allow-Origin: *`
- `GET /en/leaderboard` → ❌ **no** `Access-Control-Allow-Origin`
- `GET /en/stats` → ❌ **no** `Access-Control-Allow-Origin`

The homepage header is likely a cached/Vercel-default artifact; the pages
that actually carry team data do **not** send CORS headers. Do not design
around browser-fetching poch.ms.

### Recommended strategy

**Build-time seed only.** At build time, GET `/en/leaderboard` (and/or
`/en/report/*`, `/en/stats`) and extract the embedded team JSON from the
Next.js flight payload, or parse the rendered HTML. No JS rendering needed
(data is in the initial HTML), but the payload is large (~2.3 MB for the
leaderboard) and its internal format is undocumented — pin the extractor
to the observed field names (`nature`, `moves`, `abilityLoc`, `movesLoc`,
`tera`) and re-verify when poch.ms redeploys. Refresh weekly (reports are
weekly; leaderboard is hourly-ish).

---

## 5. pokemonchamp.club — top ladder teams with rental codes

Site: `https://www.pokemonchamp.club` ("Pokémon Trainer Dex", Apache/PHP)

### Real URLs (verified)

- Teams list: `https://www.pokemonchamp.club/en/teams/` — **24 team links
  per page**, pagination `/en/teams/page/2/`, `/page/3/` … (page 13 seen;
  ≥13 pages).
- Team detail: `https://www.pokemonchamp.club/en/teams/<id>/` — e.g.
  `/en/teams/4136/` (verified 200, 61,915 bytes).
- Chinese (default) home: `https://www.pokemonchamp.club/` (redirects
  `/` → `www`, `Content-Language: zh-CN`); move pages e.g.
  `/moves/shell-smash/`.

### Server fetch — User-Agent gated

⚠️ **Default curl UA → HTTP 403** on `/en/teams/` (Apache 403 page).
**Browser UA → HTTP 200** (86,127 bytes list page; 61,915 bytes detail
page). The homepage `/` returns 200 even with curl UA; the 403 is specific
to `/en/teams/` (likely a WAF/UA rule). Build-time fetcher **must send a
browser User-Agent**. Team detail pages also return 200 with browser UA.

### Data exposure — server-rendered HTML, no JSON API

Team detail page contains everything in plain HTML:

- Rental code in page text (verified: `V5YSNNMJC1`, 4 occurrences on page
  4136) and in a `FAQPage` JSON-LD block
  (`<script type="application/ld+json">`): rental code, six members in
  order (`Espathra、Dragapult、Excadrill、Greninja、Staraptor、Venusaur`),
  rules (`M-C`) and result date (`2026-11-04`).
- Per-member build in HTML text: `Espathra (Item: Focus Sash, Ability:
  Speed Boost, Nature: Timid); Dragapult (Item: Choice …); …` plus move
  names (`Protect`, `Trick Room`, …) and stat-points/final-stats text.
- A second JSON-LD `WebPage` block carries title/description/breadcrumb.

There is also a referenced endpoint
`/api/public/mini-code.php?type=team&id=4136&size=320` (a mini-code/QR
image). **Do not use it**: `robots.txt` explicitly disallows `/api/` with
the comment "主流搜索引擎：允许抓取公开页面（数据接口仍然不允许）"
("mainstream search engines may crawl public pages; data APIs are still
not allowed"). The same robots file disallows `/admin/`, `/cron/`,
`/lib/`, `/logs/`, `/database/`, `/public-cache/`, `/uploads/`.

### CORS

❌ **No `Access-Control-Allow-Origin` header** (verified with `Origin`
header, browser UA, on list page). Browser `fetch()` will be blocked.

### Recommended strategy

**Build-time seed only.** At build time, with a browser User-Agent, GET
`/en/teams/` + `/en/teams/page/N/` to enumerate team IDs, then GET each
`/en/teams/<id>/` and parse the HTML (rental code, six members, per-mon
item/ability/nature/moves). No JS rendering needed. Respect robots.txt:
crawl only the public HTML team pages, never `/api/`. Cache seeds; refresh
daily at most (historical-season teams are archived; the list is
ladder-driven, not real-time).

---

## 6. PokeFeed — community team sharing (full builds + rental codes)

Base: `https://pokefeed.app` (Next.js App Router). Added 2026-12-04 as a
4th team source (318 teams at first pull: M-D 20, M-C 209, M-B 89).

### Real URLs (verified)

- Team list, filterable by regulation, 10 per page, default sort = votes:
  `https://pokefeed.app/teams?regulation=m-d&page=1`
  (`m-c`, `m-b` likewise; `totalCount` in the RSC payload gives the real
  totals — M-D 20, M-C 209, M-B 89, total ~318).
- Team detail: `https://pokefeed.app/teams/<slug>` (e.g.
  `/teams/hyper-offense-regidrago-dengo`).

### robots.txt (verified 2026-12-04)

`https://pokefeed.app/robots.txt` allows crawling `/` (only disallows
`/team-builder?`, `/pokemon/*?`, `/auth/`). `/teams` is allowed.

### Server fetch

- ✅ 200 with a plain `curl` UA (no UA gate, unlike pokemonchamp.club).
- Team data lives in the RSC flight payload (`self.__next_f.push(...)`
  chunks): a `{"team": {"regulationId", "format", "team": {"slots": [...]}},
  "names": {...}}` object. Each slot has `species`, `ability`,
  `heldItem`, `nature`, `megaEvolvesTo` (when Mega), `moves` (4) and
  `sp` (Stat Points hp/atk/def/spa/spd/spe). A `"code": "XXXXXXXXXX"`
  field carries the rental/replica code when the author published one
  (82 of 318 teams at first pull). `names` maps every slug to its
  English display name (e.g. `"lifeorb" → "Life Orb"`,
  `"froslass-mega" → "Mega Froslass"`).
- Title comes from the HTML `<title>` tag (e.g.
  `Hyper Offense Regidrago + Dengo | PokeFeed`); the `"title"` keys
  inside the RSC payload frequently match unrelated cards — do not use
  them.
- **No per-team date is published anywhere** (no `createdAt`/`updatedAt`,
  no relative "x days ago", no `<time>` on list or detail pages).
  `updatedAt` therefore falls back to the sync timestamp, so PokeFeed
  teams sort at the top of their regulation block in the newest-first
  ordering. Do not invent dates.

### CORS

❌ none. Build-time seed only.

### Recommended strategy

**Build-time seed only** (same as the other three HTML team sources):
enumerate list pages per regulation, fetch detail pages, parse the RSC
payload, dedupe globally (rental code first, then full-config signature).

---

## 7. OP.GG CDN — Champions type icons

### Verified URL pattern

```
https://s-stats-platform-cdn.op.gg/pokemon/images/type/{type}.svg
```

Found by inspecting the actual `<img>` tags on OP.GG's Pokémon Champions
type pages (e.g. `https://op.gg/zh-cn/pokemon-champions/types/water`).
Example as served on the page (badge is a 12×12 glyph inside a colored
chip):

```html
<img alt="水" width="12" height="12"
     src="https://s-stats-platform-cdn.op.gg/pokemon/images/type/water.svg?image=q_auto:good,f_webp,w_24&v=1796386947" />
```

### Verification (curl, 2026-12-04)

- All 18 standard types return **200** as bare `.svg`
  (`image/svg+xml`, 636–1,249 bytes): `normal` (733 B), `poison` (636 B),
  `dragon` (1,249 B), `fire` (1,138 B), `water` (818 B), plus `bug`,
  `dark`, `electric`, `fairy`, `fighting`, `flying`, `ghost`, `grass`,
  `ground`, `ice`, `psychic`, `rock`, `steel` (all present as `src` in the
  fetched page HTML).
- With OP.GG's query string (`?image=q_auto:good,f_webp,w_24&v=1796386947`)
  the same URLs return **200 `image/webp`** (~120–156 B, 24 px rasterized).
  The `v=` value is a cache-busting version that changes over time — the
  **bare `.svg` URL works without it**, so prefer the bare URL and let the
  CDN serve the current file.
- `stellar.svg` → **404** (with params) / 403 (bare): **no Stellar icon
  exists** on this CDN. There is no Champions-relevant Stellar glyph here.
- `Cache-Control: max-age=31536000` (1 year) — safe to cache hard.

### CORS

✅ `Access-Control-Allow-Origin: *` on the CDN (verified GET + `Origin` on
`.../type/fire.svg`). Direct `<img>` use never needed CORS anyway; `fetch()`
also works.

### Bonus (observed, same CDN)

Pokémon artwork is served from the same host by PokeAPI numeric ID:
`https://s-stats-platform-cdn.op.gg/pokemon/images/pokemon/{id}.png`
(e.g. `10036` = Mega Blastoise, `10041` = Mega Gyarados, `10071` = Mega
Slowbro — all present as `src` in the fetched page). IDs match PokeAPI
`pokemon.id`, so this can be an alternative art source to
`raw.githubusercontent.com/PokeAPI/sprites`.

### Note on "破壳萌"

"破壳萌" is a separate Chinese Pokédex app (by eurekaffeine, Android
"破壳萌图鉴"), not the source of these icons. The icon pattern above is
the one **OP.GG's own Pokémon Champions pages** (`op.gg/.../pokemon-champions/...`)
use — verified from their served HTML. If the existing Space's icons came
from elsewhere, this pattern is still the verified OP.GG equivalent; do not
attribute it to 破壳萌.

### Recommended strategy

**Direct browser use.** Use the bare-SVG pattern in `<img>` tags (or
`fetch` + cache). No proxy, no build step needed. Handle `stellar` as a
missing-asset case (fallback glyph / CSS) since no icon exists.

---

## 8. What this means for the PWA architecture

- **Runtime (direct browser fetch, CORS-open):** championsbattledata.com API
  (usage tabs), PokeAPI (Pokédex, move/type/ability/item data, calculator
  base stats + move power/type/category), OP.GG CDN (type icons, optional
  Pokémon art).
- **Build-time seed (bundled JSON, refreshed on a schedule):** MetaPulse
  teams (HTML `<pre id="paste">`), poch.ms teams (Next.js flight payload
  in HTML), pokemonchamp.club teams (HTML + JSON-LD; browser UA required).
  These three have no CORS and two have no JSON API at all — a client-only
  PWA cannot fetch them live. A public CORS proxy would technically work
  around the missing headers, but it adds a third-party dependency, breaks
  the UA-gating story for pokemonchamp.club, and violates that site's
  robots.txt stance on its `/api/`; treat a proxy as an emergency fallback
  only, never the plan.
- **Calculator gaps to close with curated data:** Champions Lv-50 rules
  (Stat Points 0–32/stat, 66 total, no IVs) are implemented client-side
  from PokeAPI base stats + move data, but PokeAPI learnsets are
  mainline-game version groups, not Champions — Champions move legality
  needs an override list (sourced from OP.GG / poch.ms / pokemonchamp.club
  move pages at build time, or hand-curated). PokeAPI does cover the new
  Champions Mega forms (verified above).
- **Offline story:** seed the PWA bundle at build time with (a) the three
  team-source snapshots, (b) a PokeAPI bulk snapshot (Pokémon/moves/types),
  (c) the 18 OP.GG type SVGs (or hotlink them — they are CORS-open and
  cached for a year). Live-fetch championsbattledata + PokeAPI deltas only
  when online.

---

## 9. 运行时队伍数据（v1.1.10 起：数据同步不再发版）

2026-12-06 实测（curl，`-H "Origin: capacitor://localhost"`）：

| 拉取源 | 状态 | CORS | 缓存头 | 用途 |
|---|---|---|---|---|
| `raw.githubusercontent.com/wjy930/s/main/src/data/seed/...` | 200 | ✅ `access-control-allow-origin: *` | `max-age=300` | **主源**：5 分钟就新鲜 |
| `cdn.jsdelivr.net/gh/wjy930/s@main/src/data/seed/...` | 200 | ✅ `access-control-allow-origin: *` | `max-age=604800, s-maxage=43200` | **备用**：边上缓存最长 12 小时，只当主源失败时用 |
| CloudBase 静态托管（PWA 同源） | 200 | 回显请求 Origin（如 `capacitor://localhost`） | `max-age=300` | 未选用：自动同步要往静态托管传文件得另配腾讯云密钥，改动大；上面两个零新增凭证就能用 |

机制（见 `src/lib/remote-data.ts`）：App 启动时在后台先拉 3KB 的
`_sync-status.json` 比 `generatedAt`，没变就不下载整份 `teams.json`
（1.3MB）；变了再下载并写进 Cache Storage（`pca-data-v1`，不跟 App
版本走，`public/sw.js` 的 activate 白名单留着它），下次打开（或切回
队伍页）即生效。`usage.json` 顺带一起。拉不到（离线/失败）就用包里
带的种子兜底；写缓存前整份校验（队伍数组非空且每支都过 `isTeam`），
不合格绝不覆盖旧数据。

自动同步工作流（`.github/workflows/auto-sync.yml`）从此只推种子文件
到 main，不升版本号、不打 tag、不建 Release、不触发 APK 构建——
推到 main 即生效，用户不用更新 App。版本号只在真正改代码/功能时
才升（人工发版）。
