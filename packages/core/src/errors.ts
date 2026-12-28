export const ERROR_STATUS = {
  invalid_request: 400,
  unsupported_parameter: 400,
  provider_rejected_request: 400,
  invalid_api_key: 401,
  model_not_allowed: 403,
  model_not_found: 404,
  no_provider_account: 409,
  rate_limited: 429,
  budget_exceeded: 429,
  provider_rate_limited: 429,
  provider_quota: 429,
  provider_auth: 502,
  provider_billing: 502,
  invalid_provider_response: 502,
  provider_unavailable: 503,
  provider_timeout: 504,
  internal_error: 500,
} as const;
export type ErrorCode = keyof typeof ERROR_STATUS;

export interface ErrorDetails {
  param?: string | null;
  provider?: string;
  upstreamStatus?: number;
  upstreamRequestId?: string | null;
  retryAfter?: string | null;
}

export class GatewayError extends Error {
  readonly status: number;
  constructor(readonly code: ErrorCode, message: string, readonly details: ErrorDetails = {}) {
    super(message);
    this.name = "GatewayError";
    this.status = ERROR_STATUS[code];
  }
  get type(): string {
    if (this.code === "internal_error") return "server_error";
    if (this.code.startsWith("provider_") || this.code === "invalid_provider_response") return "provider_error";
    if (this.code === "invalid_api_key") return "authentication_error";
    if (this.code === "rate_limited" || this.code === "budget_exceeded") return "rate_limit_error";
    return "invalid_request_error";
  }
  toBody(requestId?: string) {
    return {
      error: {
        message: this.message,
        type: this.type,
        code: this.code,
        param: this.details.param ?? null,
        routedock: {
          provider: this.details.provider ?? null,
          upstream_status: this.details.upstreamStatus ?? null,
          request_id: requestId ?? null,
        },
      },
    };
  }
}

export function unsupported(param: string, message: string, provider?: string): GatewayError {
  return new GatewayError("unsupported_parameter", message, { param, ...(provider ? { provider } : {}) });
}
