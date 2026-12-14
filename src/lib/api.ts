const API_BASE_URL = import.meta.env.VITE_API_BASE_URL?.replace(/\/+$/, '') ?? '';

export function apiUrl(path: string): string {
  return `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
}

export async function readApiJson<T>(response: Response): Promise<T> {
  const body = await response.text();
  let payload: unknown;

  try {
    payload = JSON.parse(body);
  } catch {
    throw new Error(
      `The API returned an empty or invalid response (HTTP ${response.status}). Check that VITE_API_BASE_URL points to a running backend.`
    );
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error(`The API returned an unexpected response (HTTP ${response.status}).`);
  }

  return payload as T;
}
