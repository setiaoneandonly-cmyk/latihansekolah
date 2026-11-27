const KV_KEY = "HALL_OF_FAME_ITEMS_V1";
const MAX_ITEMS = 200;

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function sanitizeText(str, maxLen = 32) {
  return String(str || "")
    .replace(/[<>"'`]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function formatTime(sec) {
  const total = Math.max(0, Math.floor(Number(sec) || 0));
  const mm = String(Math.floor(total / 60)).padStart(2, "0");
  const ss = String(total % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

function buildPlayerKey(entry) {
  return [
    String(entry.name || "").replace(/\s+/g, " ").trim().toLowerCase(),
    String(entry.kelas || "Kelas 8").trim().toLowerCase(),
    String(entry.mapel || "").replace(/\s+/g, " ").trim().toLowerCase()
  ].join("::");
}

function sortHallOfFame(list) {
  return list.slice().sort((a, b) => {
    const scoreDiff = (Number(b.score) || 0) - (Number(a.score) || 0);
    if (scoreDiff !== 0) return scoreDiff;

    const timeA = Number(a.elapsedSec) > 0 ? Number(a.elapsedSec) : 999999;
    const timeB = Number(b.elapsedSec) > 0 ? Number(b.elapsedSec) : 999999;
    if (timeA !== timeB) return timeA - timeB;

    return (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0);
  });
}

function isBetterRecord(candidate, existing) {
  const candScore = Number(candidate.score) || 0;
  const existScore = Number(existing.score) || 0;
  if (candScore > existScore) return true;
  if (candScore < existScore) return false;

  const candTime = Number(candidate.elapsedSec) > 0 ? Number(candidate.elapsedSec) : 999999;
  const existTime = Number(existing.elapsedSec) > 0 ? Number(existing.elapsedSec) : 999999;
  return candTime < existTime;
}

function normalizeAndDedupe(rawList) {
  const mapByKey = {};
  const list = Array.isArray(rawList) ? rawList : [];

  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const name = sanitizeText(raw.name, 28);
    const mapel = sanitizeText(raw.mapel, 64);
    if (!name || !mapel) continue;

    const elapsedSec = Math.max(1, Math.floor(Number(raw.elapsedSec) || 1));
    const item = {
      playerKey: sanitizeText(raw.playerKey, 120) || buildPlayerKey({ name, kelas: raw.kelas, mapel }),
      name,
      kelas: sanitizeText(raw.kelas || "Kelas 8", 16),
      mapel,
      mapelCode: sanitizeText(raw.mapelCode || "", 20).toUpperCase(),
      score: Math.max(0, Math.min(100, Number(raw.score) || 0)),
      elapsedSec,
      timeLabel: sanitizeText(raw.timeLabel || "", 12) || formatTime(elapsedSec),
      timestamp: Number(raw.timestamp) || Date.now()
    };

    const prev = mapByKey[item.playerKey];
    if (!prev || isBetterRecord(item, prev)) {
      mapByKey[item.playerKey] = item;
    }
  }

  return sortHallOfFame(Object.values(mapByKey)).slice(0, MAX_ITEMS);
}

async function readStoredItems(kv) {
  const raw = await kv.get(KV_KEY, { type: "json" });
  return normalizeAndDedupe(raw);
}

export async function onRequestGet(context) {
  try {
    const kv = context.env && context.env.HOF_KV;
    if (!kv) {
      return jsonResponse({ ok: false, error: "Binding KV HOF_KV belum dihubungkan." }, 500);
    }

    const items = await readStoredItems(kv);
    return jsonResponse({ ok: true, items }, 200);
  } catch (err) {
    return jsonResponse({ ok: false, error: "Gagal membaca data Hall of Fame." }, 500);
  }
}

export async function onRequestPost(context) {
  try {
    const kv = context.env && context.env.HOF_KV;
    if (!kv) {
      return jsonResponse({ ok: false, error: "Binding KV HOF_KV belum dihubungkan." }, 500);
    }

    let body = null;
    try {
      body = await context.request.json();
    } catch (_) {
      return jsonResponse({ ok: false, error: "Format JSON tidak valid." }, 400);
    }

    const name = sanitizeText(body && body.name, 28);
    const mapel = sanitizeText(body && body.mapel, 64);
    if (!name || !mapel) {
      return jsonResponse({ ok: false, error: "Nama dan mata pelajaran wajib diisi." }, 400);
    }

    const elapsedSec = Math.max(1, Math.floor(Number(body.elapsedSec) || 1));
    const candidate = {
      name,
      kelas: sanitizeText(body.kelas || "Kelas 8", 16),
      mapel,
      mapelCode: sanitizeText(body.mapelCode || "", 20).toUpperCase(),
      score: Math.max(0, Math.min(100, Number(body.score) || 0)),
      elapsedSec,
      timeLabel: sanitizeText(body.timeLabel || "", 12) || formatTime(elapsedSec),
      timestamp: Number(body.timestamp) || Date.now()
    };
    candidate.playerKey = buildPlayerKey(candidate);

    const existingItems = await readStoredItems(kv);
    const prevRecord = existingItems.find((row) => row.playerKey === candidate.playerKey);
    const replaced = !prevRecord || isBetterRecord(candidate, prevRecord);

    const nextItems = normalizeAndDedupe(existingItems.concat([candidate]));
    if (replaced) {
      await kv.put(KV_KEY, JSON.stringify(nextItems));
    }

    return jsonResponse({ ok: true, replaced, items: nextItems }, 200);
  } catch (err) {
    return jsonResponse({ ok: false, error: "Gagal menyimpan skor ke Hall of Fame." }, 500);
  }
}