'use client';

import { Loader2 } from 'lucide-react';
import { BRAND } from '@/lib/brand';
import { BrandMark } from '@/components/brand-mark';

interface PageLoaderProps {
    label?: string;
}

export function PageLoader({ label = 'Loading...' }: PageLoaderProps) {
    return (
        <main className="min-h-dvh flex flex-col items-center justify-center bg-stone-50 px-6 text-center">
            <BrandMark size="lg" className="mb-4 shadow-xs" />
            <p className="text-base font-semibold text-stone-900">{BRAND.name}</p>
            <div className="mt-3 flex items-center gap-2 text-sm text-stone-600">
                <Loader2 className="w-4 h-4 animate-spin text-[#881C1C]" />
                <span>{label}</span>
            </div>
        </main>
    );
}
