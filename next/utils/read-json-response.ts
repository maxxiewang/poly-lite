export type JsonResponseResult<T> = {
  payload: T
  error: string | null
}

export async function readJsonResponse<T>(
  response: Response,
  label: string,
  fallback: T,
): Promise<JsonResponseResult<T>> {
  const body = await response.text()
  if (!body.trim()) {
    return {
      payload: fallback,
      error: `${label}返回空响应（HTTP ${response.status}）`,
    }
  }

  try {
    return {
      payload: JSON.parse(body) as T,
      error: null,
    }
  } catch {
    console.warn(`[focus-weather] ${label} returned non-JSON`, {
      status: response.status,
      contentType: response.headers.get('content-type'),
    })
    return {
      payload: fallback,
      error: `${label}暂时不可用（HTTP ${response.status}）`,
    }
  }
}
