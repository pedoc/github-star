const fs = require('fs');
const path = require('path');

const DEFAULT_PER_PAGE = 100;
const ACCEPT_HEADER = 'application/vnd.github.star+json';
const DEBUG_API = process.env.DEBUG_API === '1';
const API_LOG_FILE = path.join(__dirname, '..', 'api.log');

function appendLog(entry) {
  if (!DEBUG_API) return;
  fs.appendFileSync(API_LOG_FILE, JSON.stringify(entry) + '\n', 'utf8');
}

function clearLog() {
  if (!DEBUG_API) return;
  if (fs.existsSync(API_LOG_FILE)) {
    fs.unlinkSync(API_LOG_FILE);
  }
}

function getHeaders() {
  const headers = {
    Accept: ACCEPT_HEADER,
    'User-Agent': 'github-star-manager'
  };

  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  return headers;
}

function buildStarredUrl(username, page, perPage, source = 'public') {
  const endpoint = source === 'self'
    ? 'https://api.github.com/user/starred'
    : `https://api.github.com/users/${encodeURIComponent(username)}/starred`;
  const url = new URL(endpoint);
  url.searchParams.set('per_page', String(perPage));
  url.searchParams.set('page', String(page));
  return url.toString();
}

function buildCurrentUserUrl() {
  return 'https://api.github.com/user';
}

function buildRepoReadmeUrl(owner, repo) {
  return `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/readme`;
}

function buildRepoUrl(owner, repo) {
  return `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

function buildUserStarUrl(owner, repo) {
  return `https://api.github.com/user/starred/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

function buildGraphqlUrl() {
  return 'https://api.github.com/graphql';
}

function toRestLikeStarItem(edge) {
  const node = edge?.node;
  return {
    starred_at: edge?.starredAt || null,
    repo: {
      id: node?.databaseId,
      full_name: node?.nameWithOwner || '',
      name: node?.name || '',
      owner: {
        login: node?.owner?.login || ''
      },
      html_url: node?.url || '',
      description: node?.description || null,
      language: node?.primaryLanguage?.name || null,
      stargazers_count: node?.stargazerCount || 0,
      forks_count: node?.forkCount || 0,
      open_issues_count: node?.issues?.totalCount || 0,
      watchers_count: node?.watchers?.totalCount || 0,
      created_at: node?.createdAt || null,
      updated_at: node?.updatedAt || null,
      pushed_at: node?.pushedAt || null
    }
  };
}

async function graphqlRequest(query, variables = {}) {
  const response = await fetch(buildGraphqlUrl(), {
    method: 'POST',
    headers: {
      ...getHeaders(),
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ query, variables })
  });

  if (!response.ok) {
    const text = await response.text();
    const error = new Error(`GitHub GraphQL error ${response.status}: ${text}`);
    error.status = response.status;
    throw error;
  }

  const payload = await response.json();
  if (payload.errors?.length) {
    const message = payload.errors.map((e) => e.message).join('; ');
    const error = new Error(`GitHub GraphQL error: ${message}`);
    error.status = 500;
    throw error;
  }

  return payload.data;
}

function parseLastPageFromLinkHeader(linkHeader) {
  if (!linkHeader) return null;
  const match = linkHeader.match(/<[^>]*[?&]page=(\d+)[^>]*>;\s*rel="last"/i);
  if (!match) return null;
  const page = Number(match[1]);
  return Number.isInteger(page) && page > 0 ? page : null;
}

function parseFullName(fullName) {
  const [owner, repo] = String(fullName || '').split('/');
  if (!owner || !repo) {
    const error = new Error('Invalid repository full name');
    error.status = 400;
    throw error;
  }
  return { owner, repo };
}

function getGithubJsonHeaders() {
  const headers = {
    'User-Agent': 'github-star-manager',
    Accept: 'application/vnd.github+json'
  };

  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  return headers;
}

function ensureTokenConfigured() {
  if (!isTokenConfigured()) {
    const error = new Error('GITHUB_TOKEN is required');
    error.status = 400;
    throw error;
  }
}

function buildStarPermissionHint(status, text, fullName) {
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }

  const ghMessage = String(payload?.message || text || '').toLowerCase();
  if (status === 403 && ghMessage.includes('resource not accessible by personal access token')) {
    const error = new Error(
      `当前 GITHUB_TOKEN 无法对 ${fullName} 执行 Star/Unstar。` +
      '若使用 Fine-grained PAT，请开启 Repository permissions > Starring (Read and write)，' +
      '并确认该 token 可访问目标仓库所属 owner；若需跨账号/跨组织仓库操作，建议使用 Classic PAT（public_repo，私有仓库需 repo）。'
    );
    error.status = 403;
    return error;
  }

  if (status === 401) {
    const error = new Error('GITHUB_TOKEN 无效或已过期，请更新后重试。');
    error.status = 401;
    return error;
  }

  return null;
}

async function fetchStarredPage(username, page = 1, perPage = DEFAULT_PER_PAGE, source = 'public') {
  const url = buildStarredUrl(username, page, perPage, source);
  
  appendLog({
    function: 'fetchStarredPage',
    method: 'GET',
    url: url,
    params: { username, page, perPage, source }
  });

  const response = await fetch(url, {
    headers: getHeaders()
  });

  if (!response.ok) {
    const text = await response.text();
    const error = new Error(`GitHub API error ${response.status}: ${text}`);
    error.status = response.status;
    throw error;
  }

  const data = await response.json();
  
  appendLog({
    function: 'fetchStarredPage',
    response: {
      status: response.status,
      itemCount: Array.isArray(data) ? data.length : 0,
      data: data
    }
  });

  return data;
}

async function fetchStarredCount(username, source = 'public') {
  if (source === 'self') {
    const query = `
      query {
        viewer {
          starredRepositories {
            totalCount
          }
        }
      }
    `;

    appendLog({
      function: 'fetchStarredCount',
      method: 'POST',
      url: buildGraphqlUrl(),
      params: { source: 'self' }
    });

    const data = await graphqlRequest(query);
    const total = data?.viewer?.starredRepositories?.totalCount || 0;
    const result = {
      total,
      exact: true,
      source: 'graphql-totalCount'
    };

    appendLog({
      function: 'fetchStarredCount',
      response: {
        status: 200,
        result
      }
    });

    return result;
  }

  const url = buildStarredUrl(username, 1, 1, source);
  
  appendLog({
    function: 'fetchStarredCount',
    method: 'GET',
    url: url,
    params: { username, page: 1, per_page: 1, source }
  });

  const response = await fetch(url, {
    headers: getHeaders()
  });

  if (!response.ok) {
    const text = await response.text();
    const error = new Error(`GitHub API error ${response.status}: ${text}`);
    error.status = response.status;
    throw error;
  }

  const linkHeader = response.headers.get('link') || response.headers.get('Link');
  const data = await response.json();
  const lastPage = parseLastPageFromLinkHeader(linkHeader);

  let result;
  if (lastPage !== null) {
    result = {
      total: lastPage,
      exact: true,
      source: 'pagination-link'
    };
  } else {
    const count = Array.isArray(data) ? data.length : 0;
    result = {
      total: count,
      exact: true,
      source: 'single-page'
    };
  }
  
  appendLog({
    function: 'fetchStarredCount',
    response: {
      status: response.status,
      result: result
    }
  });

  return result;
}

async function fetchCurrentUser() {
  if (!isTokenConfigured()) {
    throw new Error('GITHUB_TOKEN is required for current-user sync');
  }

  const url = buildCurrentUserUrl();

  appendLog({
    function: 'fetchCurrentUser',
    method: 'GET',
    url: url,
    params: { source: 'self' }
  });

  const response = await fetch(url, {
    headers: getHeaders()
  });

  if (!response.ok) {
    const text = await response.text();
    const error = new Error(`GitHub API error ${response.status}: ${text}`);
    error.status = response.status;
    throw error;
  }

  const data = await response.json();

  appendLog({
    function: 'fetchCurrentUser',
    response: {
      status: response.status,
      login: data?.login || null
    }
  });

  return data;
}

async function fetchRepoReadme(fullName) {
  const { owner, repo } = parseFullName(fullName);

  const url = buildRepoReadmeUrl(owner, repo);
  const headers = {
    'User-Agent': 'github-star-manager',
    Accept: 'application/vnd.github+json'
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  appendLog({
    function: 'fetchRepoReadme',
    method: 'GET',
    url,
    params: { fullName }
  });

  const response = await fetch(url, { headers });

  if (response.status === 404) {
    return { found: false, content: '' };
  }

  if (!response.ok) {
    const text = await response.text();
    const error = new Error(`GitHub API error ${response.status}: ${text}`);
    error.status = response.status;
    throw error;
  }

  const data = await response.json();
  const encoded = data?.content || '';
  const content = encoded
    ? Buffer.from(encoded.replace(/\n/g, ''), 'base64').toString('utf8')
    : '';

  appendLog({
    function: 'fetchRepoReadme',
    response: {
      status: response.status,
      found: true,
      bytes: content.length
    }
  });

  return {
    found: true,
    content,
    name: data?.name || null,
    path: data?.path || null,
    sha: data?.sha || null
  };
}

async function fetchRepoAbout(fullName) {
  const { owner, repo } = parseFullName(fullName);
  const url = buildRepoUrl(owner, repo);

  appendLog({
    function: 'fetchRepoAbout',
    method: 'GET',
    url,
    params: { fullName }
  });

  const response = await fetch(url, {
    method: 'GET',
    headers: getGithubJsonHeaders()
  });

  if (response.status === 404) {
    return { found: false };
  }

  if (!response.ok) {
    const text = await response.text();
    const error = new Error(`GitHub API error ${response.status}: ${text}`);
    error.status = response.status;
    throw error;
  }

  const data = await response.json();
  return {
    found: true,
    fullName: data?.full_name || fullName,
    description: data?.description || '',
    homepage: data?.homepage || '',
    topics: Array.isArray(data?.topics) ? data.topics : [],
    language: data?.language || '',
    license: data?.license?.spdx_id || data?.license?.name || '',
    stars: Number(data?.stargazers_count || 0),
    forks: Number(data?.forks_count || 0),
    watchers: Number(data?.watchers_count || 0),
    openIssues: Number(data?.open_issues_count || 0),
    updatedAt: data?.updated_at || null
  };
}

async function fetchRepoStarStatus(fullName) {
  ensureTokenConfigured();
  const { owner, repo } = parseFullName(fullName);
  const url = buildUserStarUrl(owner, repo);

  appendLog({
    function: 'fetchRepoStarStatus',
    method: 'GET',
    url,
    params: { fullName }
  });

  const response = await fetch(url, {
    method: 'GET',
    headers: getGithubJsonHeaders()
  });

  if (response.status === 204) {
    return { starred: true };
  }
  if (response.status === 404) {
    return { starred: false };
  }

  if (!response.ok) {
    const text = await response.text();
    const hinted = buildStarPermissionHint(response.status, text, fullName);
    if (hinted) throw hinted;
    const error = new Error(`GitHub API error ${response.status}: ${text}`);
    error.status = response.status;
    throw error;
  }

  return { starred: false };
}

async function starRepo(fullName) {
  ensureTokenConfigured();
  const { owner, repo } = parseFullName(fullName);
  const url = buildUserStarUrl(owner, repo);

  appendLog({
    function: 'starRepo',
    method: 'PUT',
    url,
    params: { fullName }
  });

  const response = await fetch(url, {
    method: 'PUT',
    headers: getGithubJsonHeaders()
  });

  if (![204, 304].includes(response.status)) {
    const text = await response.text();
    const hinted = buildStarPermissionHint(response.status, text, fullName);
    if (hinted) throw hinted;
    const error = new Error(`GitHub API error ${response.status}: ${text}`);
    error.status = response.status;
    throw error;
  }

  return { starred: true };
}

async function unstarRepo(fullName) {
  ensureTokenConfigured();
  const { owner, repo } = parseFullName(fullName);
  const url = buildUserStarUrl(owner, repo);

  appendLog({
    function: 'unstarRepo',
    method: 'DELETE',
    url,
    params: { fullName }
  });

  const response = await fetch(url, {
    method: 'DELETE',
    headers: getGithubJsonHeaders()
  });

  if (![204, 304].includes(response.status)) {
    const text = await response.text();
    const hinted = buildStarPermissionHint(response.status, text, fullName);
    if (hinted) throw hinted;
    const error = new Error(`GitHub API error ${response.status}: ${text}`);
    error.status = response.status;
    throw error;
  }

  return { starred: false };
}

async function fetchAllStarsSelfViaGraphQL(onProgress, cutoffStarredAt = null) {
  const all = [];
  const cutoff = cutoffStarredAt ? new Date(cutoffStarredAt).toISOString() : null;
  let reachedCutoff = false;
  let after = null;
  let page = 1;

  appendLog({
    function: 'fetchAllStars',
    action: 'start_graphql_self',
    source: 'self',
    cutoff: cutoff || 'none'
  });

  while (true) {
    const query = `
      query($first: Int!, $after: String) {
        viewer {
          starredRepositories(first: $first, after: $after, orderBy: { field: STARRED_AT, direction: DESC }) {
            pageInfo {
              hasNextPage
              endCursor
            }
            edges {
              starredAt
              node {
                databaseId
                name
                nameWithOwner
                url
                description
                primaryLanguage { name }
                stargazerCount
                forkCount
                watchers { totalCount }
                issues(states: OPEN) { totalCount }
                createdAt
                updatedAt
                pushedAt
                owner { login }
              }
            }
          }
        }
      }
    `;

    appendLog({
      function: 'fetchAllStars',
      action: 'graphql_page_request',
      page,
      after
    });

    const data = await graphqlRequest(query, { first: DEFAULT_PER_PAGE, after });
    const conn = data?.viewer?.starredRepositories;
    const edges = conn?.edges || [];

    if (!edges.length) {
      onProgress?.({ page, fetched: all.length, message: '已到末页' });
      break;
    }

    const pageData = edges.map(toRestLikeStarItem).filter((item) => item?.repo?.id);
    let effectivePageData = pageData;

    if (cutoff) {
      const cutoffTime = new Date(cutoff).getTime();
      const firstOldIndex = pageData.findIndex((item) => {
        if (!item?.starred_at) return true;
        const itemTime = new Date(item.starred_at).getTime();
        return itemTime <= cutoffTime;
      });

      if (firstOldIndex >= 0) {
        effectivePageData = pageData.slice(0, firstOldIndex);
        reachedCutoff = true;
      }
    }

    all.push(...effectivePageData);
    onProgress?.({
      page,
      fetched: all.length,
      pageCount: effectivePageData.length,
      message: `第 ${page} 页完成，累计 ${all.length}`
    });

    if (reachedCutoff) {
      onProgress?.({
        page,
        fetched: all.length,
        message: '已触达上次 Star 时间分割线，停止继续抓取旧数据'
      });
      break;
    }

    if (!conn?.pageInfo?.hasNextPage) {
      break;
    }

    after = conn.pageInfo.endCursor;
    page += 1;
  }

  appendLog({
    function: 'fetchAllStars',
    action: 'complete',
    source: 'self',
    totalItems: all.length
  });

  return all;
}

async function fetchAllStars(username, onProgress, cutoffStarredAt = null, source = 'public') {
  if (source === 'self') {
    return fetchAllStarsSelfViaGraphQL(onProgress, cutoffStarredAt);
  }

  const all = [];
  let page = 1;
  const cutoff = cutoffStarredAt ? new Date(cutoffStarredAt).toISOString() : null;
  let reachedCutoff = false;

  appendLog({
    function: 'fetchAllStars',
    action: 'start',
    username: username,
    source: source,
    cutoff: cutoff || 'none'
  });

  while (true) {
    const pageData = await fetchStarredPage(username, page, DEFAULT_PER_PAGE, source);
    if (!pageData.length) {
      appendLog({
        function: 'fetchAllStars',
        action: 'page_empty',
        page: page
      });
      onProgress?.({ page, fetched: all.length, message: '已到末页' });
      break;
    }

    let effectivePageData = pageData;
    if (cutoff) {
      const cutoffTime = new Date(cutoff).getTime();
      const firstOldIndex = pageData.findIndex((item) => {
        if (!item?.starred_at) return true;
        const itemTime = new Date(item.starred_at).getTime();
        return itemTime <= cutoffTime;
      });

      appendLog({
        function: 'fetchAllStars',
        action: 'cutoff_check',
        page: page,
        pageSize: pageData.length,
        firstOldIndex: firstOldIndex,
        cutoff: cutoff,
        source: source,
        cutoffTime: new Date(cutoff).getTime(),
        pageItems: pageData.map(item => ({
          repo: item.repo?.full_name,
          starred_at: item.starred_at,
          itemTime: item.starred_at ? new Date(item.starred_at).getTime() : null
        }))
      });

      if (firstOldIndex >= 0) {
        effectivePageData = pageData.slice(0, firstOldIndex);
        reachedCutoff = true;
      }
    }

    all.push(...effectivePageData);
    onProgress?.({
      page,
      fetched: all.length,
      pageCount: effectivePageData.length,
      message: `第 ${page} 页完成，累计 ${all.length}`
    });

    if (reachedCutoff) {
      appendLog({
        function: 'fetchAllStars',
        action: 'stop_cutoff_reached',
        totalFetched: all.length
      });
      onProgress?.({
        page,
        fetched: all.length,
        message: '已触达上次 Star 时间分割线，停止继续抓取旧数据'
      });
      break;
    }

    if (pageData.length < DEFAULT_PER_PAGE) {
      appendLog({
        function: 'fetchAllStars',
        action: 'stop_incomplete_page',
        page: page,
        pageSize: pageData.length
      });
      break;
    }

    page += 1;
  }

  appendLog({
    function: 'fetchAllStars',
    action: 'complete',
    totalItems: all.length
  });
  
  return all;
}

function isTokenConfigured() {
  return Boolean(process.env.GITHUB_TOKEN && process.env.GITHUB_TOKEN.trim());
}

module.exports = {
  fetchAllStars,
  fetchStarredCount,
  fetchCurrentUser,
  fetchRepoReadme,
  fetchRepoAbout,
  fetchRepoStarStatus,
  starRepo,
  unstarRepo,
  isTokenConfigured,
  clearLog
};
