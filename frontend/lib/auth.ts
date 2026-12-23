import { betterAuth } from 'better-auth';
import { nextCookies } from 'better-auth/next-js';
import { Pool } from 'pg';

declare global {
    var __minuteEatsAuthPool: Pool | undefined;
}

function getPool(): Pool {
    if (!globalThis.__minuteEatsAuthPool) {
        const connectionString = process.env.DATABASE_URL;
        globalThis.__minuteEatsAuthPool = new Pool({
            connectionString,
            // Small pool size per serverless container; Neon PgBouncer handles fan-out.
            max: 3,
            idleTimeoutMillis: 10_000,
            connectionTimeoutMillis: 10_000,
            ssl: connectionString && !connectionString.includes('localhost') && !connectionString.includes('127.0.0.1')
                ? { rejectUnauthorized: false }
                : undefined,
        });
    }
    return globalThis.__minuteEatsAuthPool;
}

export function isGoogleAuthConfigured(): boolean {
    return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

const googleSocialProvider = isGoogleAuthConfigured()
    ? {
          google: {
              clientId: process.env.GOOGLE_CLIENT_ID!,
              clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
          },
      }
    : undefined;

const baseURL =
    process.env.BETTER_AUTH_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
        ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
        : process.env.VERCEL_URL
          ? `https://${process.env.VERCEL_URL}`
          : 'http://localhost:3000');

export const auth = betterAuth({
    appName: 'MinuteEats',
    baseURL,
    secret: process.env.BETTER_AUTH_SECRET || 'dev-only-better-auth-secret-replace-in-production-32chars',
    database: getPool(),
    user: { modelName: 'auth_user' },
    session: { modelName: 'auth_session' },
    account: { modelName: 'auth_account' },
    verification: { modelName: 'auth_verification' },
    emailAndPassword: {
        enabled: true,
        minPasswordLength: 8,
    },
    socialProviders: googleSocialProvider,
    trustedOrigins: [
        baseURL,
        'http://localhost:3000',
        'http://127.0.0.1:3000',
        ...(process.env.VERCEL_URL ? [`https://${process.env.VERCEL_URL}`] : []),
    ],
    plugins: [nextCookies()],
});

export async function getServerSession(headers: Headers) {
    const cookieHeader = headers.get('cookie') || '';
    if (!cookieHeader.includes('better-auth.session_token')) {
        return null;
    }
    try {
        return await auth.api.getSession({ headers });
    } catch {
        return null;
    }
}
