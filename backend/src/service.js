const db = require('./db');
const { fetchAllStars, fetchCurrentUser, clearLog, isTokenConfigured } = require('./github');

const DEBUG_SQL = process.env.DEBUG_SQL === '1';

function normalizeUsername(username) {
  return (username || '').trim().toLowerCase();
}

const upsertRepoStmt = db.prepare(`
INSERT INTO repos (
  id, full_name, name, owner_login, html_url, description, language,
  stargazers_count, forks_count, open_issues_count, watchers_count,
  created_at, updated_at, pushed_at
)
VALUES (
  @id, @full_name, @name, @owner_login, @html_url, @description, @language,
  @stargazers_count, @forks_count, @open_issues_count, @watchers_count,
  @created_at, @updated_at, @pushed_at
)
ON CONFLICT(id) DO UPDATE SET
  full_name = excluded.full_name,
  name = excluded.name,
  owner_login = excluded.owner_login,
  html_url = excluded.html_url,
  description = excluded.description,
  language = excluded.language,
  stargazers_count = excluded.stargazers_count,
  forks_count = excluded.forks_count,
  open_issues_count = excluded.open_issues_count,
  watchers_count = excluded.watchers_count,
  created_at = excluded.created_at,
  updated_at = excluded.updated_at,
  pushed_at = excluded.pushed_at
`);

const upsertStarStmt = db.prepare(`
INSERT INTO user_stars (username, repo_id, starred_at)
VALUES (?, ?, ?)
ON CONFLICT(username, repo_id) DO UPDATE SET
  starred_at = excluded.starred_at
`);

const deleteMissingStarsStmt = db.prepare(`
DELETE FROM user_stars
WHERE username = ? COLLATE NOCASE
  AND repo_id NOT IN (SELECT value FROM json_each(?))
`);

const upsertUserStmt = db.prepare(`
INSERT INTO users (username, last_full_sync_at, last_starred_at, synced_count, updated_at)
VALUES (@username, @last_full_sync_at, @last_starred_at, @synced_count, @updated_at)
ON CONFLICT(username) DO UPDATE SET
  last_full_sync_at = excluded.last_full_sync_at,
  last_starred_at = excluded.last_starred_at,
  synced_count = excluded.synced_count,
  updated_at = excluded.updated_at
`);

const listUsersStmt = db.prepare(`
SELECT username, last_full_sync_at, last_starred_at, synced_count, updated_at
FROM users
ORDER BY datetime(updated_at) DESC
`);

const getUserSyncStateStmt = db.prepare(`
SELECT
  u.last_starred_at AS lastStarredAt,
  MAX(s.starred_at) AS maxStarredAt
FROM users u
LEFT JOIN user_stars s ON s.username = u.username COLLATE NOCASE
WHERE u.username = ? COLLATE NOCASE
GROUP BY u.username
`);

const countUserStarsStmt = db.prepare(`
SELECT COUNT(1) AS total
FROM user_stars
WHERE username = ? COLLATE NOCASE
`);

function debugQuery(name, sql, bind, startedAt) {
  if (!DEBUG_SQL) return;
  const elapsed = Date.now() - startedAt;
  console.log(`[SQL:${name}] ${elapsed}ms`);
  console.log(sql.trim());
  console.log('[SQL:params]', JSON.stringify(bind));
}

function mapRepo(repo) {
  return {
    id: repo.id,
    full_name: repo.full_name,
    name: repo.name,
    owner_login: repo.owner?.login || '',
    html_url: repo.html_url,
    description: repo.description,
    language: repo.language,
    stargazers_count: repo.stargazers_count || 0,
    forks_count: repo.forks_count || 0,
    open_issues_count: repo.open_issues_count || 0,
    watchers_count: repo.watchers_count || 0,
    created_at: repo.created_at,
    updated_at: repo.updated_at,
    pushed_at: repo.pushed_at
  };
}

const syncUserStars = db.transaction((username, stars, mode, previousCutoff) => {
  const now = new Date().toISOString();
  const repoIds = [];
  let latestStarredAt = null;

  for (const item of stars) {
    const repo = item.repo;
    const starredAt = item.starred_at || now;
    upsertRepoStmt.run(mapRepo(repo));
    upsertStarStmt.run(username, repo.id, starredAt);
    repoIds.push(repo.id);

    if (!latestStarredAt || starredAt > latestStarredAt) {
      latestStarredAt = starredAt;
    }
  }

  if (mode === 'full') {
    const repoIdsJson = JSON.stringify(repoIds.length ? repoIds : [-1]);
    deleteMissingStarsStmt.run(username, repoIdsJson);
  }

  const totalCount = countUserStarsStmt.get(username).total;

  upsertUserStmt.run({
    username,
    last_full_sync_at: now,
    last_starred_at: latestStarredAt,
    synced_count: totalCount,
    updated_at: now
  });

  return {
    username,
    syncedCount: totalCount,
    newStarsCount: stars.length,
    lastStarredAt: latestStarredAt,
    mode,
    updatedAt: now
  };
});

async function refreshUser(username, onProgress, syncMode = null, source = 'public') {
  clearLog();

  let normalized = normalizeUsername(username);

  if (source === 'self') {
    if (!isTokenConfigured()) {
      throw new Error('GITHUB_TOKEN is required for current-user sync');
    }

    const currentUser = await fetchCurrentUser();
    normalized = normalizeUsername(currentUser?.login);

    if (!normalized) {
      throw new Error('无法识别当前 token 对应的 GitHub 用户名');
    }
  }

  // 确定同步模式：显式指定的 > 自动检测的
  let mode, cutoff;
  
  if (syncMode === 'full') {
    // 强制全量同步
    mode = 'full';
    cutoff = null;
  } else if (syncMode === 'incremental') {
    // 强制增量同步
    const state = getUserSyncStateStmt.get(normalized);
    const previousCutoff = state?.lastStarredAt || state?.maxStarredAt || null;
    mode = 'incremental';
    cutoff = previousCutoff;
    if (!cutoff) {
      throw new Error(`用户 ${normalized} 无前次同步记录，无法进行增量同步，请使用全量同步`);
    }
  } else {
    // 自动检测模式（默认行为）
    const state = getUserSyncStateStmt.get(normalized);
    const previousCutoff = state?.lastStarredAt || state?.maxStarredAt || null;
    mode = previousCutoff ? 'incremental' : 'full';
    cutoff = previousCutoff;
  }

  onProgress?.({
    stage: 'fetching',
    message: cutoff
      ? `开始${source === 'self' ? '本人' : '公开'}增量抓取 ${normalized}（分割线: ${cutoff}）`
      : `开始${source === 'self' ? '本人' : '公开'}全量抓取 ${normalized}`
  });

  const stars = await fetchAllStars(normalized, (p) => onProgress?.({ stage: 'fetching', ...p }), cutoff, source);
  onProgress?.({ stage: 'saving', message: `开始写入数据库，新增 ${stars.length} 条` });
  const result = syncUserStars(normalized, stars, mode, cutoff);
  onProgress?.({ stage: 'done', message: `同步完成，新增 ${result.newStarsCount} 条，当前总计 ${result.syncedCount} 条` });
  return result;
}

function getUsers() {
  return listUsersStmt.all();
}

function parseNumber(value) {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function parsePositiveInt(value, fallback) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) {
    return fallback;
  }
  return n;
}

function buildRepoFilters(params) {
  const {
    targetUser,
    excludeUsers,
    keyword,
    language,
    minStars,
    maxStars
  } = params;

  const conditions = ['s.username = @targetUser COLLATE NOCASE'];

  // 解析排除用户列表（逗号分隔）
  let excludeUsersArray = [];
  if (excludeUsers && excludeUsers.trim()) {
    excludeUsersArray = excludeUsers.split(',')
      .map(u => normalizeUsername(u.trim()))
      .filter(u => u);
  }

  const bind = {
    targetUser: normalizeUsername(targetUser),
    keyword: keyword ? `%${keyword}%` : null,
    language: language || null,
    minStars: parseNumber(minStars),
    maxStars: parseNumber(maxStars),
    excludeUsers: excludeUsersArray.length > 0 ? JSON.stringify(excludeUsersArray) : null
  };

  if (bind.keyword) {
    conditions.push("(r.full_name LIKE @keyword OR IFNULL(r.description, '') LIKE @keyword)");
  }

  if (bind.language) {
    conditions.push('r.language = @language');
  }

  if (bind.minStars !== null) {
    conditions.push('r.stargazers_count >= @minStars');
  }

  if (bind.maxStars !== null) {
    conditions.push('r.stargazers_count <= @maxStars');
  }

  const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  return { whereSql, bind };
}

function listRepos(params) {
  const {
    sortBy = 'stargazers_count',
    sortOrder = 'desc',
    page = 1,
    pageSize = 30
  } = params;

  const validSortBy = new Set(['stargazers_count', 'name', 'language', 'updated_at', 'starred_at']);
  const safeSortBy = validSortBy.has(sortBy) ? sortBy : 'stargazers_count';
  const safeOrder = sortOrder === 'asc' ? 'asc' : 'desc';

  const safePage = parsePositiveInt(page, 1);
  const safePageSize = Math.min(parsePositiveInt(pageSize, 30), 100);
  const offset = (safePage - 1) * safePageSize;

  const { whereSql, bind } = buildRepoFilters(params);
  bind.limit = safePageSize;
  bind.offset = offset;

  const countSql = `
SELECT COUNT(1) AS total
FROM user_stars s
JOIN repos r ON r.id = s.repo_id
${whereSql}
AND (
  @excludeUsers IS NULL
  OR NOT EXISTS (
    SELECT 1 FROM user_stars ex
    WHERE ex.repo_id = r.id
    AND ex.username COLLATE NOCASE IN (SELECT value FROM json_each(@excludeUsers))
  )
)
`;

  const dataSql = `
SELECT
  r.id,
  r.full_name,
  r.html_url,
  r.description,
  r.language,
  r.stargazers_count,
  r.forks_count,
  r.watchers_count,
  r.updated_at,
  s.starred_at
FROM user_stars s
JOIN repos r ON r.id = s.repo_id
${whereSql}
AND (
  @excludeUsers IS NULL
  OR NOT EXISTS (
    SELECT 1 FROM user_stars ex
    WHERE ex.repo_id = r.id
    AND ex.username COLLATE NOCASE IN (SELECT value FROM json_each(@excludeUsers))
  )
)
ORDER BY ${safeSortBy} ${safeOrder}
LIMIT @limit OFFSET @offset
`;

  const t1 = Date.now();
  const total = db.prepare(countSql).get(bind).total;
  debugQuery('count', countSql, bind, t1);

  const t2 = Date.now();
  const items = db.prepare(dataSql).all(bind);
  debugQuery('data', dataSql, bind, t2);

  return {
    items,
    page: safePage,
    pageSize: safePageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / safePageSize))
  };
}

function getLanguages(targetUser) {
  return db
    .prepare(`
      SELECT DISTINCT IFNULL(r.language, 'Unknown') AS language
      FROM user_stars s
      JOIN repos r ON r.id = s.repo_id
      WHERE s.username = ? COLLATE NOCASE
      ORDER BY language ASC
    `)
    .all(normalizeUsername(targetUser))
    .map((item) => item.language);
}

module.exports = {
  refreshUser,
  getUsers,
  listRepos,
  getLanguages,
  normalizeUsername
};
