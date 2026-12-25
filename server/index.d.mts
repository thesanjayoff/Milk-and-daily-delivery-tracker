import type http from 'node:http';

export function createSyncServer(options?: {
  dbPath?: string;
  authRateLimit?: number;
  inviteRateLimit?: number;
  linkRateLimit?: number;
}): {
  server: http.Server;
  store: { close(): void };
};
