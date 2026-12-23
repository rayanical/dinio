import { getServerSession } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function getChatEndpointUrl(): string {
    const raw =
        process.env.BACKEND_URL ||
        process.env.NEXT_PUBLIC_BACKEND_URL ||
        'http://127.0.0.1:8000';
    const base = raw.replace(/\/api\/chat\/?$/, '').replace(/\/+$/, '');
    return `${base}/api/chat`;
}

export async function POST(req: Request) {
    try {
        const session = await getServerSession(req.headers);
        if (!session?.user?.id) {
            return new Response('Authentication required. Please sign in again.', { status: 401 });
        }

        const body = (await req.json()) as {
            messages?: unknown[];
            prompt?: string;
            filters?: { dining_halls?: string[]; meals?: string[] };
            stream_events?: boolean;
        };

        const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            'X-Authenticated-User-Id': session.user.id,
        };
        if (process.env.INTERNAL_API_SECRET) {
            headers['X-Internal-Secret'] = process.env.INTERNAL_API_SECRET;
        }

        const streamEvents = Boolean(body.stream_events);
        let payload: Record<string, unknown>;
        if (Array.isArray(body.messages)) {
            payload = {
                messages: body.messages,
                user_id: session.user.id,
                filters: body.filters || null,
                stream_events: streamEvents,
            };
        } else if (typeof body.prompt === 'string' && body.prompt.trim()) {
            payload = {
                query: body.prompt.trim(),
                user_id: session.user.id,
                filters: body.filters || null,
                stream_events: streamEvents,
            };
        } else {
            return new Response('No prompt found', { status: 400 });
        }

        const response = await fetch(getChatEndpointUrl(), {
            method: 'POST',
            headers,
            body: JSON.stringify(payload),
            cache: 'no-store',
        });

        if (!response.ok) {
            const errorText = await response.text();
            return new Response(`Menu assistant error (${response.status}): ${errorText}`, {
                status: 502,
            });
        }

        if (!response.body) {
            return new Response('Menu assistant returned an empty response.', { status: 502 });
        }

        const contentType = streamEvents
            ? 'application/x-ndjson; charset=utf-8'
            : 'text/plain; charset=utf-8';

        return new Response(response.body, {
            headers: {
                'Content-Type': contentType,
                'Cache-Control': 'no-cache, no-transform',
                'X-Accel-Buffering': 'no',
            },
        });
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        return new Response(`Could not reach menu assistant: ${message}`, { status: 500 });
    }
}
