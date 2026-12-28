import type { ApiError } from "@routedock/contracts";

export class ApiFail extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly fields: Record<string, string> = {}) { super(message); }
}
export async function failure(res: Response): Promise<ApiFail> {
  const body = (await res.json().catch(() => null)) as ApiError | null;
  return new ApiFail(res.status, body?.error.code ?? "unknown", body?.error.message ?? `The server answered with an error (HTTP ${res.status}).`, body?.error.fields);
}
