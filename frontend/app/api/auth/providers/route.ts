import { NextResponse } from 'next/server';
import { isGoogleAuthConfigured } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
    return NextResponse.json({
        google: isGoogleAuthConfigured(),
        emailPassword: true,
    });
}
