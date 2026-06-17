/**
 * WC26-MCP 外部 API 客户端模块
 * 读取 api-config.json 配置，动态调用外部足球数据 API
 */

import { readFileSync } from "fs";
import { resolve } from "path";

// ── 类型定义 ────────────────────────────────────────────────────────

interface ApiConfig {
  version: string;
  last_updated: string;
  apis: Record<string, ApiDefinition>;
  settings: ApiSettings;
  data_sources: DataSources;
}

interface ApiDefinition {
  enabled: boolean;
  name: string;
  description: string;
  docs_url: string;
  base_url: string;
  auth_type: "header" | "query_param" | "api_key_in_url";
  auth_header?: string;
  auth_param?: string;
  auth_prefix?: string;
  api_key: string;
  rate_limit: string;
  free_tier: boolean;
  endpoints: Record<string, string>;
  supported_data: string[];
}

interface ApiSettings {
  default_api: string;
  cache_enabled: boolean;
  cache_ttl_seconds: number;
  timeout_seconds: number;
  retry_attempts: number;
  language: string;
}

interface DataSources {
  live_scores: DataSourceConfig;
  standings: DataSourceConfig;
  lineups: DataSourceConfig;
  odds: DataSourceConfig;
  player_stats: DataSourceConfig;
  injuries: DataSourceConfig;
}

interface DataSourceConfig {
  primary: string | null;
  fallback: string | null;
}

// ── 缓存 ────────────────────────────────────────────────────────────

const cache = new Map<string, { data: unknown; expires: number }>();

function getCacheKey(url: string): string {
  return url;
}

function getCached(key: string): unknown | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expires) {
    cache.delete(key);
    return null;
  }
  return entry.data;
}

function setCache(key: string, data: unknown, ttlSeconds: number): void {
  cache.set(key, { data, expires: Date.now() + ttlSeconds * 1000 });
}

// ── 配置加载 ────────────────────────────────────────────────────────

let configCache: ApiConfig | null = null;
let configLoadTime = 0;

export function loadConfig(): ApiConfig {
  const now = Date.now();
  // 每30秒重新读取配置文件（支持热更新）
  if (configCache && now - configLoadTime < 30000) {
    return configCache;
  }

  try {
    const configPath = resolve(process.cwd(), "api-config.json");
    const raw = readFileSync(configPath, "utf-8");
    configCache = JSON.parse(raw) as ApiConfig;
    configLoadTime = now;
    return configCache;
  } catch (error) {
    console.error("[API-Client] 无法加载 api-config.json:", error);
    // 返回默认空配置
    return {
      version: "0.0.0",
      last_updated: "",
      apis: {},
      settings: {
        default_api: "",
        cache_enabled: false,
        cache_ttl_seconds: 0,
        timeout_seconds: 10,
        retry_attempts: 2,
        language: "zh",
      },
      data_sources: {
        live_scores: { primary: null, fallback: null },
        standings: { primary: null, fallback: null },
        lineups: { primary: null, fallback: null },
        odds: { primary: null, fallback: null },
        player_stats: { primary: null, fallback: null },
        injuries: { primary: null, fallback: null },
      },
    };
  }
}

// ── API 调用核心 ────────────────────────────────────────────────────

export async function callApi(
  apiName: string,
  endpointKey: string,
  params?: Record<string, string>,
  options?: { forceRefresh?: boolean }
): Promise<{ success: boolean; data?: unknown; error?: string }> {
  const config = loadConfig();
  const api = config.apis[apiName];

  if (!api) {
    return { success: false, error: `API '${apiName}' 未在配置中定义` };
  }

  if (!api.enabled) {
    return { success: false, error: `API '${apiName}' 已禁用，请在 api-config.json 中将 enabled 设为 true` };
  }

  if (api.api_key === "YOUR_API_KEY_HERE" || !api.api_key) {
    return {
      success: false,
      error: `API '${apiName}' 的 api_key 未设置。请先访问 ${api.docs_url} 获取 API Key`,
    };
  }

  const endpoint = api.endpoints[endpointKey];
  if (!endpoint) {
    return { success: false, error: `端点 '${endpointKey}' 未在 '${apiName}' 中定义` };
  }

  // 构建 URL
  let url = `${api.base_url}${endpoint}`;

  // 替换路径参数
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      url = url.replace(`{${key}}`, encodeURIComponent(value));
    }
  }

  // 检查缓存
  if (config.settings.cache_enabled && !options?.forceRefresh) {
    const cached = getCached(getCacheKey(url));
    if (cached) {
      return { success: true, data: cached };
    }
  }

  // 构建请求头
  const headers: Record<string, string> = {
    Accept: "application/json",
  };

  if (api.auth_type === "header" && api.auth_header) {
    const prefix = api.auth_prefix || "";
    headers[api.auth_header] = `${prefix}${api.api_key}`;
  }

  // 构建查询参数
  const queryParams = new URLSearchParams();
  if (api.auth_type === "query_param" && api.auth_param) {
    queryParams.set(api.auth_param, api.api_key);
  }
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (!url.includes(`{${key}}`)) {
        queryParams.set(key, value);
      }
    }
  }

  const queryString = queryParams.toString();
  if (queryString) {
    url += (url.includes("?") ? "&" : "?") + queryString;
  }

  // 发送请求（带重试）
  const maxRetries = config.settings.retry_attempts;
  const timeoutMs = config.settings.timeout_seconds * 1000;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

      const response = await fetch(url, {
        headers,
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errorText = await response.text();
        return {
          success: false,
          error: `HTTP ${response.status}: ${errorText}`,
        };
      }

      const data = await response.json();

      // 写入缓存
      if (config.settings.cache_enabled) {
        setCache(getCacheKey(url), data, config.settings.cache_ttl_seconds);
      }

      return { success: true, data };
    } catch (error) {
      const isLastAttempt = attempt === maxRetries;
      if (isLastAttempt) {
        return {
          success: false,
          error: `请求失败 (${attempt + 1} 次尝试): ${error instanceof Error ? error.message : String(error)}`,
        };
      }
      // 等待后重试
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
    }
  }

  return { success: false, error: "未知错误" };
}

// ── 便捷方法 ────────────────────────────────────────────────────────

/**
 * 获取实时比分（自动选择配置的 API）
 */
export async function getLiveScores(): Promise<{
  success: boolean;
  data?: unknown;
  error?: string;
}> {
  const config = loadConfig();
  const source = config.data_sources.live_scores;

  // 尝试主源
  if (source.primary) {
    const result = await callApi(source.primary, "live");
    if (result.success) return result;
  }

  // 尝试备用源
  if (source.fallback) {
    const result = await callApi(source.fallback, "matches");
    if (result.success) return result;
  }

  return { success: false, error: "没有可用的实时比分数据源" };
}

/**
 * 获取积分榜
 */
export async function getStandings(): Promise<{
  success: boolean;
  data?: unknown;
  error?: string;
}> {
  const config = loadConfig();
  const source = config.data_sources.standings;

  if (source.primary) {
    const result = await callApi(source.primary, "standings");
    if (result.success) return result;
  }

  if (source.fallback) {
    const result = await callApi(source.fallback, "standings");
    if (result.success) return result;
  }

  return { success: false, error: "没有可用的积分榜数据源" };
}

/**
 * 获取比赛阵容
 */
export async function getLineups(matchId: string): Promise<{
  success: boolean;
  data?: unknown;
  error?: string;
}> {
  const config = loadConfig();
  const source = config.data_sources.lineups;

  if (source.primary) {
    const result = await callApi(source.primary, "lineups", { id: matchId });
    if (result.success) return result;
  }

  if (source.fallback) {
    const result = await callApi(source.fallback, "lineups", { id: matchId });
    if (result.success) return result;
  }

  return { success: false, error: "没有可用的阵容数据源" };
}

/**
 * 获取赔率
 */
export async function getOdds(matchId?: string): Promise<{
  success: boolean;
  data?: unknown;
  error?: string;
}> {
  const config = loadConfig();
  const source = config.data_sources.odds;

  const params = matchId ? { id: matchId } : undefined;

  if (source.primary) {
    const result = await callApi(source.primary, "odds", params);
    if (result.success) return result;
  }

  if (source.fallback) {
    const result = await callApi(source.fallback, "odds", params);
    if (result.success) return result;
  }

  return { success: false, error: "没有可用的赔率数据源" };
}

/**
 * 列出所有已启用的 API
 */
export function listEnabledApis(): Array<{
  name: string;
  description: string;
  free_tier: boolean;
}> {
  const config = loadConfig();
  return Object.entries(config.apis)
    .filter(([, api]) => api.enabled)
    .map(([key, api]) => ({
      name: `${key} (${api.name})`,
      description: api.description,
      free_tier: api.free_tier,
    }));
}

/**
 * 获取 API 配置状态报告
 */
export function getApiStatus(): {
  total: number;
  enabled: number;
  configured: number;
  apis: Array<{
    id: string;
    name: string;
    enabled: boolean;
    has_key: boolean;
    free: boolean;
  }>;
} {
  const config = loadConfig();
  const apis = Object.entries(config.apis).map(([id, api]) => ({
    id,
    name: api.name,
    enabled: api.enabled,
    has_key: api.api_key !== "YOUR_API_KEY_HERE" && !!api.api_key,
    free: api.free_tier,
  }));

  return {
    total: apis.length,
    enabled: apis.filter((a) => a.enabled).length,
    configured: apis.filter((a) => a.has_key).length,
    apis,
  };
}
