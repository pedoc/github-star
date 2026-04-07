const API_BASE = '/api';

async function request(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    ...options
  });

  if (!response.ok) {
    let message = 'Request failed';
    try {
      const raw = await response.text();
      if (raw) {
        try {
          const data = JSON.parse(raw);
          message = data.detail || data.message || raw;
        } catch (_parseErr) {
          const trimmed = raw.trim();
          if (/^<!doctype html/i.test(trimmed) || /^<html/i.test(trimmed)) {
            message = `接口不可用（${response.status}）`;
          } else {
            message = trimmed;
          }
        }
      }
    } catch (_e) {
      // ignore and keep default message
    }
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }

  return response.json();
}

export function syncUserWithProgress(username, onEvent, syncMode = null, source = 'public') {
  return new Promise((resolve, reject) => {
    const encoded = encodeURIComponent(username || '');
    const basePath = source === 'self' ? '/me/sync' : `/users/${encoded}/sync`;
    const modeQs = syncMode ? `&mode=${encodeURIComponent(syncMode)}` : '';
    const sourceQs = source === 'self' ? '&source=self' : '';
    const primary = `${API_BASE}${basePath}?progress=1${modeQs}${sourceQs}`;

    let finished = false;
    let retried = false;
    let es = null;

    const open = (url) => {
      es = new EventSource(url);

      es.addEventListener('progress', (evt) => {
        try {
          const data = JSON.parse(evt.data);
          onEvent?.({ type: 'progress', data });
        } catch (_e) {}
      });

      es.addEventListener('done', (evt) => {
        if (finished) return;
        finished = true;
        es.close();
        const data = JSON.parse(evt.data);
        onEvent?.({ type: 'done', data });
        resolve(data);
      });

      es.addEventListener('error', async (evt) => {
        if (finished) return;
        try {
          const data = JSON.parse(evt.data);
          finished = true;
          es.close();
          onEvent?.({ type: 'error', data });
          reject(new Error(data?.message || '同步失败'));
          return;
        } catch (_e) {}
      });

      es.onerror = async () => {
        es.close();
        if (!retried) {
          retried = true;
          try {
            const body = { ...(syncMode ? { mode: syncMode } : {}), source };
            const fallbackPath = source === 'self' ? '/me/sync' : `/users/${encoded}/sync`;
            const result = await request(fallbackPath, { method: 'POST', body: JSON.stringify(body) });
            onEvent?.({ type: 'progress', data: { message: '后端不支持SSE，已降级普通同步' } });
            finished = true;
            resolve(result);
            return;
          } catch (_e) {}
        }

        if (!finished) {
          finished = true;
          reject(new Error('同步连接中断'));
        }
      };
    };

    open(primary);
  });
}

export function fetchUsers() {
  return request('/users');
}

export function fetchStarredCount(username, source = 'public') {
  if (source === 'self') {
    return request('/me/starred-count');
  }

  return request(`/users/${encodeURIComponent(username)}/starred-count`);
}

export function fetchRepos(params) {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      query.set(key, value);
    }
  });
  return request(`/repos?${query.toString()}`);
}

export function fetchLanguages(targetUser) {
  const query = new URLSearchParams({ targetUser });
  return request(`/languages?${query.toString()}`);
}

export function translateTexts(texts, targetLang = 'zh-CN') {
  return request('/translate', {
    method: 'POST',
    body: JSON.stringify({ texts, targetLang })
  });
}

export function fetchRepoReadme(fullName) {
  const query = new URLSearchParams({ fullName });
  return request(`/repo-readme?${query.toString()}`);
}

export function fetchRepoAbout(fullName) {
  const query = new URLSearchParams({ fullName });
  return request(`/repo-about?${query.toString()}`);
}

export function fetchRepoStarStatus(fullName) {
  const query = new URLSearchParams({ fullName });
  return request(`/repo-star-status?${query.toString()}`);
}

export function starRepo(fullName) {
  const query = new URLSearchParams({ fullName });
  return request(`/repo-star?${query.toString()}`, { method: 'PUT' });
}

export function unstarRepo(fullName) {
  const query = new URLSearchParams({ fullName });
  return request(`/repo-star?${query.toString()}`, { method: 'DELETE' });
}

export async function fetchConfig() {
  try {
    return await request('/config');
  } catch (error) {
    if (error.status === 404) {
      const health = await request('/health');
      return { tokenConfigured: Boolean(health.tokenConfigured), fallback: true };
    }
    throw error;
  }
}
