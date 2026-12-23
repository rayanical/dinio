import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function getBackendBaseUrl(): string {
    const configured =
        process.env.BACKEND_URL ||
        process.env.NEXT_PUBLIC_BACKEND_URL ||
        'http://127.0.0.1:8000';
    // Strip trailing /api/chat or trailing slashes so base URL is always the root origin.
    return configured.replace(/\/api\/chat\/?$/, '').replace(/\/+$/, '');
}

const PUBLIC_PATH_PREFIXES = ['food/', 'health'];

function isPublicBackendPath(joinedPath: string): boolean {
    return PUBLIC_PATH_PREFIXES.some(
        (prefix) => joinedPath === prefix.replace(/\/$/, '') || joinedPath.startsWith(prefix),
    );
}

async function handleProxy(
    req: NextRequest,
    context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
    const { path } = await context.params;
    const joinedPath = path.join('/');
    const search = req.nextUrl.search;
    const targetUrl = `${getBackendBaseUrl()}/api/${joinedPath}${search}`;

    const isPublic = isPublicBackendPath(joinedPath);
    let sessionUserId: string | null = null;

    if (!isPublic) {
        const session = await getServerSession(req.headers);
        if (!session?.user?.id) {
            return NextResponse.json({ detail: 'Authentication required' }, { status: 401 });
        }
        sessionUserId = session.user.id;

        // Enforce path-level ownership on /users/{user_id}/... and /users/profile/{user_id}.
        if (path[0] === 'users' && path[1] === 'profile' && path[2] && path[2] !== sessionUserId) {
            return NextResponse.json({ detail: 'Forbidden' }, { status: 403 });
        }
        if (path[0] === 'users' && path[1] && path[1] !== 'profile' && path[1] !== sessionUserId) {
            return NextResponse.json({ detail: 'Forbidden' }, { status: 403 });
        }
    } else if (joinedPath === 'food/best-hall') {
        // Optional personalization for Best Hall ranking without requiring login.
        const session = await getServerSession(req.headers);
        if (session?.user?.id) {
            sessionUserId = session.user.id;
        }
    }

    const headers = new Headers();
    const contentType = req.headers.get('content-type');
    if (contentType) {
        headers.set('content-type', contentType);
    }
    if (process.env.INTERNAL_API_SECRET) {
        headers.set('x-internal-secret', process.env.INTERNAL_API_SECRET);
    }
    if (sessionUserId) {
        headers.set('x-authenticated-user-id', sessionUserId);
    }

    let body: string | undefined;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        const rawBody = await req.text();
        if (rawBody && sessionUserId && contentType?.includes('application/json')) {
            try {
                const parsed = JSON.parse(rawBody) as Record<string, unknown>;
                if ('user_id' in parsed && parsed.user_id !== sessionUserId) {
                    return NextResponse.json({ detail: 'Forbidden' }, { status: 403 });
                }
            } catch {
                return NextResponse.json({ detail: 'Invalid JSON payload' }, { status: 400 });
            }
        }
        body = rawBody || undefined;
    }

    try {
        const upstream = await fetch(targetUrl, {
            method: req.method,
            headers,
            body,
            cache: 'no-store',
        });

        const responseHeaders = new Headers();
        const upstreamContentType = upstream.headers.get('content-type');
        if (upstreamContentType) {
            responseHeaders.set('content-type', upstreamContentType);
        }

        return new Response(upstream.body, {
            status: upstream.status,
            headers: responseHeaders,
        });
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Backend unavailable';
        return NextResponse.json(
            { detail: `Could not reach backend API: ${message}` },
            { status: 502 },
        );
    }
}

export const GET = handleProxy;
export const POST = handleProxy;
export const PATCH = handleProxy;
export const PUT = handleProxy;
export const DELETE = handleProxy;
