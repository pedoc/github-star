require('dotenv').config();

const express = require('express');
const cors = require('cors');
const { refreshUser, getUsers, listRepos, getLanguages } = require('./service');
const { translateBatch } = require('./translate');
const {
  fetchStarredCount,
  fetchCurrentUser,
  fetchRepoReadme,
  fetchRepoAbout,
  fetchRepoStarStatus,
  starRepo,
  unstarRepo,
  isTokenConfigured
} = require('./github');

const app = express();
app.use(cors());
app.use(express.json());

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, now: new Date().toISOString(), tokenConfigured: isTokenConfigured() });
});

app.get('/api/config', (_req, res) => {
  res.json({ tokenConfigured: isTokenConfigured() });
});

app.get('/api/users', (_req, res) => {
  res.json(getUsers());
});

app.get('/api/users/:username/starred-count', async (req, res) => {
  const username = req.params.username?.trim();
  if (!username) {
    return res.status(400).json({ message: 'username required' });
  }

  try {
    const result = await fetchStarredCount(username);
    return res.json({ username, ...result });
  } catch (error) {
    const status = error.status || 500;
    return res.status(status).json({ message: 'count failed', detail: error.message });
  }
});

app.get('/api/me/starred-count', async (_req, res) => {
  try {
    const currentUser = await fetchCurrentUser();
    const result = await fetchStarredCount(currentUser.login, 'self');
    return res.json({ username: currentUser.login, ...result });
  } catch (error) {
    const status = error.status || 500;
    return res.status(status).json({ message: 'count failed', detail: error.message });
  }
});

async function handleSyncJson(req, res) {
  const source = req.query.source || req.body?.source || 'public';
  const username = source === 'self' ? '' : req.params.username?.trim();
  if (source !== 'self' && !username) {
    return res.status(400).json({ message: 'username required' });
  }

  const syncMode = req.query.mode || req.body?.mode || null; // 'full', 'incremental', or null

  try {
    const result = await refreshUser(username, null, syncMode, source);
    return res.json(result);
  } catch (error) {
    const status = error.status || 500;
    return res.status(status).json({ message: 'sync failed', detail: error.message });
  }
}

async function handleSyncSse(req, res) {
  const source = req.query.source || req.body?.source || 'public';
  const username = source === 'self' ? '' : req.params.username?.trim();
  if (source !== 'self' && !username) {
    return res.status(400).json({ message: 'username required' });
  }

  const syncMode = req.query.mode || req.body?.mode || null; // 'full', 'incremental', or null

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const send = (event, payload) => {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  try {
    send('progress', { message: '开始同步' });
    const result = await refreshUser(username, (p) => send('progress', p), syncMode, source);
    send('done', result);
    res.end();
  } catch (error) {
    send('error', {
      status: error.status || 500,
      message: error.message,
      tokenConfigured: isTokenConfigured()
    });
    res.end();
  }
}

app.post('/api/users/:username/sync', async (req, res) => {
  const withProgress = req.query.progress === '1';
  if (withProgress) {
    return handleSyncSse(req, res);
  }
  return handleSyncJson(req, res);
});

app.get('/api/users/:username/sync', async (req, res) => {
  const withProgress = req.query.progress === '1';
  if (withProgress) {
    return handleSyncSse(req, res);
  }
  return handleSyncJson(req, res);
});

app.post('/api/me/sync', async (req, res) => {
  const withProgress = req.query.progress === '1';
  req.params.username = '';
  req.query.source = 'self';
  if (withProgress) {
    return handleSyncSse(req, res);
  }
  return handleSyncJson(req, res);
});

app.get('/api/me/sync', async (req, res) => {
  const withProgress = req.query.progress === '1';
  req.params.username = '';
  req.query.source = 'self';
  if (withProgress) {
    return handleSyncSse(req, res);
  }
  return handleSyncJson(req, res);
});

app.get('/api/repos', (req, res) => {
  const targetUser = req.query.targetUser?.trim();
  if (!targetUser) {
    return res.status(400).json({ message: 'targetUser required' });
  }

  const data = listRepos({
    targetUser,
    excludeUsers: req.query.excludeUsers?.trim(),
    keyword: req.query.keyword?.trim(),
    language: req.query.language?.trim(),
    minStars: req.query.minStars,
    maxStars: req.query.maxStars,
    sortBy: req.query.sortBy,
    sortOrder: req.query.sortOrder,
    page: req.query.page,
    pageSize: req.query.pageSize
  });

  res.json(data);
});

app.get('/api/languages', (req, res) => {
  const targetUser = req.query.targetUser?.trim();
  if (!targetUser) {
    return res.status(400).json({ message: 'targetUser required' });
  }

  res.json(getLanguages(targetUser));
});

app.post('/api/translate', async (req, res) => {
  const texts = Array.isArray(req.body?.texts) ? req.body.texts.slice(0, 50) : [];
  const targetLang = String(req.body?.targetLang || 'zh-CN');

  if (!texts.length) {
    return res.json({ items: [] });
  }

  try {
    const items = await translateBatch(texts, targetLang);
    return res.json({ items });
  } catch (error) {
    const status = error.status || 500;
    return res.status(status).json({ message: 'translate failed', detail: error.message });
  }
});

app.get('/api/repo-readme', async (req, res) => {
  const fullName = req.query.fullName?.trim();
  if (!fullName) {
    return res.status(400).json({ message: 'fullName required' });
  }

  try {
    const result = await fetchRepoReadme(fullName);
    return res.json({ fullName, ...result });
  } catch (error) {
    const status = error.status || 500;
    return res.status(status).json({ message: 'readme fetch failed', detail: error.message });
  }
});

app.get('/api/repo-about', async (req, res) => {
  const fullName = req.query.fullName?.trim();
  if (!fullName) {
    return res.status(400).json({ message: 'fullName required' });
  }

  try {
    const result = await fetchRepoAbout(fullName);
    return res.json({ fullName, ...result });
  } catch (error) {
    const status = error.status || 500;
    return res.status(status).json({ message: 'repo about fetch failed', detail: error.message });
  }
});

app.get('/api/repo-star-status', async (req, res) => {
  const fullName = req.query.fullName?.trim();
  if (!fullName) {
    return res.status(400).json({ message: 'fullName required' });
  }

  try {
    const result = await fetchRepoStarStatus(fullName);
    return res.json({ fullName, ...result });
  } catch (error) {
    const status = error.status || 500;
    return res.status(status).json({ message: 'repo star status failed', detail: error.message });
  }
});

app.put('/api/repo-star', async (req, res) => {
  const fullName = req.query.fullName?.trim() || req.body?.fullName?.trim();
  if (!fullName) {
    return res.status(400).json({ message: 'fullName required' });
  }

  try {
    const result = await starRepo(fullName);
    return res.json({ fullName, ...result });
  } catch (error) {
    const status = error.status || 500;
    return res.status(status).json({ message: 'repo star failed', detail: error.message });
  }
});

app.delete('/api/repo-star', async (req, res) => {
  const fullName = req.query.fullName?.trim() || req.body?.fullName?.trim();
  if (!fullName) {
    return res.status(400).json({ message: 'fullName required' });
  }

  try {
    const result = await unstarRepo(fullName);
    return res.json({ fullName, ...result });
  } catch (error) {
    const status = error.status || 500;
    return res.status(status).json({ message: 'repo unstar failed', detail: error.message });
  }
});

const PORT = Number(process.env.PORT || 3000);
app.listen(PORT, () => {
  console.log(`Backend listening on http://localhost:${PORT}`);
  console.log(`GitHub token configured: ${isTokenConfigured() ? 'yes' : 'no'}`);
});
