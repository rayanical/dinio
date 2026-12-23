'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
    Apple,
    Calendar,
    CheckCircle2,
    ChevronRight,
    Heart,
    Leaf,
    Loader2,
    MessageSquare,
    Target,
    TrendingUp,
    UtensilsCrossed,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { authClient } from '@/lib/auth-client';
import { backendApiUrl, type MenuStatsDTO } from '@/lib/api';
import { BRAND } from '@/lib/brand';
import { BrandMark } from '@/components/brand-mark';

const FEATURES = [
    {
        icon: UtensilsCrossed,
        title: 'Dietary Filters',
        description:
            'Save vegan, vegetarian, halal, kosher, and allergy preferences once so every suggestion respects them.',
    },
    {
        icon: Target,
        title: 'Nutrition Targets',
        description:
            'Set weight loss, maintenance, or muscle-gain goals with custom daily calorie and protein targets.',
    },
    {
        icon: Calendar,
        title: 'Smart Meal Builder',
        description:
            'Generate high-protein, balanced, low-carb, or single-hall plates tailored to your remaining daily budget.',
    },
    {
        icon: TrendingUp,
        title: 'Daily Food Log',
        description:
            'Search UMass dining hall dishes or log custom meals and watch your daily progress update live.',
    },
    {
        icon: MessageSquare,
        title: 'Menu Chat',
        description:
            'Ask questions like "What is high in protein at Worcester for dinner?" and get grounded, streamed answers.',
    },
    {
        icon: Heart,
        title: 'Gap Tracking',
        description:
            'See remaining calories and protein at a glance so you know what to grab before dining halls close.',
    },
] as const;

const BENEFITS = [
    'Search Berkshire, Worcester, Franklin, and Hampshire menus in one place',
    'Filter out allergens and match dietary preferences without guessing',
    'Hit daily calorie and protein goals without manual spreadsheet math',
    'Menus refresh automatically every four hours from UMass Dining',
] as const;

export default function LandingPage() {
    const router = useRouter();
    const [stats, setStats] = useState<MenuStatsDTO | null>(null);
    const [demoLoading, setDemoLoading] = useState(false);

    useEffect(() => {
        let cancelled = false;
        fetch(backendApiUrl('food/stats'))
            .then((r) => (r.ok ? r.json() : null))
            .then((data: MenuStatsDTO | null) => {
                if (!cancelled && data && data.total_items > 0) {
                    setStats(data);
                }
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, []);

    const scrollToSection = (sectionId: string) => {
        document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' });
    };

    const handleTryDemo = async () => {
        setDemoLoading(true);
        try {
            const res = await fetch('/api/auth/demo', { method: 'POST' });
            if (res.ok) {
                await authClient.getSession({ fetchOptions: { cache: 'no-store' } });
                authClient.$store.notify('$sessionSignal');
                router.push('/chat');
                return;
            }
            router.push('/login');
        } catch {
            router.push('/login');
        } finally {
            setDemoLoading(false);
        }
    };

    return (
        <div className="min-h-dvh bg-stone-50 text-stone-900">
            <nav className="border-b border-stone-200 bg-white/90 backdrop-blur-xs sticky top-0 z-50">
                <div className="max-w-6xl mx-auto px-4 sm:px-6">
                    <div className="flex justify-between items-center h-16 gap-3">
                        <Link href="/" className="flex items-center gap-2.5 shrink-0">
                            <BrandMark size="md" />
                            <span className="text-lg font-bold tracking-tight text-stone-900">
                                {BRAND.name}
                            </span>
                        </Link>

                        <div className="flex items-center gap-1 sm:gap-2">
                            <Button
                                variant="ghost"
                                className="hidden sm:inline-flex text-stone-700 hover:text-[#881C1C]"
                                onClick={() => scrollToSection('features')}
                            >
                                Features
                            </Button>
                            <Button
                                variant="ghost"
                                className="hidden sm:inline-flex text-stone-700 hover:text-[#881C1C]"
                                onClick={() => router.push('/search')}
                            >
                                Browse Menus
                            </Button>
                            <Button
                                className="bg-[#881C1C] hover:bg-[#6f1616] text-white h-10 px-4"
                                onClick={() => router.push('/login')}
                            >
                                Get Started
                            </Button>
                        </div>
                    </div>
                </div>
            </nav>

            <section id="about" className="bg-gradient-to-b from-white to-stone-50">
                <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 sm:py-20 lg:py-24">
                    <div className="grid lg:grid-cols-2 gap-10 lg:gap-14 items-center">
                        <div className="space-y-6">
                            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight text-stone-900 leading-[1.08] text-balance">
                                Your Personal <span className="text-[#881C1C]">Dining Companion</span> at UMass
                            </h1>
                            <p className="text-base sm:text-lg text-stone-600 leading-relaxed max-w-xl">
                                Navigate UMass Amherst dining halls effortlessly. Save your dietary preferences, set daily nutrition targets, chat with refreshed menus, and build plates that fit your goals.
                            </p>
                            <div className="flex flex-col sm:flex-row gap-3">
                                <Button
                                    size="lg"
                                    className="bg-[#881C1C] hover:bg-[#6f1616] text-white h-12 px-7 text-base"
                                    onClick={() => router.push('/login')}
                                >
                                    Start Your Journey
                                    <ChevronRight className="w-5 h-5" />
                                </Button>
                                <Button
                                    size="lg"
                                    variant="outline"
                                    className="border-stone-300 text-stone-800 hover:bg-stone-100 h-12 px-7 text-base"
                                    onClick={handleTryDemo}
                                    disabled={demoLoading}
                                >
                                    {demoLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                                    Try Live Demo
                                </Button>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-8 gap-y-3 pt-2 text-stone-600">
                                <div>
                                    <div className="text-2xl font-bold text-[#881C1C] tabular-nums">
                                        {stats ? Object.keys(stats.halls).length : 4}
                                    </div>
                                    <div className="text-xs font-medium uppercase tracking-wide text-stone-500">
                                        UMass Dining Halls
                                    </div>
                                </div>
                                <div className="h-9 w-px bg-stone-200" />
                                <div>
                                    <div className="text-2xl font-bold text-[#881C1C] tabular-nums">
                                        {stats ? stats.total_items : 'Every 4h'}
                                    </div>
                                    <div className="text-xs font-medium uppercase tracking-wide text-stone-500">
                                        {stats ? `Live Dishes (${stats.last_updated})` : 'Menu Refresh'}
                                    </div>
                                </div>
                                <div className="h-9 w-px bg-stone-200 hidden sm:block" />
                                <div className="hidden sm:block">
                                    <div className="text-2xl font-bold text-[#881C1C] tabular-nums">Hybrid RAG</div>
                                    <div className="text-xs font-medium uppercase tracking-wide text-stone-500">
                                        SQL + pgvector
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="w-full max-w-md mx-auto lg:ml-auto">
                            <div className="rounded-2xl overflow-hidden border border-stone-200 bg-white shadow-sm">
                                <div className="bg-[#881C1C] text-white px-5 py-4">
                                    <div className="flex items-center gap-2.5">
                                        <MessageSquare className="w-5 h-5 shrink-0" />
                                        <h2 className="text-lg font-semibold">Chat with {BRAND.name}</h2>
                                    </div>
                                    <p className="text-red-100 text-sm mt-0.5">
                                        Illustrative preview of menu recommendations
                                    </p>
                                </div>

                                <div className="p-5 space-y-4">
                                    <div className="bg-stone-100 rounded-xl p-3.5">
                                        <p className="text-xs font-medium text-stone-500">You</p>
                                        <p className="text-sm font-medium text-stone-900 mt-0.5">
                                            What are the highest-protein dishes on campus today?
                                        </p>
                                    </div>

                                    <div className="bg-red-50/70 border border-red-200/80 rounded-xl p-3.5 space-y-3">
                                        <p className="text-xs font-semibold text-[#881C1C]">{BRAND.name}</p>
                                        {stats && stats.sample_items.length > 0 ? (
                                            <div className="space-y-2">
                                                {stats.sample_items.slice(0, 3).map((dish) => (
                                                    <div
                                                        key={dish.id}
                                                        className="bg-white border border-stone-200 rounded-lg px-3 py-2 flex items-center justify-between gap-2"
                                                    >
                                                        <div className="min-w-0">
                                                            <p className="text-xs font-semibold text-stone-900 truncate">
                                                                {dish.item}
                                                            </p>
                                                            <p className="text-[11px] text-stone-500 truncate">
                                                                {dish.dining_hall}
                                                                {dish.station ? ` · ${dish.station}` : ''}
                                                            </p>
                                                        </div>
                                                        <div className="text-right text-[11px] text-stone-700 shrink-0 tabular-nums">
                                                            <span className="font-semibold text-[#881C1C]">
                                                                {dish.protein_g !== null ? Math.round(dish.protein_g) : 0}g
                                                            </span>{' '}
                                                            pro · {dish.calories !== null ? Math.round(dish.calories) : '—'} kcal
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        ) : (
                                            <>
                                                <p className="text-sm text-stone-800 leading-relaxed">
                                                    Based on today&apos;s menus, try the Tofu Scramble at Worcester (28g protein) or the Black Bean Burger at Franklin (24g protein).
                                                </p>
                                                <div className="flex flex-wrap gap-2">
                                                    <span className="inline-flex items-center text-xs font-medium bg-white border border-stone-200 text-stone-700 rounded-full px-2.5 py-1">
                                                        <Apple className="w-3 h-3 mr-1 text-[#881C1C]" />
                                                        28g protein
                                                    </span>
                                                    <span className="inline-flex items-center text-xs font-medium bg-white border border-stone-200 text-stone-700 rounded-full px-2.5 py-1">
                                                        <Leaf className="w-3 h-3 mr-1 text-emerald-700" />
                                                        Plant Based
                                                    </span>
                                                </div>
                                            </>
                                        )}
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </section>

            <section id="features" className="py-16 sm:py-20 bg-white border-y border-stone-200">
                <div className="max-w-6xl mx-auto px-4 sm:px-6">
                    <div className="max-w-2xl mb-12 space-y-3">
                        <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-stone-900">
                            Built for everyday campus dining
                        </h2>
                        <p className="text-base sm:text-lg text-stone-600">
                            Everything you need to find meals across UMass dining halls and stay on top of your nutrition.
                        </p>
                    </div>

                    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
                        {FEATURES.map((feature) => {
                            const Icon = feature.icon;
                            return (
                                <div
                                    key={feature.title}
                                    className="rounded-xl border border-stone-200 bg-stone-50/50 p-6 space-y-3"
                                >
                                    <div className="w-10 h-10 bg-red-50 text-[#881C1C] rounded-lg flex items-center justify-center">
                                        <Icon className="w-5 h-5" />
                                    </div>
                                    <h3 className="text-lg font-semibold text-stone-900">{feature.title}</h3>
                                    <p className="text-sm text-stone-600 leading-relaxed">{feature.description}</p>
                                </div>
                            );
                        })}
                    </div>
                </div>
            </section>

            <section className="py-16 sm:py-20 bg-[#881C1C] text-white">
                <div className="max-w-4xl mx-auto px-4 sm:px-6">
                    <div className="space-y-6">
                        <h2 className="text-3xl sm:text-4xl font-bold tracking-tight">
                            Less scrolling menus, better meals
                        </h2>
                        <p className="text-base sm:text-lg text-red-100 max-w-2xl">
                            Menus are scraped snapshots from UMass Dining—always check posted allergen labels in the dining hall for severe allergies.
                        </p>
                        <ul className="grid sm:grid-cols-2 gap-4 pt-2">
                            {BENEFITS.map((benefit) => (
                                <li key={benefit} className="flex items-start gap-3">
                                    <CheckCircle2 className="w-5 h-5 text-red-200 shrink-0 mt-0.5" />
                                    <span className="text-sm sm:text-base text-red-50">{benefit}</span>
                                </li>
                            ))}
                        </ul>
                    </div>
                </div>
            </section>

            <section className="py-16 sm:py-20 bg-white">
                <div className="max-w-3xl mx-auto px-4 sm:px-6 text-center space-y-6">
                    <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-stone-900">
                        Ready to simplify UMass dining?
                    </h2>
                    <p className="text-base sm:text-lg text-stone-600">
                        Create an account in seconds or browse today&apos;s dining hall menus right away.
                    </p>
                    <div className="flex flex-col sm:flex-row gap-3 justify-center pt-2">
                        <Button
                            size="lg"
                            className="bg-[#881C1C] hover:bg-[#6f1616] text-white h-12 px-7 text-base"
                            onClick={() => router.push('/login')}
                        >
                            Join Today
                            <ChevronRight className="w-5 h-5" />
                        </Button>
                        <Button
                            size="lg"
                            variant="outline"
                            className="border-stone-300 text-stone-800 hover:bg-stone-100 h-12 px-7 text-base"
                            onClick={() => router.push('/search')}
                        >
                            Explore Menus
                        </Button>
                    </div>
                </div>
            </section>

            <footer className="border-t border-stone-200 bg-stone-50">
                <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-sm text-stone-600">
                    <div className="flex items-center gap-2">
                        <BrandMark size="sm" />
                        <span className="font-semibold text-stone-900">{BRAND.name}</span>
                    </div>
                    <p className="text-center sm:text-right">
                        Personal AI nutrition assistant for UMass Amherst dining halls.
                    </p>
                </div>
            </footer>
        </div>
    );
}
