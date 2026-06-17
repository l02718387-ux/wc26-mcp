/**
 * WC26-MCP 外部 API 工具注册模块
 * 将 api-client 的功能注册为 MCP 工具
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  callApi,
  getLiveScores,
  getStandings,
  getLineups,
  getOdds,
  listEnabledApis,
  getApiStatus,
} from "./api-client.js";

function json(data: unknown): { content: Array<{ type: "text"; text: string }> } {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

/**
 * 注册所有外部 API 相关的 MCP 工具
 */
export function registerApiTools(server: McpServer): void {
  // ── Tool: api_status ──────────────────────────────────────────────
  server.registerTool("api_status", {
    annotations: { readOnlyHint: true },
    title: "API 状态",
    description:
      "查看所有已配置的外部 API 状态：是否启用、是否已配置 API Key、免费/付费等",
    inputSchema: z.object({}),
  }, async () => {
    return json(getApiStatus());
  });

  // ── Tool: api_call ────────────────────────────────────────────────
  server.registerTool("api_call", {
    annotations: { readOnlyHint: true },
    title: "调用外部 API",
    description:
      "直接调用配置文件中定义的外部 API。需要先确保该 API 已启用且配置了正确的 API Key。",
    inputSchema: z.object({
      api_name: z
        .string()
        .describe("API 名称，如 'football-data', 'api-football'"),
      endpoint: z
        .string()
        .describe("端点名称，如 'matches', 'standings', 'live'"),
      params: z
        .record(z.string())
        .optional()
        .describe("请求参数，如 { id: '123', season: '2026' }"),
      force_refresh: z
        .boolean()
        .optional()
        .describe("是否强制刷新缓存"),
    }),
  }, async (args) => {
    const result = await callApi(args.api_name, args.endpoint, args.params, {
      forceRefresh: args.force_refresh,
    });
    return json(result);
  });

  // ── Tool: get_live_scores ─────────────────────────────────────────
  server.registerTool("get_live_scores", {
    annotations: { readOnlyHint: true },
    title: "获取实时比分",
    description:
      "从配置的外部 API 获取实时比分数据。自动按配置的主备源顺序尝试。",
    inputSchema: z.object({}),
  }, async () => {
    const result = await getLiveScores();
    return json(result);
  });

  // ── Tool: get_live_standings ──────────────────────────────────────
  server.registerTool("get_live_standings", {
    annotations: { readOnlyHint: true },
    title: "获取实时积分榜",
    description:
      "从配置的外部 API 获取最新的小组积分榜。自动按配置的主备源顺序尝试。",
    inputSchema: z.object({}),
  }, async () => {
    const result = await getStandings();
    return json(result);
  });

  // ── Tool: get_match_lineups ───────────────────────────────────────
  server.registerTool("get_match_lineups", {
    annotations: { readOnlyHint: true },
    title: "获取比赛阵容",
    description:
      "从配置的外部 API 获取指定比赛的阵容信息。需要提供比赛 ID。",
    inputSchema: z.object({
      match_id: z
        .string()
        .describe("比赛 ID，可从 get_live_scores 或 get_matches 获取"),
    }),
  }, async (args) => {
    const result = await getLineups(args.match_id);
    return json(result);
  });

  // ── Tool: get_match_odds ──────────────────────────────────────────
  server.registerTool("get_match_odds", {
    annotations: { readOnlyHint: true },
    title: "获取实时赔率",
    description:
      "从配置的外部 API 获取指定比赛的实时赔率。如不指定比赛 ID，则获取热门比赛赔率。",
    inputSchema: z.object({
      match_id: z
        .string()
        .optional()
        .describe("比赛 ID（可选）"),
    }),
  }, async (args) => {
    const result = await getOdds(args.match_id);
    return json(result);
  });

  // ── Tool: list_enabled_apis ───────────────────────────────────────
  server.registerTool("list_enabled_apis", {
    annotations: { readOnlyHint: true },
    title: "列出已启用的 API",
    description: "查看当前已启用的外部 API 列表",
    inputSchema: z.object({}),
  }, async () => {
    return json(listEnabledApis());
  });
}
