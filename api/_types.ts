/** Shared structural types for AELOKIA serverless functions. */
export interface Req {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}
export interface Res {
  status(code: number): Res;
  setHeader(key: string, value: string): Res;
  json(data: unknown): void;
  end(data?: string): void;
}
