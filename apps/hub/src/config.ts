import { DEFAULT_USER_AGENT } from '@blip/shared';
import { z } from 'zod';

const EnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default('0.0.0.0'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  ALLOWED_ORIGINS: z
    .string()
    .default('http://localhost:3000,http://127.0.0.1:3000'),
  DEMO_MODE: z
    .string()
    .optional()
    .transform((v) => v === 'true' || v === '1'),
  ACTIVE_POLL_INTERVAL_MS: z.coerce.number().int().min(2000).max(60000).default(8000),
  IDLE_POLL_INTERVAL_MS: z.coerce.number().int().min(10000).max(300000).default(60000),
  MAX_CLIENTS: z.coerce.number().int().min(1).max(10000).default(1500),
  MAX_CLIENTS_PER_IP: z.coerce.number().int().min(1).max(5000).default(20),
  MAX_CONN_RATE_PER_IP_MIN: z.coerce.number().int().min(5).max(10000).default(60),
  MAX_WS_PAYLOAD_BYTES: z.coerce.number().int().min(256).max(65536).default(4096),
  MAX_WS_BUFFERED_BYTES: z.coerce.number().int().min(16384).max(4194304).default(262144),
  REDIS_URL: z.string().optional().default(''),
  OPENSKY_CLIENT_ID: z.string().optional().default(''),
  OPENSKY_CLIENT_SECRET: z.string().optional().default(''),
  ENABLE_MULTI_SOURCE_FUSION: z
    .string()
    .optional()
    .transform((v) => (v === undefined ? true : v === 'true' || v === '1')),
  USER_AGENT: z.string().default(DEFAULT_USER_AGENT),
});

export interface HubConfig {
  readonly port: number;
  readonly host: string;
  readonly nodeEnv: 'development' | 'test' | 'production';
  readonly logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  readonly allowedOrigins: string[];
  readonly demoMode: boolean;
  readonly activePollIntervalMs: number;
  readonly idlePollIntervalMs: number;
  readonly maxClients: number;
  readonly maxClientsPerIp: number;
  readonly maxConnRatePerIpMin: number;
  readonly maxWsPayloadBytes: number;
  readonly maxWsBufferedBytes: number;
  readonly redisUrl: string;
  readonly openskyClientId: string;
  readonly openskyClientSecret: string;
  readonly enableMultiSourceFusion: boolean;
  readonly userAgent: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): HubConfig {
  const parsed = EnvSchema.parse(env);
  const allowedOrigins = parsed.ALLOWED_ORIGINS.split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0);

  return {
    port: parsed.PORT,
    host: parsed.HOST,
    nodeEnv: parsed.NODE_ENV,
    logLevel: parsed.LOG_LEVEL,
    allowedOrigins,
    demoMode: parsed.DEMO_MODE,
    activePollIntervalMs: parsed.ACTIVE_POLL_INTERVAL_MS,
    idlePollIntervalMs: parsed.IDLE_POLL_INTERVAL_MS,
    maxClients: parsed.MAX_CLIENTS,
    maxClientsPerIp: parsed.MAX_CLIENTS_PER_IP,
    maxConnRatePerIpMin: parsed.MAX_CONN_RATE_PER_IP_MIN,
    maxWsPayloadBytes: parsed.MAX_WS_PAYLOAD_BYTES,
    maxWsBufferedBytes: parsed.MAX_WS_BUFFERED_BYTES,
    redisUrl: parsed.REDIS_URL.trim(),
    openskyClientId: parsed.OPENSKY_CLIENT_ID.trim(),
    openskyClientSecret: parsed.OPENSKY_CLIENT_SECRET.trim(),
    enableMultiSourceFusion: parsed.ENABLE_MULTI_SOURCE_FUSION,
    userAgent: parsed.USER_AGENT,
  };
}
