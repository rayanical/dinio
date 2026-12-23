import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEMO_EMAIL = 'demo@minuteeats.app';
const DEMO_NAME = 'UMass Demo Student';

function getDemoPassword(): string {
    const seed = process.env.BETTER_AUTH_SECRET || 'minuteeats-demo-seed-secret';
    return `Demo_${createHash('sha256').update(seed).digest('hex').slice(0, 24)}!`;
}

function getBackendBaseUrl(): string {
    const configured =
        process.env.BACKEND_URL ||
        process.env.NEXT_PUBLIC_BACKEND_URL ||
        'http://127.0.0.1:8000';
    return configured.replace(/\/api\/chat\/?$/, '').replace(/\/+$/, '');
}

async function ensureDemoProfileAndSampleLog(userId: string): Promise<void> {
    const base = getBackendBaseUrl();
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Authenticated-User-Id': userId,
    };
    if (process.env.INTERNAL_API_SECRET) {
        headers['X-Internal-Secret'] = process.env.INTERNAL_API_SECRET;
    }

    const existingProfile = await fetch(`${base}/api/users/profile/${userId}`, {
        headers,
        cache: 'no-store',
    });

    if (existingProfile.status === 404) {
        await fetch(`${base}/api/users/profile`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
                user_id: userId,
                email: DEMO_EMAIL,
                diets: [],
                allergies: [],
                goal: 'Gain Muscle / Weight',
                dislikes: '',
                liked_cuisines: ['Mediterranean', 'East Asian'],
            }),
        });
    }

    const summaryRes = await fetch(`${base}/api/users/${userId}/daily-summary`, {
        headers,
        cache: 'no-store',
    });
    if (summaryRes.ok) {
        const summary = (await summaryRes.json()) as { history?: unknown[] };
        if (!summary.history || summary.history.length === 0) {
            await fetch(`${base}/api/users/${userId}/log-food`, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    item_name: 'Scrambled Eggs & Whole Wheat Toast',
                    meal_type: 'breakfast',
                    calories: 420,
                    protein: 28,
                    carbs: 34,
                    fat: 18,
                }),
            });
        }
    }
}

export async function POST() {
    const password = getDemoPassword();

    try {
        let authResponse = await auth.api.signInEmail({
            body: { email: DEMO_EMAIL, password },
            asResponse: true,
        });

        if (!authResponse.ok) {
            authResponse = await auth.api.signUpEmail({
                body: { email: DEMO_EMAIL, password, name: DEMO_NAME },
                asResponse: true,
            });
        }

        if (!authResponse.ok) {
            return NextResponse.json(
                { detail: 'Demo account is temporarily unavailable.' },
                { status: 500 },
            );
        }

        const payload = (await authResponse.json()) as { user?: { id?: string } };
        const userId = payload.user?.id;
        if (userId) {
            await ensureDemoProfileAndSampleLog(userId).catch(() => {});
        }

        const res = NextResponse.json({ status: 'ok', demo: true });
        const setCookie = authResponse.headers.getSetCookie?.() || [];
        for (const cookie of setCookie) {
            res.headers.append('set-cookie', cookie);
        }
        return res;
    } catch (err) {
        const message = err instanceof Error ? err.message : 'Demo login failed';
        return NextResponse.json({ detail: message }, { status: 500 });
    }
}
