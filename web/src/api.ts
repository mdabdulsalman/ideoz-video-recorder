export class ApiError extends Error {
  status: number; code?: string
  constructor(status: number, message: string, code?: string) { super(message); this.status = status; this.code = code }
}
export async function api<T = any>(method: string, url: string, body?: unknown, init: RequestInit = {}): Promise<T> {
  const binary = body instanceof Blob
  let res: Response
  try {
    res = await fetch(url, {
      method, ...init, credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'Content-Type': binary ? 'application/octet-stream' : 'application/json' },
      body: body === undefined ? undefined : binary ? body : JSON.stringify(body),
    })
  } catch (e) { throw new ApiError(0, 'Cannot reach Ideoz. Check that it is still running.', 'offline') }
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null
  if (!res.ok) throw new ApiError(res.status, data?.error ?? 'Something went wrong. Try again.', data?.code)
  return data as T
}
export const message = (e: unknown) => e instanceof Error ? e.message : String(e)
