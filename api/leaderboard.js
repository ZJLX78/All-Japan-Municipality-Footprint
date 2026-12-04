const ZSET_KEY = "jp_map:lb:scores";
const USERS_KEY = "jp_map:lb:users";
const RL_PREFIX = "jp_map:lb:rl:";

const MAX_MUNICIPALITIES = 1747;
const MAX_SCORE = MAX_MUNICIPALITIES * 5;
const RATE_LIMIT_WINDOW_SEC = 600;
const RATE_LIMIT_MAX = 10;

function getRedisConfig() {
  const url = (
    process.env.UPSTASH_REDIS_REST_URL ||
    process.env.KV_REST_API_URL ||
    ""
  ).replace(/\/+$/, "");
  const token =
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    process.env.KV_REST_API_TOKEN ||
    "";
  return { url, token };
}

async function redisPipeline(commands) {
  const { url, token } = getRedisConfig();
  if (!url || !token) {
    const err = new Error("Redis is not configured");
    err.code = "NOT_CONFIGURED";
    throw err;
  }

  const resp = await fetch(`${url}/pipeline`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(commands),
  });

  if (!resp.ok) {
    throw new Error(`Redis HTTP ${resp.status}`);
  }

  const data = await resp.json();
  if (!Array.isArray(data)) {
    throw new Error("Unexpected Redis pipeline response");
  }
  return data.map((item) => {
    if (item && item.error) {
      throw new Error(String(item.error));
    }
    return item ? item.result : null;
  });
}

function sanitizeName(raw) {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 16);
}

function isValidClientId(id) {
  return typeof id === "string" && /^[a-zA-Z0-9_-]{8,64}$/.test(id);
}

function calcPercentile(rank, total) {
  if (!total || total <= 1) return 100;
  return Math.max(0, Math.min(100, Math.round(((total - rank) / (total - 1)) * 100)));
}

function parseUserRecord(raw, fallbackZScore) {
  if (raw) {
    try {
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (parsed && typeof parsed === "object") {
        return {
          name: sanitizeName(parsed.name) || "Anonymous",
          score: Number(parsed.score) || 0,
          visited: Number(parsed.visited) || 0,
          updatedAt: Number(parsed.updatedAt) || 0,
        };
      }
    } catch {
      // fall through
    }
  }
  const score = Math.floor(Number(fallbackZScore) || 0);
  return { name: "Anonymous", score, visited: 0, updatedAt: 0 };
}

function getClientIp(req) {
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.trim()) {
    return fwd.split(",")[0].trim().slice(0, 64);
  }
  return String(req.socket?.remoteAddress || "unknown").slice(0, 64);
}

async function handleGet(req, res) {
  const query = req.query || {};
  const rawLimit = Number(query.limit);
  const limit = Number.isInteger(rawLimit) ? Math.max(1, Math.min(100, rawLimit)) : 50;
  const clientId = isValidClientId(query.clientId) ? query.clientId : null;
  const fresh = query.fresh === "1";

  const cmds = [
    ["ZREVRANGE", ZSET_KEY, 0, limit - 1, "WITHSCORES"],
    ["ZCARD", ZSET_KEY],
  ];
  if (clientId) {
    cmds.push(["ZREVRANK", ZSET_KEY, clientId]);
    cmds.push(["HGET", USERS_KEY, clientId]);
  }

  const results = await redisPipeline(cmds);
  const rawRange = Array.isArray(results[0]) ? results[0] : [];
  const totalPlayers = Number(results[1]) || 0;
  const myRevRank = clientId ? results[2] : null;
  const myRawRecord = clientId ? results[3] : null;

  const topIds = [];
  const topScores = [];
  for (let i = 0; i < rawRange.length; i += 2) {
    topIds.push(String(rawRange[i]));
    topScores.push(Number(rawRange[i + 1]) || 0);
  }

  let userRows = [];
  if (topIds.length > 0) {
    const [hmgetRes] = await redisPipeline([["HMGET", USERS_KEY, ...topIds]]);
    userRows = Array.isArray(hmgetRes) ? hmgetRes : [];
  }

  const entries = topIds.map((id, idx) => {
    const rec = parseUserRecord(userRows[idx], topScores[idx]);
    return {
      rank: idx + 1,
      name: rec.name,
      score: rec.score,
      visited: rec.visited,
      updatedAt: rec.updatedAt,
      isMe: Boolean(clientId && id === clientId),
    };
  });

  let me = null;
  if (clientId && myRevRank !== null && myRevRank !== undefined) {
    const rank = Number(myRevRank) + 1;
    const rec = parseUserRecord(myRawRecord, 0);
    me = {
      rank,
      totalPlayers,
      percentile: calcPercentile(rank, totalPlayers),
      name: rec.name,
      score: rec.score,
      visited: rec.visited,
      updatedAt: rec.updatedAt,
    };
  }

  if (!fresh && !clientId) {
    res.setHeader("Cache-Control", "public, s-maxage=30, stale-while-revalidate=120");
  } else {
    res.setHeader("Cache-Control", "private, no-store");
  }

  return res.status(200).json({
    totalPlayers,
    entries,
    me,
  });
}

async function handlePost(req, res) {
  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json({ error: "INVALID_JSON" });
    }
  }
  if (!body || typeof body !== "object") {
    return res.status(400).json({ error: "INVALID_BODY" });
  }

  const clientId = body.clientId;
  const name = sanitizeName(body.name);
  const scores = body.scores;

  if (!isValidClientId(clientId)) {
    return res.status(400).json({ error: "INVALID_CLIENT_ID" });
  }
  if (!name) {
    return res.status(400).json({ error: "INVALID_NAME" });
  }
  if (!scores || typeof scores !== "object" || Array.isArray(scores)) {
    return res.status(400).json({ error: "INVALID_SCORES" });
  }

  let totalScore = 0;
  let visitedCount = 0;
  for (const [muniId, rawLvl] of Object.entries(scores)) {
    if (!/^\d{5}$/.test(muniId)) continue;
    const lvl = Number(rawLvl);
    if (!Number.isInteger(lvl) || lvl < 1 || lvl > 5) continue;
    totalScore += lvl;
    visitedCount += 1;
    if (visitedCount > MAX_MUNICIPALITIES) {
      return res.status(400).json({ error: "INVALID_SCORES" });
    }
  }

  if (visitedCount === 0 || totalScore <= 0 || totalScore > MAX_SCORE) {
    return res.status(400).json({ error: "ZERO_SCORE" });
  }

  // Basic per-IP rate limit (10 submits / 10 min)
  const rlKey = `${RL_PREFIX}${getClientIp(req)}`;
  const [rlCount] = await redisPipeline([
    ["INCR", rlKey],
    ["EXPIRE", rlKey, RATE_LIMIT_WINDOW_SEC],
  ]);
  if (Number(rlCount) > RATE_LIMIT_MAX) {
    return res.status(429).json({ error: "RATE_LIMITED" });
  }

  const record = {
    name,
    score: totalScore,
    visited: visitedCount,
    updatedAt: Date.now(),
  };

  // Tie-breaker: higher visitedCount ranks ahead when totalScore is equal
  const zscore = totalScore + visitedCount / 10000;

  const writeResults = await redisPipeline([
    ["ZADD", ZSET_KEY, zscore, clientId],
    ["HSET", USERS_KEY, clientId, JSON.stringify(record)],
    ["ZREVRANK", ZSET_KEY, clientId],
    ["ZCARD", ZSET_KEY],
  ]);

  const revRank = Number(writeResults[2]) || 0;
  const totalPlayers = Number(writeResults[3]) || 1;
  const rank = revRank + 1;

  res.setHeader("Cache-Control", "private, no-store");
  return res.status(200).json({
    ok: true,
    me: {
      rank,
      totalPlayers,
      percentile: calcPercentile(rank, totalPlayers),
      ...record,
    },
  });
}

module.exports = async function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");

  const { url, token } = getRedisConfig();
  if (!url || !token) {
    return res.status(503).json({
      error: "NOT_CONFIGURED",
      message: "Upstash Redis environment variables are not configured.",
    });
  }

  try {
    if (req.method === "GET") {
      return await handleGet(req, res);
    }
    if (req.method === "POST") {
      return await handlePost(req, res);
    }
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "METHOD_NOT_ALLOWED" });
  } catch (err) {
    console.error("Leaderboard API error:", err);
    return res.status(500).json({ error: "INTERNAL_ERROR" });
  }
};
