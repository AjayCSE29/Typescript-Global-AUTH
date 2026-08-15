export interface RequestLike {
  ip?: string;
  socket?: { remoteAddress: string | undefined };
  headers?: Record<string, string | string[] | undefined>;
}

export const getClientIp = (request: RequestLike, trustProxyHeaders = false): string | null => {
  if (trustProxyHeaders) {
    const forwarded = request.headers?.["x-forwarded-for"];
    const value = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    if (value) return value.split(",")[0]?.trim() || null;
  }
  return request.ip ?? request.socket?.remoteAddress ?? null;
};
