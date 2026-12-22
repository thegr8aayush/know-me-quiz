function compareAttempts(a, b) {
  if (b.score !== a.score) {
    return b.score - a.score;
  }
  if (a.totalTimeMs !== b.totalTimeMs) {
    return a.totalTimeMs - b.totalTimeMs;
  }
  if (a.createdAtMs !== b.createdAtMs) {
    return a.createdAtMs - b.createdAtMs;
  }
  return a.id - b.id;
}

function getRankedPlayers(db) {
  const rows = db
    .prepare(
      `SELECT id, player_name, player_name_normalized, device_id, score, total_time_ms, created_at, created_at_ms
       FROM attempts`
    )
    .all();

  const bestByPlayer = new Map();
  for (const row of rows) {
    const candidate = {
      id: row.id,
      playerName: row.player_name,
      playerNameNormalized: row.player_name_normalized,
      deviceId: row.device_id,
      score: row.score,
      totalTimeMs: row.total_time_ms,
      createdAt: row.created_at,
      createdAtMs: row.created_at_ms,
    };

    const existing = bestByPlayer.get(candidate.playerNameNormalized);
    if (!existing || compareAttempts(candidate, existing) < 0) {
      bestByPlayer.set(candidate.playerNameNormalized, candidate);
    }
  }

  const sorted = Array.from(bestByPlayer.values()).sort(compareAttempts);
  return sorted.map((entry, idx) => ({
    rank: idx + 1,
    ...entry,
  }));
}

function getTopLeaderboard(db, limit = 5) {
  return getRankedPlayers(db).slice(0, limit);
}

function getPlayerRankInfo(db, normalizedName) {
  const ranked = getRankedPlayers(db);
  const found = ranked.find((p) => p.playerNameNormalized === normalizedName);
  return {
    rank: found ? found.rank : null,
    bestAttempt: found || null,
    totalPlayers: ranked.length,
  };
}

function getScoreMessage(score) {
  if (score >= 9) return 'Best friend level!';
  if (score >= 6) return 'You know them well!';
  if (score >= 3) return 'Not bad, room to improve.';
  return 'Have you even met?';
}

module.exports = {
  compareAttempts,
  getRankedPlayers,
  getTopLeaderboard,
  getPlayerRankInfo,
  getScoreMessage,
};
