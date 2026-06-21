/**
 * ╔══════════════════════════════════════════╗
 * ║     DONANIM TERMİNALİ — BACKEND v1.0    ║
 * ║  Node.js + Express + SQLite + Steam API  ║
 * ╚══════════════════════════════════════════╝
 *
 * HOW TO RUN:
 *   1. npm install express better-sqlite3 node-fetch cors dotenv
 *   2. Create a .env file: STEAM_API_KEY=your_key_here
 *   3. node server.js
 *   4. Open index.html in browser (or serve on port 3000)
 *
 * Get a free Steam API key at: https://steamcommunity.com/dev/apikey
 */

require('dotenv').config();
const express = require('express');
const Database = require('better-sqlite3');
const cors = require('cors');

// Use node-fetch v2 (CommonJS compatible) OR native fetch (Node 18+)
let fetch;
try {
  fetch = globalThis.fetch; // Node 18+ native fetch
  if (!fetch) throw new Error();
} catch {
  fetch = require('node-fetch');
}

const app = express();
const PORT = 3000;

// ─── Middleware ───────────────────────────────────────────────────────────────
app.use(cors()); // Allow requests from frontend (same machine)
app.use(express.json());
app.use(express.static('.')); // Serve index.html from same folder

// ─── SQLite Database Setup ────────────────────────────────────────────────────
const db = new Database('hardware_terminal.db');

// Create tables if they don't exist
db.exec(`
  CREATE TABLE IF NOT EXISTS analyses (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    steam_id    TEXT,
    game_type   TEXT,
    graphics    INTEGER,
    resolution  TEXT,
    playtime    TEXT,
    need_score  REAL,
    result_json TEXT,
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS steam_cache (
    steam_id    TEXT PRIMARY KEY,
    data_json   TEXT,
    cached_at   DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

// ─── Steam API Helper ─────────────────────────────────────────────────────────
const STEAM_KEY = process.env.STEAM_API_KEY || '';

/**
 * Fetches owned games for a given Steam64 ID.
 * Returns simplified array: [{ appid, name, playtime_forever }]
 */
async function fetchSteamGames(steamId) {
  if (!STEAM_KEY) {
    throw new Error('STEAM_API_KEY not set in .env file');
  }

  // Check cache first (valid for 1 hour)
  const cached = db.prepare(
    "SELECT data_json, cached_at FROM steam_cache WHERE steam_id = ?"
  ).get(steamId);

  if (cached) {
    const ageMs = Date.now() - new Date(cached.cached_at).getTime();
    if (ageMs < 3600 * 1000) {
      console.log(`[Steam] Cache hit for ${steamId}`);
      return JSON.parse(cached.data_json);
    }
  }

  const url = `https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/`
    + `?key=${STEAM_KEY}&steamid=${steamId}&include_appinfo=true&include_played_free_games=true`;

  const res = await fetch(url);
  if (!res.ok) throw new Error(`Steam API error: ${res.status}`);

  const json = await res.json();
  const games = (json.response?.games || []).map(g => ({
    appid: g.appid,
    name: g.name || `App ${g.appid}`,
    playtime_forever: g.playtime_forever || 0, // in minutes
  }));

  // Save to cache
  db.prepare(`
    INSERT INTO steam_cache (steam_id, data_json, cached_at)
    VALUES (?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(steam_id) DO UPDATE SET data_json = excluded.data_json, cached_at = excluded.cached_at
  `).run(steamId, JSON.stringify(games));

  console.log(`[Steam] Fetched ${games.length} games for ${steamId}`);
  return games;
}

// ─── Game Classification Engine ───────────────────────────────────────────────

// Keywords to identify game type from name
const FPS_KEYWORDS = ['counter', 'valorant', 'apex', 'overwatch', 'rainbow', 'battlefield', 'call of duty', 'halo', 'quake', 'doom', 'warzone', 'hunt: showdown', 'escape from tarkov', 'pubg'];
const AAA_KEYWORDS = ['cyberpunk', 'witcher', 'red dead', 'elden ring', 'starfield', 'assassin', 'grand theft', 'horizon', 'god of war', 'spider-man', 'hogwarts', 'death stranding', 'dying light'];
const INDIE_KEYWORDS = ['stardew', 'hollow knight', 'celeste', 'hades', 'undertale', 'terraria', 'minecraft', 'factorio', 'rimworld', 'slay the spire', 'vampire survivors'];

/**
 * Classify user based on top 5 most-played games.
 * Returns: { type: 'fps'|'aaa'|'indie', confidence: 0-100, topGames: [] }
 */
function classifyUser(games) {
  if (!games || games.length === 0) {
    return { type: 'unknown', confidence: 0, topGames: [] };
  }

  // Sort by playtime descending
  const sorted = [...games].sort((a, b) => b.playtime_forever - a.playtime_forever);
  const top5 = sorted.slice(0, 5);

  let fpsScore = 0, aaaScore = 0, indieScore = 0;

  for (const game of top5) {
    const name = game.name.toLowerCase();
    const weight = game.playtime_forever; // More hours = more weight

    if (FPS_KEYWORDS.some(k => name.includes(k))) fpsScore += weight;
    else if (AAA_KEYWORDS.some(k => name.includes(k))) aaaScore += weight;
    else if (INDIE_KEYWORDS.some(k => name.includes(k))) indieScore += weight;
    else aaaScore += weight * 0.3; // Default lean toward AAA
  }

  const total = fpsScore + aaaScore + indieScore || 1;
  let type, confidence;

  if (fpsScore >= aaaScore && fpsScore >= indieScore) {
    type = 'fps'; confidence = Math.round((fpsScore / total) * 100);
  } else if (aaaScore >= indieScore) {
    type = 'aaa'; confidence = Math.round((aaaScore / total) * 100);
  } else {
    type = 'indie'; confidence = Math.round((indieScore / total) * 100);
  }

  return {
    type,
    confidence: Math.max(confidence, 30), // minimum 30 to avoid "0%" display
    topGames: top5.map(g => ({
      name: g.name,
      hours: Math.round(g.playtime_forever / 60)
    }))
  };
}

// ─── Decision Engine ──────────────────────────────────────────────────────────

/**
 * Scores: gameType(0-100), graphics(0-100), resolution(0-100), playtime(0-100)
 * Returns needScore (0-100) + 3 tier recommendations
 */
function runDecisionEngine({ gameType, graphics, resolution, playtime }) {
  const needScore = (gameType * 0.40) + (graphics * 0.25) + (resolution * 0.20) + (playtime * 0.15);

  // ── Hardware Tiers ──
  const tiers = {
    budget: {
      label: 'SİSTEM GİRİŞİ (TIER 3)',
      gpu: 'NVIDIA RTX 4060 / AMD RX 7600',
      cpu: 'Intel Core i5-12400F / AMD Ryzen 5 5600',
      ram: '16GB (2x8) DDR4 3600MHz CL16',
      storage: '512GB Gen3 NVMe SSD',
      storageBriefing: 'Kompakt yazılımlar için optimal fiyat/kapasite verimi.',
      estimatedUSD: '700–900$',
      lifespan: '3-4 yıl',
    },
    balanced: {
      label: 'PERFORMANS ODAKLI (TIER 2)',
      gpu: 'NVIDIA RTX 4070 SUPER / AMD RX 7800 XT',
      cpu: 'Intel Core i5-13600K / AMD Ryzen 5 7600X',
      ram: '32GB (2x16) DDR5 5600MHz CL36',
      storage: '1TB Gen4 NVMe M.2 (5000MB/s)',
      storageBriefing: 'Rekabetçi ortamlarda harita dosyaları için optimize edilmiştir.',
      estimatedUSD: '1200–1600$',
      lifespan: '4-5 yıl',
    },
    performance: {
      label: 'YÜKSEK KALİTE (TIER 1)',
      gpu: 'NVIDIA RTX 4080 SUPER / AMD RX 7900 XTX',
      cpu: 'Intel Core i9-14900K / AMD Ryzen 7 7800X3D',
      ram: '32GB (2x16) DDR5 6400MHz CL30',
      storage: '2TB Gen4 NVMe M.2 (7300MB/s)',
      storageBriefing: 'Ağır grafik verileri için yüksek hızlı M.2 veri yolları şarttır.',
      estimatedUSD: '2200–2800$',
      lifespan: '5-6 yıl',
    }
  };

  // ── FPS Estimation ──
  const baseFPS = graphics > 80 ? 90 : graphics > 50 ? 60 : 45;
  const resFactor = resolution > 80 ? 2.2 : resolution > 50 ? 1.5 : 1.0;
  const avgFps = Math.max(30, Math.round(baseFPS / resFactor));
  const fps = {
    min: Math.max(20, avgFps - 15),
    avg: avgFps,
    max: avgFps + 18,
    onePercentLow: Math.max(15, avgFps - 22),
  };

  // ── Smart Checks ──
  const isOverkill = needScore < 45;
  const isBottleneck = (gameType > 70 && graphics > 70 && resolution > 60);
  const sustainabilityScore = Math.round(100 - Math.abs(50 - needScore) * 0.8);

  // ── Risk Analysis ──
  let riskLevel, riskText;
  if (needScore > 80) {
    riskLevel = 'DÜŞÜK';
    riskText = 'Sistem 2 yıl içinde yeni nesil oyunlar için yeterli olacaktır.';
  } else if (needScore > 55) {
    riskLevel = 'ORTA';
    riskText = 'Sistem 3-4 yıl içinde ağır AAA oyunlarda zorluk çekebilir.';
  } else {
    riskLevel = 'YÜKSEK';
    riskText = 'Sistem mevcut oyunlar için yeterli ancak gelecek nesil oyunlarda sınırda kalacaktır.';
  }

  // ── Upgrade Plan ──
  const upgradePlan = [];
  if (needScore < 70) upgradePlan.push({ when: '1-2 yıl sonra', what: 'GPU yükseltme (bir sonraki nesil)' });
  if (playtime > 60)  upgradePlan.push({ when: '2 yıl sonra', what: 'RAM kapasitesini 2 katına çıkar' });
  upgradePlan.push({ when: '3-4 yıl sonra', what: 'Tam sistem yenileme döngüsü' });

  // ── Explanation Engine ──
  const explanations = [];
  if (resolution > 80) explanations.push('4K çözünürlük, GPU gereksinimini %40 artırdı.');
  if (graphics > 80)   explanations.push('Ultra grafik kalitesi, VRAM ihtiyacını kritik seviyeye taşıdı.');
  if (gameType > 80)   explanations.push('AAA oyun profili, CPU + depolama gecikmesi baskısını yükseltti.');
  if (playtime > 80)   explanations.push('15+ saatlik kullanım, termal yönetim kalitesini öncelikli kıldı.');
  if (isBottleneck)    explanations.push('CPU-GPU dengesizliği tespit edildi; performans kaybı riski var.');
  if (isOverkill)      explanations.push('Seçilen sistem ihtiyaçtan fazla güç sunuyor — bütçe kaybı riski.');

  // ── Recommended Tier ──
  let recommended;
  if (needScore > 75)      recommended = 'performance';
  else if (needScore > 48) recommended = 'balanced';
  else                     recommended = 'budget';

  return {
    needScore: Math.round(needScore),
    recommended,
    tiers,
    fps,
    isOverkill,
    isBottleneck,
    sustainabilityScore,
    riskLevel,
    riskText,
    upgradePlan,
    explanations,
  };
}

// ─── API Routes ───────────────────────────────────────────────────────────────

/**
 * GET /api/steam/:steamId
 * Fetches Steam games + classifies user profile
 */
app.get('/api/steam/:steamId', async (req, res) => {
  const { steamId } = req.params;

  // Basic Steam64 ID validation (17-digit number)
  if (!/^\d{17}$/.test(steamId)) {
    return res.status(400).json({ error: 'Geçersiz Steam64 ID. 17 haneli sayı olmalıdır.' });
  }

  try {
    const games = await fetchSteamGames(steamId);
    const classification = classifyUser(games);
    const totalHours = Math.round(games.reduce((s, g) => s + g.playtime_forever, 0) / 60);

    res.json({
      steamId,
      totalGames: games.length,
      totalHours,
      classification,
      rawGames: games, // ← Frontend'in gerçek oyun listesine ihtiyacı var
    });
  } catch (err) {
    console.error('[Steam Error]', err.message);
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/analyze
 * Body: { steamId?, gameType, graphics, resolution, playtime }
 * Returns full hardware decision + saves to SQLite
 */
app.post('/api/analyze', (req, res) => {
  const { steamId, gameType, graphics, resolution, playtime, gameTypeLabel } = req.body;

  if ([gameType, graphics, resolution, playtime].some(v => v === undefined)) {
    return res.status(400).json({ error: 'Eksik parametre: gameType, graphics, resolution, playtime gerekli.' });
  }

  try {
    const result = runDecisionEngine({ gameType, graphics, resolution, playtime });

    // Persist to SQLite
    db.prepare(`
      INSERT INTO analyses (steam_id, game_type, graphics, resolution, playtime, need_score, result_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      steamId || null,
      gameTypeLabel || String(gameType),
      graphics,
      String(resolution),
      String(playtime),
      result.needScore,
      JSON.stringify(result)
    );

    res.json(result);
  } catch (err) {
    console.error('[Analyze Error]', err.message);
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/history
 * Returns last 10 saved analyses
 */
app.get('/api/history', (req, res) => {
  const rows = db.prepare(
    'SELECT id, steam_id, game_type, need_score, created_at FROM analyses ORDER BY id DESC LIMIT 10'
  ).all();
  res.json(rows);
});

// ─── Start Server ─────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n╔══════════════════════════════════════╗`);
  console.log(`║  DONANIM TERMİNALİ BACKEND ONLINE   ║`);
  console.log(`║  http://localhost:${PORT}               ║`);
  console.log(`╚══════════════════════════════════════╝\n`);
  if (!STEAM_KEY) {
    console.warn('⚠️  UYARI: STEAM_API_KEY bulunamadı. .env dosyasını kontrol edin.\n');
  }
});
