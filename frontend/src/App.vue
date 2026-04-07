<template>
  <div class="page" :class="pageClass">
    <div class="workspace-layout">
      <aside class="sidebar-column">
        <header class="hero">
          <el-text tag="h1" type="primary" size="large"
            >GitHub Stars Explorer</el-text
          >
          <el-text class="hero-subtitle"
            >抓取、存储、筛选你关心账号的 Star 项目</el-text
          >
          <el-text class="hero-tip">
            Token 状态：
            <el-text :type="config?.tokenConfigured ? 'success' : 'warning'">
              {{
                config?.tokenConfigured
                  ? "已配置"
                  : "未配置（容易触发 403 限流）"
              }}
            </el-text>
          </el-text>
        </header>

        <section class="panel control-panel">
          <div class="font-size-picker">
            <span>字号</span>
            <el-select v-model="fontScale" style="width: 116px">
              <el-option label="标准" value="normal" />
              <el-option label="舒适" value="comfortable" />
              <el-option label="大号" value="large" />
            </el-select>
          </div>

          <div class="sidebar-grid">
            <label>
              已抓取用户
              <el-select
                v-model="selectedUser"
                @change="applySelectedUser"
                placeholder="请选择"
                style="width: 100%"
              >
                <el-option
                  v-for="u in users"
                  :key="u.username"
                  :label="`${u.username} | ${formatDate(u.last_full_sync_at)}`"
                  :value="u.username"
                />
              </el-select>
            </label>

            <label>
              目标 GitHub 用户
              <el-input
                v-model.trim="targetUserInput"
                :placeholder="syncSource === 'self' ? '当前 token 账号将自动识别' : '例如：torvalds'"
                :disabled="syncSource === 'self'"
              />
            </label>

            <label>
              同步来源
              <el-select v-model="syncSource" style="width: 100%">
                <el-option label="公开用户（/users/:username/starred）" value="public" />
                <el-option label="当前 token 账号（/user/starred）" value="self" />
              </el-select>
            </label>

            <el-text size="small" type="info" class="source-note">
              {{ syncSource === 'self' ? '本人同步依赖 GITHUB_TOKEN，并以当前 token 对应账号为准。' : '公开同步只读取对外可见的 starred 数据。' }}
            </el-text>

            <div class="toolbar-buttons">
              <el-button
                type="primary"
                size="small"
                :disabled="syncing || !canSyncNow"
                @click="syncUserIncremental"
                >增量同步</el-button
              >
              <el-button
                type="success"
                size="small"
                :disabled="syncing || !canSyncNow"
                @click="syncUserFull"
                >全量同步</el-button
              >
              <el-button
                size="small"
                :disabled="loadingRepos || !canViewResults"
                @click="viewTargetRepos"
                >查看结果</el-button
              >
            </div>

            <label>
              关键字
              <el-input
                v-model.trim="filters.keyword"
                placeholder="仓库名或描述"
              />
            </label>

            <div class="translate-toggle-row">
              <el-switch
                v-model="translateDescEnabled"
                inline-prompt
                active-text="开"
                inactive-text="关"
              />
              <el-text size="small" type="info">
                描述翻译：{{ translateDescEnabled ? (translatingDescriptions ? "翻译中..." : "显示中文") : "仅原文" }}
              </el-text>
            </div>

            <label>
              语言
              <el-select
                v-model="filters.language"
                placeholder="全部"
                style="width: 100%"
              >
                <el-option label="全部" value="" />
                <el-option
                  v-for="lang in languages"
                  :key="lang"
                  :label="lang"
                  :value="lang"
                />
              </el-select>
            </label>

            <div class="two-cols">
              <label>
                最小 Stars
                <el-input
                  v-model.number="filters.minStars"
                  type="number"
                  min="0"
                  placeholder="0"
                />
              </label>
              <label>
                最大 Stars
                <el-input
                  v-model.number="filters.maxStars"
                  type="number"
                  min="0"
                  placeholder="不限"
                />
              </label>
            </div>

            <div class="two-cols">
              <label>
                排序字段
                <el-select v-model="filters.sortBy" style="width: 100%">
                  <el-option label="Stars" value="stargazers_count" />
                  <el-option label="名称" value="name" />
                  <el-option label="语言" value="language" />
                  <el-option label="仓库更新时间" value="updated_at" />
                  <el-option label="Star 时间" value="starred_at" />
                </el-select>
              </label>
              <label>
                排序方向
                <el-select v-model="filters.sortOrder" style="width: 100%">
                  <el-option label="降序" value="desc" />
                  <el-option label="升序" value="asc" />
                </el-select>
              </label>
            </div>

            <div class="two-cols">
              <label>
                每页数量
                <el-select
                  v-model.number="pagination.pageSize"
                  style="width: 100%"
                >
                  <el-option label="20" :value="20" />
                  <el-option label="30" :value="30" />
                  <el-option label="50" :value="50" />
                  <el-option label="100" :value="100" />
                </el-select>
              </label>
              <div class="filter-actions">
                <el-button @click="resetFilters">重置筛选</el-button>
              </div>
            </div>

            <label>
              排除用户（多选）
              <el-select
                v-model="excludeUsers"
                multiple
                placeholder="选择要排除的用户"
                style="width: 100%"
              >
                <el-option
                  v-for="user in users"
                  :key="user.username"
                  :label="user.username"
                  :value="user.username"
                />
              </el-select>
            </label>
          </div>

          <div v-if="activeFilterTags.length" class="active-filters">
            <el-tag
              v-for="tag in activeFilterTags"
              :key="tag"
              size="small"
              type="info"
              effect="plain"
              >{{ tag }}</el-tag
            >
          </div>

          <div v-if="progressLogs.length" class="progress-box">
            <el-text
              tag="div"
              size="small"
              v-for="(log, idx) in progressLogs"
              :key="idx"
              class="progress-log"
              >{{ log }}</el-text
            >
          </div>
        </section>
      </aside>

      <main class="results-column">
        <section class="panel results-panel">
          <el-text tag="h2" type="primary" size="medium"
            >结果 ({{ pagination.total }})</el-text
          >
          <el-alert
            v-if="message"
            type="success"
            :closable="false"
            show-icon
            size="small"
            :title="message"
            class="message"
            style="margin-bottom: 8px"
          />
          <el-alert
            v-if="error"
            type="error"
            :closable="false"
            show-icon
            size="small"
            :title="error"
            class="error"
            style="margin-bottom: 8px"
          />

          <div class="pagination-bar" v-if="pagination.totalPages > 1">
            <el-button
              class="ghost"
              plain
              :disabled="loadingRepos || pagination.page <= 1"
              @click="goPage(1)"
              >首页</el-button
            >
            <el-button
              class="ghost"
              plain
              :disabled="loadingRepos || pagination.page <= 1"
              @click="goPage(pagination.page - 1)"
              >上一页</el-button
            >
            <el-text
              >第 {{ pagination.page }} /
              {{ pagination.totalPages }} 页</el-text
            >
            <el-button
              class="ghost"
              plain
              :disabled="
                loadingRepos || pagination.page >= pagination.totalPages
              "
              @click="goPage(pagination.page + 1)"
              >下一页</el-button
            >
            <el-button
              class="ghost"
              plain
              :disabled="
                loadingRepos || pagination.page >= pagination.totalPages
              "
              @click="goPage(pagination.totalPages)"
              >末页</el-button
            >
          </div>

          <div class="card-grid">
            <el-card
              v-for="repo in repos"
              :key="repo.id"
              shadow="never"
              class="repo-card"
              :class="{ visited: isRepoVisited(repo) }"
            >
              <div class="repo-top">
                <el-link
                  href="#"
                  :type="isRepoVisited(repo) ? 'info' : 'primary'"
                  :title="repo.full_name"
                  @click.prevent="openRepoPreview(repo)"
                  >{{ repo.full_name }}</el-link
                >
                <el-tag size="small" type="info">{{
                  repo.language || "Unknown"
                }}</el-tag>
              </div>
              <el-text class="desc" :title="repo.description || '暂无描述'">{{
                repo.description || "暂无描述"
              }}</el-text>
              <el-text
                v-if="translateDescEnabled && getTranslatedDescription(repo)"
                class="desc desc-translated"
                :title="getTranslatedDescription(repo)"
              >
                {{ getTranslatedDescription(repo) }}
              </el-text>
              <div class="meta">
                <el-text size="small"
                  >Stars {{ repo.stargazers_count }}</el-text
                >
                <el-text size="small">Forks {{ repo.forks_count }}</el-text>
                <el-text size="small">ID: {{ repo.id }}</el-text>
              </div>
              <el-text class="time" size="small"
                >Star 时间：{{ formatDate(repo.starred_at) }}</el-text
              >
            </el-card>
          </div>

          <el-empty
            v-if="!repos.length"
            description="暂无数据，请先抓取用户 Star 列表"
            class="empty"
          />
        </section>
      </main>
    </div>

    <el-drawer
      v-model="repoPreviewVisible"
      direction="rtl"
      size="72%"
      class="repo-preview-drawer"
      :with-header="false"
      destroy-on-close
    >
      <div class="repo-preview-header">
        <div class="repo-preview-title-row">
          <el-text tag="h3" type="primary" class="repo-preview-title">{{ repoPreviewTitle }}</el-text>
          <div class="repo-preview-actions">
            <el-link
              v-if="repoPreviewFullName"
              :type="repoStarred ? 'warning' : 'primary'"
              :underline="false"
              :disabled="!config?.tokenConfigured"
              class="repo-preview-action-link"
              :class="{ loading: repoStarLoading, active: repoStarred }"
              @click="toggleRepoStar"
            >
              {{ repoStarLoading ? "处理中..." : repoStarred ? "取消 Star" : "Star" }}
            </el-link>
            <el-link
              v-if="repoPreviewUrl && !isElectronEnv"
              type="primary"
              :underline="false"
              class="repo-preview-action-link"
              @click="openRepoInCurrentPage"
            >
              当前页打开
            </el-link>
            <el-link
              v-if="repoPreviewUrl && isElectronEnv"
              type="primary"
              :underline="false"
              class="repo-preview-action-link"
              @click="openRepoExternally"
            >
              系统浏览器打开
            </el-link>
            <el-link
              v-if="repoPreviewUrl"
              type="primary"
              :underline="false"
              class="repo-preview-action-link"
              @click="openRepoInNewWindow"
            >
              新窗口打开
            </el-link>
          </div>
        </div>
        <el-text v-if="repoPreviewUrl" size="small" type="info" class="repo-preview-url">{{ repoPreviewUrl }}</el-text>
      </div>
      <webview
        v-if="repoPreviewUrl && isElectronEnv"
        :src="repoPreviewUrl"
        class="repo-preview-webview"
        allowpopups
      />
      <template v-else>
        <div class="repo-preview-body" v-if="repoPreviewUrl">
          <div class="repo-about-block">
            <div class="repo-about-head">
              <el-text tag="h4" class="repo-about-title">About</el-text>
              <el-text v-if="repoAboutLoading" size="small" type="info">更新中...</el-text>
            </div>

            <el-alert
              v-if="repoAboutError"
              type="info"
              :closable="false"
              show-icon
              :title="repoAboutError"
            />

            <el-text v-if="repoAbout?.description" class="repo-preview-description">{{ repoAbout.description }}</el-text>
            <el-text v-else-if="repoPreviewDescription" class="repo-preview-description">{{ repoPreviewDescription }}</el-text>

            <div v-if="repoHomepageHref" class="repo-about-homepage">
              <el-text size="small" type="info">项目链接</el-text>
              <el-link
                :href="repoHomepageHref"
                target="_blank"
                type="primary"
              >
                {{ repoAbout.homepage }}
              </el-link>
            </div>

            <div v-if="repoAbout?.topics?.length" class="repo-about-topics">
              <el-tag v-for="topic in repoAbout.topics" :key="topic" size="small" effect="plain">
                {{ topic }}
              </el-tag>
            </div>

            <div class="repo-about-meta" v-if="repoAbout">
              <el-text size="small">语言 {{ repoAbout.language || "-" }}</el-text>
              <el-text size="small">Stars {{ repoAbout.stars ?? "-" }}</el-text>
              <el-text size="small">Forks {{ repoAbout.forks ?? "-" }}</el-text>
              <el-text size="small">Issues {{ repoAbout.openIssues ?? "-" }}</el-text>
              <el-text size="small">License {{ repoAbout.license || "-" }}</el-text>
            </div>
          </div>

          <el-alert
            v-if="!config?.tokenConfigured"
            type="warning"
            :closable="false"
            show-icon
            title="未配置 GITHUB_TOKEN，无法执行 Star/Unstar。"
          />
          <el-alert
            v-else-if="repoStarError"
            type="error"
            :closable="false"
            show-icon
            :title="repoStarError"
          />

          <div class="repo-readme-block">
            <el-text tag="h4" class="repo-readme-title">README</el-text>

            <el-skeleton v-if="repoReadmeLoading" animated :rows="7" />

            <el-alert
              v-else-if="repoReadmeError"
              type="info"
              :closable="false"
              show-icon
              :title="repoReadmeError"
            />

            <div v-else-if="renderedRepoReadme" class="repo-readme-content" v-html="renderedRepoReadme" />

            <el-empty v-else description="暂无 README 内容" :image-size="64" />
          </div>
        </div>
      </template>
    </el-drawer>

    <el-backtop :right="24" :bottom="24" :visibility-height="240" class="back-top-btn" />
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { marked } from "marked";
import DOMPurify from "dompurify";
import {
  fetchRepoAbout,
  fetchConfig,
  fetchLanguages,
  fetchRepoReadme,
  fetchRepoStarStatus,
  fetchRepos,
  fetchStarredCount,
  fetchUsers,
  starRepo,
  syncUserWithProgress,
  translateTexts,
  unstarRepo,
} from "./api";

const targetUserInput = ref("");
const selectedUser = ref("");
const activeTargetUser = ref("");
const syncSource = ref("public");
const excludeUsers = ref(
  (() => {
    try {
      const saved = localStorage.getItem("excludeUsers");
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  })(),
);
const repos = ref([]);
const users = ref([]);
const languages = ref([]);
const config = ref(null);
const syncing = ref(false);
const loadingRepos = ref(false);
const message = ref("");
const error = ref("");
const progressLogs = ref([]);
const repoPreviewVisible = ref(false);
const repoPreviewTitle = ref("");
const repoPreviewFullName = ref("");
const repoPreviewUrl = ref("");
const repoPreviewDescription = ref("");
const repoAbout = ref(null);
const repoAboutLoading = ref(false);
const repoAboutError = ref("");
const repoReadme = ref("");
const repoReadmeLoading = ref(false);
const repoReadmeError = ref("");
const repoStarred = ref(null);
const repoStarLoading = ref(false);
const repoStarError = ref("");
const isElectronEnv = ref(false);
const translateDescEnabled = ref(localStorage.getItem("translateDescEnabled") === "1");
const translatedDescMap = ref({});
const translatingDescriptions = ref(false);
const visitedRepoKeys = ref(
  (() => {
    try {
      const saved = localStorage.getItem("visitedRepoKeys");
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  })(),
);
const fontScale = ref(localStorage.getItem("fontScale") || "comfortable");
let autoApplyTimer = null;
let translateJobId = 0;

const filters = reactive({
  keyword: "",
  language: "",
  minStars: "",
  maxStars: "",
  sortBy: "stargazers_count",
  sortOrder: "desc",
});

const pagination = reactive({
  page: 1,
  pageSize: 30,
  total: 0,
  totalPages: 1,
});

const activeFilterTags = computed(() => {
  const tags = [];
  if (filters.keyword) tags.push(`关键字: ${filters.keyword}`);
  if (filters.language) tags.push(`语言: ${filters.language}`);
  if (filters.minStars !== "" && filters.minStars !== null)
    tags.push(`Stars >= ${filters.minStars}`);
  if (filters.maxStars !== "" && filters.maxStars !== null)
    tags.push(`Stars <= ${filters.maxStars}`);
  if (excludeUsers.value.length)
    tags.push(`排除: ${excludeUsers.value.join(", ")}`);
  tags.push(
    `排序: ${filters.sortBy} ${filters.sortOrder === "desc" ? "降序" : "升序"}`,
  );
  tags.push(`每页: ${pagination.pageSize}`);
  return tags;
});

const pageClass = computed(() => `font-${fontScale.value}`);
const renderedRepoReadme = computed(() => {
  if (!repoReadme.value) return "";
  const rawHtml = marked.parse(repoReadme.value, {
    gfm: true,
    breaks: true,
  });
  return DOMPurify.sanitize(rawHtml);
});
const repoHomepageHref = computed(() => {
  const raw = String(repoAbout.value?.homepage || "").trim();
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw)) return raw;
  return `https://${raw}`;
});
const syncSourceLabel = computed(() => (syncSource.value === "self" ? "当前 token 账号" : "公开用户"));
const canSyncNow = computed(() => (syncSource.value === "self" ? Boolean(config.value?.tokenConfigured) : Boolean(targetUserInput.value)));
const canViewResults = computed(() => (syncSource.value === "self" ? Boolean(activeTargetUser.value) : Boolean(targetUserInput.value)));

watch(fontScale, (v) => {
  localStorage.setItem("fontScale", v);
});

watch(excludeUsers, (v) => {
  if (Array.isArray(v)) {
    localStorage.setItem("excludeUsers", JSON.stringify(v));
  }
});

watch(visitedRepoKeys, (v) => {
  if (Array.isArray(v)) {
    localStorage.setItem("visitedRepoKeys", JSON.stringify(v.slice(-2000)));
  }
});

watch(translateDescEnabled, (v) => {
  localStorage.setItem("translateDescEnabled", v ? "1" : "0");
  if (v) {
    translateCurrentPageDescriptions();
  }
});

function formatDate(value) {
  if (!value) return "-";
  return new Date(value).toLocaleString();
}

function addProgress(text) {
  progressLogs.value = [
    ...progressLogs.value.slice(-7),
    `${new Date().toLocaleTimeString()} ${text}`,
  ];
}

function formatCount(n) {
  const value = Number(n);
  if (!Number.isFinite(value)) return "-";
  return value.toLocaleString();
}

function getRepoVisitKey(repo) {
  if (repo?.id !== undefined && repo?.id !== null) return `id:${repo.id}`;
  if (repo?.full_name) return `full:${repo.full_name}`;
  return "";
}

function isRepoVisited(repo) {
  const key = getRepoVisitKey(repo);
  return key ? visitedRepoKeys.value.includes(key) : false;
}

function markRepoVisited(repo) {
  const key = getRepoVisitKey(repo);
  if (!key || visitedRepoKeys.value.includes(key)) return;
  visitedRepoKeys.value = [...visitedRepoKeys.value, key];
}

function getRepoDescriptionKey(repo) {
  return repo?.id !== undefined && repo?.id !== null
    ? `id:${repo.id}`
    : `name:${repo?.full_name || ""}`;
}

function getTranslatedDescription(repo) {
  return translatedDescMap.value[getRepoDescriptionKey(repo)] || "";
}

function shouldSkipTranslate(text) {
  const source = String(text || "").trim();
  if (!source) return true;
  return /[\u3400-\u9FFF\uF900-\uFAFF]/.test(source);
}

async function translateCurrentPageDescriptions() {
  if (!translateDescEnabled.value || !repos.value.length) return;

  const currentJobId = ++translateJobId;

  const candidates = repos.value
    .map((repo) => ({
      repo,
      key: getRepoDescriptionKey(repo),
      desc: String(repo?.description || "").trim(),
    }))
    .filter((item) => item.desc && !shouldSkipTranslate(item.desc) && !translatedDescMap.value[item.key]);

  if (!candidates.length) {
    console.log("[翻译] 没有待翻译的描述");
    return;
  }

  console.log(`[翻译] 开始翻译 ${candidates.length} 条描述`);
  translatingDescriptions.value = true;
  try {
    // 依次翻译多个批次；每个批次完成后立即写回界面
    const batchSize = 5;
    let appliedCount = 0;
    
    for (let i = 0; i < candidates.length; i += batchSize) {
      if (currentJobId !== translateJobId || !translateDescEnabled.value) {
        console.log("[翻译] 检测到新任务或开关关闭，终止当前翻译任务");
        break;
      }

      const batch = candidates.slice(i, i + batchSize);
      const descs = batch.map((item) => item.desc);
      
      const response = await translateTexts(descs, "zh-CN");
      const items = Array.isArray(response?.items) ? response.items : [];

      const patchMap = {};
      batch.forEach((item, idx) => {
        const translated = String(items[idx]?.translated || "").trim();
        if (translated && translated !== item.desc) {
          patchMap[item.key] = translated;
        }
      });

      const patchKeys = Object.keys(patchMap);
      if (patchKeys.length) {
        translatedDescMap.value = {
          ...translatedDescMap.value,
          ...patchMap,
        };
        appliedCount += patchKeys.length;
      }
    }
  } catch (err) {
    console.error("[翻译] 异常:", err);
    // 翻译失败静默处理，保留原文
  } finally {
    if (currentJobId === translateJobId) {
      translatingDescriptions.value = false;
    }
  }
}

async function loadRepoReadme(fullName) {
  repoReadme.value = "";
  repoReadmeError.value = "";

  if (!fullName) return;

  repoReadmeLoading.value = true;
  try {
    const res = await fetchRepoReadme(fullName);
    if (res?.found && res?.content) {
      repoReadme.value = res.content;
    } else {
      repoReadmeError.value = "未找到 README 文件";
    }
  } catch (e) {
    repoReadmeError.value = e?.message || "读取 README 失败";
  } finally {
    repoReadmeLoading.value = false;
  }
}

function buildAboutFallback(repo) {
  return {
    found: true,
    fullName: repo?.full_name || "",
    description: repo?.description || "",
    homepage: "",
    topics: [],
    language: repo?.language || "",
    license: "",
    stars: Number(repo?.stargazers_count || 0),
    forks: Number(repo?.forks_count || 0),
    watchers: Number(repo?.watchers_count || 0),
    openIssues: Number(repo?.open_issues_count || 0),
    updatedAt: repo?.updated_at || null,
  };
}

async function loadRepoAbout(fullName, repo) {
  repoAboutError.value = "";
  repoAbout.value = buildAboutFallback(repo);

  if (!fullName) return;

  repoAboutLoading.value = true;
  try {
    const res = await fetchRepoAbout(fullName);
    if (res?.found) {
      repoAbout.value = res;
    } else {
      repoAboutError.value = "未找到 About 信息";
    }
  } catch (e) {
    const msg = String(e?.message || "");
    if (e?.status === 404 || msg.includes("/api/repo-about") || msg.includes("接口不可用")) {
      // Backward compatible: keep fallback values without showing noisy endpoint errors.
      repoAboutError.value = "";
    } else {
      repoAboutError.value = msg || "读取 About 失败";
    }
  } finally {
    repoAboutLoading.value = false;
  }
}

async function refreshRepoStarStatus(fullName) {
  repoStarError.value = "";

  if (!config.value?.tokenConfigured || !fullName) {
    repoStarred.value = null;
    return;
  }

  repoStarLoading.value = true;
  try {
    const res = await fetchRepoStarStatus(fullName);
    repoStarred.value = Boolean(res?.starred);
  } catch (e) {
    repoStarred.value = null;
    repoStarError.value = e?.message || "读取 Star 状态失败";
  } finally {
    repoStarLoading.value = false;
  }
}

async function toggleRepoStar() {
  if (!repoPreviewFullName.value || repoStarLoading.value) return;
  if (!config.value?.tokenConfigured) {
    ElMessage.warning("请先配置 GITHUB_TOKEN");
    return;
  }

  repoStarLoading.value = true;
  repoStarError.value = "";

  try {
    if (repoStarred.value) {
      await unstarRepo(repoPreviewFullName.value);
      repoStarred.value = false;
      ElMessage.success("已取消 Star");
    } else {
      await starRepo(repoPreviewFullName.value);
      repoStarred.value = true;
      ElMessage.success("已 Star");
    }
  } catch (e) {
    repoStarError.value = e?.message || "Star 操作失败";
    ElMessage.error(repoStarError.value);
  } finally {
    repoStarLoading.value = false;
  }
}

function parseRepoFullName(repo) {
  if (repo?.full_name) return repo.full_name;
  if (repo?.owner?.login && repo?.name) return `${repo.owner.login}/${repo.name}`;
  return "";
}

async function openRepoPreview(repo) {
  repoPreviewFullName.value = parseRepoFullName(repo);
  markRepoVisited(repo);
  repoPreviewTitle.value = repoPreviewFullName.value || "仓库预览";
  repoPreviewUrl.value = repo?.html_url || "";
  repoPreviewDescription.value = repo?.description || "";
  repoAbout.value = buildAboutFallback(repo);
  repoAboutError.value = "";
  repoPreviewVisible.value = Boolean(repoPreviewUrl.value);
  repoStarred.value = null;
  repoStarError.value = "";

  if (repoPreviewVisible.value && !isElectronEnv.value) {
    await Promise.allSettled([
      loadRepoAbout(repoPreviewFullName.value, repo),
      loadRepoReadme(repoPreviewFullName.value),
      refreshRepoStarStatus(repoPreviewFullName.value),
    ]);
    return;
  }

  await refreshRepoStarStatus(repoPreviewFullName.value);
}

function openRepoInCurrentPage() {
  if (!repoPreviewUrl.value) return;
  window.location.href = repoPreviewUrl.value;
}

function openRepoInNewWindow() {
  if (!repoPreviewUrl.value) return;
  window.open(repoPreviewUrl.value, "_blank", "noopener,noreferrer");
}

async function openRepoExternally() {
  if (!repoPreviewUrl.value) return;

  if (window.desktopShell?.openExternal) {
    await window.desktopShell.openExternal(repoPreviewUrl.value);
    return;
  }

  window.open(repoPreviewUrl.value, "_blank", "noopener,noreferrer");
}

async function loadConfig() {
  config.value = await fetchConfig();
}

async function loadUsers() {
  users.value = await fetchUsers();
}

function applySelectedUser() {
  if (!selectedUser.value) return;
  syncSource.value = "public";
  targetUserInput.value = selectedUser.value;
  activeTargetUser.value = selectedUser.value;
  loadLanguages();
  applyFilters();
}

function viewTargetRepos() {
  const target = syncSource.value === "self" ? (activeTargetUser.value || targetUserInput.value) : targetUserInput.value;
  if (!target) return;
  activeTargetUser.value = target.toLowerCase();
  loadLanguages();
  applyFilters();
}

async function loadLanguages() {
  if (!activeTargetUser.value) {
    languages.value = [];
    return;
  }
  languages.value = await fetchLanguages(activeTargetUser.value);
}

async function loadRepos() {
  if (!targetUserInput.value && !activeTargetUser.value) return;

  loadingRepos.value = true;
  error.value = "";

  try {
    if (!activeTargetUser.value) {
      activeTargetUser.value = targetUserInput.value.toLowerCase();
    }

    const res = await fetchRepos({
      targetUser: activeTargetUser.value.toLowerCase(),
      excludeUsers: excludeUsers.value.join(","),
      keyword: filters.keyword,
      language: filters.language,
      minStars: filters.minStars,
      maxStars: filters.maxStars,
      sortBy: filters.sortBy,
      sortOrder: filters.sortOrder,
      page: pagination.page,
      pageSize: pagination.pageSize,
    });

    repos.value = res.items;
    pagination.total = res.total;
    pagination.totalPages = res.totalPages;
    pagination.page = res.page;
    message.value = `已加载第 ${pagination.page} 页，共 ${pagination.total} 条`;

    // 列表显示后，异步后台翻译（不阻塞）
    if (translateDescEnabled.value && repos.value.length) {
      nextTick(() => {
        translateCurrentPageDescriptions().catch(() => {});
      });
    }
  } catch (e) {
    error.value = e.message;
  } finally {
    loadingRepos.value = false;
  }
}

function applyFilters() {
  pagination.page = 1;
  loadRepos();
}

function scheduleAutoApply() {
  if (!activeTargetUser.value) return;
  if (autoApplyTimer) clearTimeout(autoApplyTimer);
  autoApplyTimer = setTimeout(() => {
    if (loadingRepos.value) {
      scheduleAutoApply();
      return;
    }
    pagination.page = 1;
    loadRepos();
  }, 320);
}

function resetFilters() {
  filters.keyword = "";
  filters.language = "";
  filters.minStars = "";
  filters.maxStars = "";
  filters.sortBy = "stargazers_count";
  filters.sortOrder = "desc";
  excludeUsers.value = [];
  pagination.pageSize = 30;
}

function goPage(page) {
  if (page < 1 || page > pagination.totalPages || page === pagination.page) {
    return;
  }
  pagination.page = page;
  loadRepos();
}

async function runSync(username, label, syncMode = null) {
  syncing.value = true;
  error.value = "";
  progressLogs.value = [];

  try {
    const normalized = username.toLowerCase();
    const displayTarget = syncSource.value === "self" ? syncSourceLabel.value : normalized;
    addProgress(`${label}开始：${displayTarget}`);

    const result = await syncUserWithProgress(
      normalized,
      (evt) => {
        if (evt.type === "progress") {
          addProgress(
            evt.data.message ||
              `进度：第 ${evt.data.page || "-"} 页，累计 ${evt.data.fetched || 0}`,
          );
        }
      },
      syncMode,
      syncSource.value,
    );

    addProgress(
      `${label}完成，新增 ${result.newStarsCount ?? 0} 条，当前总计 ${result.syncedCount} 条`,
    );
    const modeText = result.mode === "incremental" ? "增量" : "全量";
    message.value = `${label}完成（${modeText}）：${result.username}，新增 ${result.newStarsCount ?? 0} 条，当前总计 ${result.syncedCount} 条`;
    targetUserInput.value = result.username;
    await loadUsers();
    await loadConfig();

    return result;
  } catch (e) {
    error.value = e.message;
    throw e;
  } finally {
    syncing.value = false;
  }
}

async function syncUserIncremental() {
  const sourceLabel = syncSourceLabel.value;
  const normalized = syncSource.value === "self" ? "" : targetUserInput.value.toLowerCase();

  if (syncSource.value !== "self" && !normalized) return;

  try {
    const countInfo = await fetchStarredCount(normalized, syncSource.value);
    const countText = formatCount(countInfo.total);

    await ElMessageBox.confirm(
      `${sourceLabel}现有约 ${countText} 个 Star，将执行增量同步，只拉取新增内容。`,
      "增量同步确认",
      {
        confirmButtonText: "继续同步",
        cancelButtonText: "取消",
        type: "info",
      },
    );
  } catch (e) {
    if (e === "cancel" || e === "close") {
      return;
    }

    try {
      await ElMessageBox.confirm(
        `无法提前获取 ${sourceLabel} 的 Star 总数（${e.message || "未知错误"}）。是否直接开始增量同步？`,
        "增量同步确认",
        {
          confirmButtonText: "直接同步",
          cancelButtonText: "取消",
          type: "warning",
        },
      );
    } catch (confirmError) {
      return;
    }
  }

  const result = await runSync(syncSource.value === "self" ? "current-user" : normalized, `${sourceLabel}增量同步`, "incremental");
  activeTargetUser.value = result.username;
  selectedUser.value = result.username;
  targetUserInput.value = result.username;
  await loadLanguages();
  applyFilters();
}

async function syncUserFull() {
  const sourceLabel = syncSourceLabel.value;
  const normalized = syncSource.value === "self" ? "" : targetUserInput.value.toLowerCase();

  if (syncSource.value !== "self" && !normalized) return;

  try {
    const countInfo = await fetchStarredCount(normalized, syncSource.value);
    const countText = formatCount(countInfo.total);
    const warningText =
      countInfo.total >= 2000
        ? "⚠️ 该用户 Star 数量较大，全量同步可能耗时较久。"
        : "";

    await ElMessageBox.confirm(
      `${sourceLabel}现有约 ${countText} 个 Star，将执行全量同步，拉取所有数据。${warningText}`,
      "全量同步确认",
      {
        confirmButtonText: "继续同步",
        cancelButtonText: "取消",
        type: countInfo.total >= 2000 ? "warning" : "info",
        confirmButtonLoading: false,
      },
    );
  } catch (e) {
    if (e === "cancel" || e === "close") {
      return;
    }

    try {
      await ElMessageBox.confirm(
        `无法提前获取 ${sourceLabel} 的 Star 总数（${e.message || "未知错误"}）。是否直接开始全量同步？`,
        "全量同步确认",
        {
          confirmButtonText: "直接同步",
          cancelButtonText: "取消",
          type: "warning",
        },
      );
    } catch (confirmError) {
      return;
    }
  }

  const result = await runSync(syncSource.value === "self" ? "current-user" : normalized, `${sourceLabel}全量同步`, "full");
  activeTargetUser.value = result.username;
  selectedUser.value = result.username;
  targetUserInput.value = result.username;
  await loadLanguages();
  applyFilters();
}

watch(
  () => ({
    keyword: filters.keyword,
    language: filters.language,
    minStars: filters.minStars,
    maxStars: filters.maxStars,
    sortBy: filters.sortBy,
    sortOrder: filters.sortOrder,
    pageSize: pagination.pageSize,
    excludeUsers: [...excludeUsers.value],
  }),
  () => {
    scheduleAutoApply();
  },
  { deep: true },
);

onUnmounted(() => {
  if (autoApplyTimer) clearTimeout(autoApplyTimer);
});

onMounted(async () => {
  isElectronEnv.value = Boolean(window.desktopShell?.isElectron);

  try {
    await loadConfig();
    await loadUsers();
  } catch (e) {
    error.value = e.message;
  }
});
</script>

<style scoped>
.page {
  --ui-scale: 1;
  width: 100%;
  padding: 16px;
}

.page.font-normal {
  --ui-scale: 1;
}
.page.font-comfortable {
  --ui-scale: 1.1;
}
.page.font-large {
  --ui-scale: 1.2;
}

.workspace-layout {
  display: grid;
  grid-template-columns: minmax(300px, 360px) minmax(0, 1fr);
  gap: 14px;
  align-items: start;
}

.sidebar-column {
  position: sticky;
  top: 8px;
  max-height: calc(100vh - 24px);
  overflow: auto;
  padding-right: 2px;
}

.results-column {
  min-width: 0;
}

.hero {
  position: relative;
  overflow: hidden;
  background: linear-gradient(122deg, #0b2040 0%, #124a9d 50%, #1e7be7 100%);
  border: 1px solid rgba(255, 255, 255, 0.25);
  color: #fff;
  border-radius: 18px;
  padding: 24px 26px;
  margin-bottom: 10px;
  box-shadow: 0 14px 34px rgba(15, 47, 101, 0.24);
}

.hero::before {
  content: "";
  position: absolute;
  inset: 0;
  background:
    radial-gradient(
      circle at 85% 14%,
      rgba(255, 255, 255, 0.22),
      transparent 35%
    ),
    radial-gradient(
      circle at 12% 85%,
      rgba(154, 205, 255, 0.3),
      transparent 40%
    );
  pointer-events: none;
}

.hero h1 {
  margin: 0;
  color: #f8fbff;
  font-size: calc(34px * var(--ui-scale));
  font-weight: 800;
  letter-spacing: 0.2px;
}

.hero-subtitle {
  display: block;
  margin-top: 8px;
  color: rgba(237, 245, 255, 0.92);
  font-size: calc(15px * var(--ui-scale));
}

.hero-tip {
  display: block;
  margin: 10px 0 0;
  font-size: calc(13px * var(--ui-scale));
  color: rgba(233, 243, 255, 0.9);
}

.panel {
  background: linear-gradient(
    180deg,
    rgba(255, 255, 255, 0.95),
    rgba(248, 251, 255, 0.92)
  );
  border: 1px solid #dbe7ff;
  border-radius: 14px;
  padding: 14px;
  margin-bottom: 10px;
  box-shadow: 0 10px 24px rgba(31, 78, 151, 0.07);
}

h2 {
  margin: 0 0 12px;
  color: #143562;
  font-weight: 800;
}

.grid {
  display: grid;
  gap: 12px;
}
.grid.three {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.grid.four {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}
label {
  display: flex;
  flex-direction: column;
  font-size: 13px;
  color: #26466f;
  gap: 6px;
  font-weight: 700;
}
.actions {
  display: flex;
  gap: 10px;
  margin-top: 12px;
  flex-wrap: wrap;
}
button.ghost {
  background: #173862;
  border-color: #173862;
  color: #f8fbff;
}
.checkbox-label {
  justify-content: flex-end;
  flex-direction: row;
  align-items: center;
  gap: 8px;
}
.pagination-bar {
  margin: 8px 0 16px;
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
  padding: 10px;
  border-radius: 10px;
  border: 1px solid #dce9ff;
  background: #f8fbff;
}

.card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
  gap: 14px;
}

.repo-card {
  border: 1px solid #cfe0ff;
  border-radius: 12px;
  padding: 14px;
  background: linear-gradient(180deg, #ffffff, #f6faff);
  min-height: 190px;
  transition:
    transform 0.18s ease,
    box-shadow 0.18s ease,
    border-color 0.18s ease;
}

.repo-card :deep(.el-card__body) {
  padding: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.repo-card:hover {
  transform: translateY(-2px);
  border-color: #8eb7ff;
  box-shadow: 0 14px 22px rgba(32, 84, 165, 0.14);
}

.repo-card.visited {
  border-color: #d1d6df;
  background: linear-gradient(180deg, #f6f7f9, #eff2f6);
  filter: saturate(0.45);
}

.repo-card.visited:hover {
  border-color: #b8c0cc;
  box-shadow: 0 10px 16px rgba(100, 112, 130, 0.16);
}

.repo-top {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  align-items: flex-start;
}

.repo-top :deep(.el-link) {
  font-size: calc(14px * var(--ui-scale));
  font-weight: 800;
  line-height: 1.35;
  overflow-wrap: anywhere;
  word-break: break-word;
  display: -webkit-box;
  line-clamp: 2;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.repo-preview-header {
  display: flex;
  align-items: flex-start;
  justify-content: flex-start;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 8px;
}

.repo-preview-title-row {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 10px;
  flex-wrap: wrap;
}

.repo-preview-title {
  margin: 0;
  font-size: calc(15px * var(--ui-scale));
  line-height: 1.3;
}

.repo-preview-url {
  width: 100%;
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.repo-preview-actions {
  display: flex;
  gap: 4px;
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-start;
}

.repo-preview-action-link {
  font-size: calc(12px * var(--ui-scale));
  line-height: 1.2;
  padding: 2px 6px;
  border-radius: 6px;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.repo-preview-action-link:hover {
  background: #eef4ff;
}

.repo-preview-action-link.active {
  background: #fff5e6;
}

.repo-preview-action-link.loading {
  pointer-events: none;
  opacity: 0.7;
}

.repo-preview-alert {
  margin-bottom: 12px;
}

.repo-preview-body {
  border: 1px solid #d9e5f8;
  border-radius: 12px;
  background: #f8fbff;
  padding: 14px;
  display: grid;
  gap: 10px;
}

.repo-preview-description {
  color: #445877;
  line-height: 1.6;
  font-size: calc(13px * var(--ui-scale));
}

.repo-about-block {
  border: 1px solid #d9e5f8;
  border-radius: 10px;
  padding: 10px;
  background: #ffffff;
  display: grid;
  gap: 8px;
}

.repo-about-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.repo-about-title {
  font-weight: 700;
  color: #1f3f6e;
}

.repo-about-topics {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.repo-about-homepage {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
}

.repo-about-meta {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.repo-star-tip {
  color: #395f95;
}

.repo-readme-block {
  border-top: 1px dashed #c9daf5;
  padding-top: 10px;
  display: grid;
  gap: 10px;
}

.repo-readme-title {
  font-weight: 700;
  color: #1f3f6e;
}

.repo-readme-content {
  margin: 0;
  padding: 12px;
  border-radius: 10px;
  border: 1px solid #d9e5f8;
  background: #ffffff;
  max-height: none;
  overflow-x: hidden;
  line-height: 1.55;
  font-size: calc(12px * var(--ui-scale));
  color: #223d66;
}

.repo-readme-content :deep(h1),
.repo-readme-content :deep(h2),
.repo-readme-content :deep(h3) {
  margin: 0.9em 0 0.45em;
  color: #163764;
  line-height: 1.3;
}

.repo-readme-content :deep(p),
.repo-readme-content :deep(ul),
.repo-readme-content :deep(ol),
.repo-readme-content :deep(blockquote) {
  margin: 0.6em 0;
}

.repo-readme-content :deep(code) {
  background: #f1f6ff;
  border: 1px solid #dde9fb;
  border-radius: 6px;
  padding: 0.1em 0.35em;
  font-family: Consolas, "Courier New", monospace;
}

.repo-readme-content :deep(pre) {
  background: #f6f9ff;
  border: 1px solid #dbe7fb;
  border-radius: 8px;
  padding: 10px;
  max-width: 100%;
  overflow: auto;
}

.repo-readme-content :deep(pre code) {
  border: none;
  background: transparent;
  padding: 0;
}

.repo-readme-content :deep(a) {
  color: #2a63d0;
}

.repo-readme-content :deep(img),
.repo-readme-content :deep(video),
.repo-readme-content :deep(svg),
.repo-readme-content :deep(canvas),
.repo-readme-content :deep(iframe) {
  max-width: 100%;
  height: auto;
}

.repo-readme-content :deep(table) {
  display: block;
  max-width: 100%;
  overflow-x: auto;
}

.repo-preview-webview {
  width: 100%;
  height: calc(100vh - 120px);
  border: 1px solid #d9e5f8;
  border-radius: 12px;
  background: #fff;
}

.desc {
  color: #445877;
  margin: 10px 0;
  font-size: calc(13px * var(--ui-scale));
  line-height: 1.5;
  min-height: 44px;
  overflow-wrap: anywhere;
  word-break: break-word;
  display: -webkit-box;
  line-clamp: 5;
  -webkit-line-clamp: 5;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.desc-translated {
  color: #2b5ea6;
  margin-top: -4px;
  min-height: 0;
  -webkit-line-clamp: 4;
  line-clamp: 4;
}

.translate-toggle-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.meta {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
  font-size: calc(12px * var(--ui-scale));
  color: #223d66;
  font-weight: 600;
  margin-top: auto;
}

.meta :deep(.el-text) {
  overflow-wrap: anywhere;
  word-break: break-word;
}
.time {
  margin: 10px 0 0;
  color: #5a6f92;
  font-size: calc(12px * var(--ui-scale));
}
.empty {
  text-align: center;
  color: #4f6589;
  margin: 22px 0 6px;
}

.progress-box {
  margin-top: 10px;
  border: 1px dashed #8eb7ff;
  background: linear-gradient(180deg, #f3f8ff, #edf5ff);
  border-radius: 10px;
  padding: 10px;
  font-size: 13px;
  color: #1e3d6b;
}

.progress-box p {
  margin: 4px 0;
}
.control-panel {
  backdrop-filter: blur(8px);
  background: linear-gradient(
    180deg,
    rgba(255, 255, 255, 0.93),
    rgba(248, 251, 255, 0.9)
  );
}

.sidebar-grid {
  display: grid;
  gap: 10px;
}

.two-cols {
  display: grid;
  gap: 8px;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.filter-actions {
  display: flex;
  align-items: flex-end;
}

.toolbar-buttons {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: flex-start;
  flex-wrap: wrap;
}
.active-filters {
  margin-top: 10px;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.font-size-picker {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: #2a4771;
  font-size: calc(12px * var(--ui-scale));
  font-weight: 700;
}

.results-panel :deep(.el-alert) {
  border-radius: 10px;
  border: 1px solid #d9e7ff;
}

.active-filters :deep(.el-tag) {
  border-color: #c3d9ff;
  color: #234a7b;
  background: #f1f7ff;
}

.toolbar-buttons :deep(.el-button--primary) {
  font-weight: 700;
  background: linear-gradient(90deg, #1f6feb, #1e81eb);
  border-color: #1f6feb;
}

.toolbar-buttons :deep(.el-button--default) {
  font-weight: 600;
  border-color: #c6d9ff;
  color: #22446f;
  background: #f8fbff;
}

.page :deep(.el-text),
.page :deep(.el-input__inner),
.page :deep(.el-select__placeholder),
.page :deep(.el-select__selected-item),
.page :deep(.el-button),
.page :deep(.el-tag),
.page :deep(.el-alert__title),
.page :deep(.el-drawer__title) {
  font-size: calc(13px * var(--ui-scale));
}

.page :deep(.el-input__wrapper),
.page :deep(.el-select__wrapper),
.page :deep(.el-button) {
  min-height: calc(32px * var(--ui-scale));
}

.page :deep(.el-tag) {
  padding-top: calc(2px * var(--ui-scale));
  padding-bottom: calc(2px * var(--ui-scale));
}

.page :deep(.back-top-btn) {
  box-shadow: 0 10px 24px rgba(0, 67, 150, 0.24);
  border: 1px solid rgba(18, 74, 157, 0.16);
}

@media (max-width: 900px) {
  .page {
    padding: 12px;
  }
  .workspace-layout {
    grid-template-columns: 1fr;
  }
  .sidebar-column {
    position: static;
    max-height: none;
    overflow: visible;
  }
  .hero {
    padding: 18px;
  }
  .hero h1 {
    font-size: 28px;
  }
  .grid.three,
  .grid.four {
    grid-template-columns: 1fr;
  }
  .two-cols {
    grid-template-columns: 1fr;
  }
  .toolbar-buttons {
    justify-content: flex-start;
  }
  .checkbox-label {
    justify-content: flex-start;
  }
}
</style>
