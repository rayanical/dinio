'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, Check, Loader2, Plus, Search } from 'lucide-react';
import { useSession } from '@/lib/auth-client';
import {
    backendApiUrl,
    getCurrentUmassMeal,
    getLocalDateString,
    type FilterOptionsDTO,
    type FoodItemDTO,
} from '@/lib/api';
import { BRAND } from '@/lib/brand';
import { BrandMark } from '@/components/brand-mark';
import { AppShell } from '@/components/app-shell';
import { Badge } from '@/components/ui/badge';

export default function SearchPage() {
    const { data: session } = useSession();

    const [options, setOptions] = useState<FilterOptionsDTO | null>(null);
    const [query, setQuery] = useState('');
    const [selectedHall, setSelectedHall] = useState('');
    const [selectedMeal, setSelectedMeal] = useState('');
    const [selectedDiet, setSelectedDiet] = useState('');
    const [minCal, setMinCal] = useState('');
    const [maxCal, setMaxCal] = useState('');

    const [results, setResults] = useState<FoodItemDTO[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [loggingId, setLoggingId] = useState<number | null>(null);
    const [loggedIds, setLoggedIds] = useState<Set<number>>(() => new Set());

    const handleQuickLog = async (item: FoodItemDTO) => {
        if (!session?.user?.id) return;
        setLoggingId(item.id);
        try {
            const res = await fetch(backendApiUrl(`users/${session.user.id}/log-food`), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    item_name: item.item,
                    meal_type: (selectedMeal || getCurrentUmassMeal()).toLowerCase(),
                    calories: item.calories ?? 0,
                    protein: item.protein_g ?? 0,
                    carbs: item.carbs_g ?? 0,
                    fat: item.fat_g ?? 0,
                    date: getLocalDateString(),
                }),
            });
            if (res.ok) {
                setLoggedIds((prev) => {
                    const next = new Set(prev);
                    next.add(item.id);
                    return next;
                });
            }
        } finally {
            setLoggingId(null);
        }
    };

    const runSearch = useCallback(
        async (overrides?: {
            q?: string;
            hall?: string;
            meal?: string;
            diet?: string;
            min?: string;
            max?: string;
        }) => {
            setLoading(true);
            setError(null);
            try {
                const params = new URLSearchParams();
                const q = overrides?.q ?? query;
                const hall = overrides?.hall ?? selectedHall;
                const meal = overrides?.meal ?? selectedMeal;
                const diet = overrides?.diet ?? selectedDiet;
                const min = overrides?.min ?? minCal;
                const max = overrides?.max ?? maxCal;

                if (q.trim()) params.append('q', q.trim());
                if (hall) params.append('dining_hall', hall);
                if (meal) params.append('meal', meal);
                if (diet) params.append('diets', diet);
                if (min) params.append('min_calories', min);
                if (max) params.append('max_calories', max);
                params.append('limit', '60');

                const res = await fetch(backendApiUrl(`food/search?${params.toString()}`));
                if (!res.ok) throw new Error(`Could not load menus (${res.status})`);
                const data = await res.json();
                setResults(Array.isArray(data) ? data : []);
            } catch (err) {
                setError(err instanceof Error ? err.message : 'Menu search failed');
                setResults([]);
            } finally {
                setLoading(false);
            }
        },
        [query, selectedHall, selectedMeal, selectedDiet, minCal, maxCal],
    );

    useEffect(() => {
        let cancelled = false;
        fetch(backendApiUrl('food/options'))
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
                if (!cancelled && data) setOptions(data);
            })
            .catch(() => {});
        fetch(backendApiUrl('food/search?limit=60'))
            .then(async (r) => {
                if (!r.ok) throw new Error(`Could not load menus (${r.status})`);
                return r.json();
            })
            .then((data) => {
                if (!cancelled) {
                    setResults(Array.isArray(data) ? data : []);
                    setError(null);
                }
            })
            .catch((err) => {
                if (!cancelled) {
                    setError(err instanceof Error ? err.message : 'Menu search failed');
                    setResults([]);
                }
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, []);

    const content = (
        <main className="max-w-6xl w-full mx-auto px-4 py-6 sm:py-8 space-y-6">
            <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                    <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-stone-900">
                        UMass Dining Menus
                    </h1>
                    <p className="text-sm text-stone-600 mt-0.5">
                        Filter dishes across Berkshire, Worcester, Franklin, and Hampshire.
                    </p>
                </div>
                {!session?.user && (
                    <Link
                        href="/login"
                        className="inline-flex items-center justify-center h-10 px-4 rounded-lg bg-[#881C1C] text-white text-sm font-medium hover:bg-[#6f1616] self-start sm:self-auto"
                    >
                        Sign In to Track &amp; Chat
                    </Link>
                )}
            </header>

            <form
                onSubmit={(e) => {
                    e.preventDefault();
                    runSearch();
                }}
                className="bg-white p-4 sm:p-5 rounded-2xl border border-stone-200 space-y-4"
            >
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="sm:col-span-2 lg:col-span-1 space-y-1">
                        <label htmlFor="search-q" className="text-xs font-semibold uppercase text-stone-500">
                            Dish
                        </label>
                        <input
                            id="search-q"
                            type="text"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder="e.g., Chicken, Tofu"
                            className="w-full h-10 px-3 border border-stone-300 rounded-lg text-sm"
                        />
                    </div>

                    <div className="space-y-1">
                        <label htmlFor="search-hall" className="text-xs font-semibold uppercase text-stone-500">
                            Dining Hall
                        </label>
                        <select
                            id="search-hall"
                            value={selectedHall}
                            onChange={(e) => setSelectedHall(e.target.value)}
                            className="w-full h-10 px-3 border border-stone-300 rounded-lg text-sm bg-white"
                        >
                            <option value="">Any Hall</option>
                            {options?.dining_halls.map((hall) => (
                                <option key={hall} value={hall}>
                                    {hall}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="space-y-1">
                        <label htmlFor="search-meal" className="text-xs font-semibold uppercase text-stone-500">
                            Meal
                        </label>
                        <select
                            id="search-meal"
                            value={selectedMeal}
                            onChange={(e) => setSelectedMeal(e.target.value)}
                            className="w-full h-10 px-3 border border-stone-300 rounded-lg text-sm bg-white"
                        >
                            <option value="">Any Meal</option>
                            {options?.meals.map((meal) => (
                                <option key={meal} value={meal}>
                                    {meal}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="space-y-1">
                        <label htmlFor="search-diet" className="text-xs font-semibold uppercase text-stone-500">
                            Diet
                        </label>
                        <select
                            id="search-diet"
                            value={selectedDiet}
                            onChange={(e) => setSelectedDiet(e.target.value)}
                            className="w-full h-10 px-3 border border-stone-300 rounded-lg text-sm bg-white"
                        >
                            <option value="">Any Diet</option>
                            {options?.diets.map((diet) => (
                                <option key={diet} value={diet}>
                                    {diet}
                                </option>
                            ))}
                        </select>
                    </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                    <div className="grid grid-cols-2 gap-3 sm:max-w-xs w-full">
                        <div className="space-y-1">
                            <label htmlFor="min-cal" className="text-xs font-semibold uppercase text-stone-500">
                                Min kcal
                            </label>
                            <input
                                id="min-cal"
                                type="number"
                                value={minCal}
                                onChange={(e) => setMinCal(e.target.value)}
                                placeholder="0"
                                className="w-full h-10 px-3 border border-stone-300 rounded-lg text-sm"
                            />
                        </div>
                        <div className="space-y-1">
                            <label htmlFor="max-cal" className="text-xs font-semibold uppercase text-stone-500">
                                Max kcal
                            </label>
                            <input
                                id="max-cal"
                                type="number"
                                value={maxCal}
                                onChange={(e) => setMaxCal(e.target.value)}
                                placeholder="2000"
                                className="w-full h-10 px-3 border border-stone-300 rounded-lg text-sm"
                            />
                        </div>
                    </div>

                    <button
                        type="submit"
                        disabled={loading}
                        className="h-10 px-6 rounded-lg bg-[#881C1C] hover:bg-[#6f1616] text-white text-sm font-medium inline-flex items-center justify-center gap-2 disabled:opacity-60"
                    >
                        {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                        Find Food
                    </button>
                </div>
            </form>

            {error && (
                <div
                    role="alert"
                    className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm flex items-start gap-2.5"
                >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{error}</span>
                </div>
            )}

            {loading ? (
                <div className="py-12 flex items-center justify-center gap-2 text-sm text-stone-500">
                    <Loader2 className="w-4 h-4 animate-spin text-[#881C1C]" />
                    Searching UMass menus...
                </div>
            ) : results.length === 0 ? (
                <div className="text-center py-12 px-4 bg-white rounded-2xl border border-dashed border-stone-300">
                    <p className="text-sm text-stone-600">No items found. Try broadening your filters.</p>
                </div>
            ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {results.map((item) => (
                        <article
                            key={item.id}
                            className="bg-white rounded-2xl border border-stone-200 p-4 flex flex-col justify-between gap-3"
                        >
                            <div className="space-y-2">
                                <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                        <h2 className="font-semibold text-stone-900 text-base leading-snug">{item.item}</h2>
                                        {item.station && (
                                            <p className="text-xs text-stone-500 mt-0.5">{item.station}</p>
                                        )}
                                    </div>
                                    <Badge variant="outline" className="shrink-0">
                                        {item.dining_hall}
                                    </Badge>
                                </div>

                                <div className="flex flex-wrap gap-3 text-xs text-stone-600 tabular-nums">
                                    <span>
                                        <strong className="text-stone-900">
                                            {item.calories !== null ? Math.round(item.calories) : '—'}
                                        </strong>{' '}
                                        kcal
                                    </span>
                                    <span>
                                        <strong className="text-stone-900">
                                            {item.protein_g !== null ? Math.round(item.protein_g) : '—'}g
                                        </strong>{' '}
                                        protein
                                    </span>
                                    {item.carbs_g !== null && item.carbs_g !== undefined && (
                                        <span>{Math.round(item.carbs_g)}g carbs</span>
                                    )}
                                    {item.fat_g !== null && item.fat_g !== undefined && (
                                        <span>{Math.round(item.fat_g)}g fat</span>
                                    )}
                                </div>
                            </div>

                            <div className="space-y-2 pt-2 border-t border-stone-100">
                                {item.availability_today && item.availability_today.length > 0 && (
                                    <div className="flex flex-wrap gap-1">
                                        {item.availability_today.map((meal) => (
                                            <span
                                                key={meal}
                                                className="px-2 py-0.5 text-[11px] capitalize rounded-full bg-stone-100 text-stone-700"
                                            >
                                                {meal}
                                            </span>
                                        ))}
                                    </div>
                                )}
                                {item.diet_types && item.diet_types.length > 0 && (
                                    <div className="flex flex-wrap gap-1">
                                        {item.diet_types.map((diet) => (
                                            <span
                                                key={diet}
                                                className="px-2 py-0.5 text-[11px] font-medium rounded-full bg-emerald-50 text-emerald-700"
                                            >
                                                {diet}
                                            </span>
                                        ))}
                                    </div>
                                )}
                                {item.allergens && item.allergens.length > 0 && (
                                    <p className="text-[11px] text-stone-500">
                                        Allergens: {item.allergens.join(', ')}
                                    </p>
                                )}
                                {session?.user?.id && (
                                    <div className="pt-1 flex justify-end">
                                        <button
                                            type="button"
                                            onClick={() => handleQuickLog(item)}
                                            disabled={loggingId === item.id || loggedIds.has(item.id)}
                                            className={`inline-flex items-center gap-1 h-8 px-3 rounded-lg text-xs font-medium transition-colors ${
                                                loggedIds.has(item.id)
                                                    ? 'bg-emerald-50 text-emerald-700'
                                                    : 'bg-stone-900 text-white hover:bg-[#881C1C]'
                                            }`}
                                        >
                                            {loggingId === item.id ? (
                                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                            ) : loggedIds.has(item.id) ? (
                                                <Check className="w-3.5 h-3.5" />
                                            ) : (
                                                <Plus className="w-3.5 h-3.5" />
                                            )}
                                            {loggedIds.has(item.id) ? 'Logged' : 'Log'}
                                        </button>
                                    </div>
                                )}
                            </div>
                        </article>
                    ))}
                </div>
            )}
        </main>
    );

    if (session?.user) {
        return <AppShell>{content}</AppShell>;
    }

    return (
        <div className="min-h-dvh bg-stone-50">
            <nav className="sticky top-0 z-40 border-b border-stone-200 bg-white/95 backdrop-blur-xs">
                <div className="max-w-6xl mx-auto px-4 h-14 flex items-center justify-between">
                    <Link href="/" className="flex items-center gap-2">
                        <BrandMark size="sm" className="w-8 h-8 rounded-lg" />
                        <span className="font-bold text-stone-900">{BRAND.name}</span>
                    </Link>
                    <Link
                        href="/login"
                        className="h-9 px-4 rounded-lg bg-[#881C1C] text-white text-sm font-medium inline-flex items-center hover:bg-[#6f1616]"
                    >
                        Sign In
                    </Link>
                </div>
            </nav>
            {content}
        </div>
    );
}
