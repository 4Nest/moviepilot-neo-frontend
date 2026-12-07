import api from '@/api'
import type { ApiResponse } from '@/api/types'

/** 个人 MCP API 密钥脱敏元数据。 */
export interface McpApiKeyItem {
  key_id: string
  name: string
  key_prefix: string
  created_at?: string | null
  expires_at?: string | null
  last_used_at?: string | null
  is_expired: boolean
}

/** 签发个人 MCP API 密钥时的一次性返回（包含仅展示一次的明文密钥）。 */
export interface CreatedMcpApiKey extends McpApiKeyItem {
  api_key: string
}

/** 签发个人 MCP API 密钥的请求载荷。 */
export interface CreateMcpApiKeyPayload {
  name: string
  expires_days?: number | null
}

/** 查询当前登录用户的个人 MCP API 密钥列表。 */
export async function listMcpApiKeys(signal?: AbortSignal): Promise<McpApiKeyItem[]> {
  const data = await api.get<McpApiKeyItem[], McpApiKeyItem[]>('mcp/keys', { signal })
  return Array.isArray(data) ? data : []
}

/** 为当前登录用户签发一把新的个人 MCP API 密钥。 */
export async function createMcpApiKey(
  payload: CreateMcpApiKeyPayload,
  signal?: AbortSignal,
): Promise<CreatedMcpApiKey> {
  return api.post<CreatedMcpApiKey, CreatedMcpApiKey>('mcp/keys', payload, { signal })
}

/** 吊销当前登录用户指定 key_id 的个人 MCP API 密钥。 */
export async function revokeMcpApiKey(keyId: string, signal?: AbortSignal): Promise<ApiResponse> {
  return api.delete<ApiResponse, ApiResponse>(`mcp/keys/${encodeURIComponent(keyId)}`, { signal })
}
