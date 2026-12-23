'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, ChefHat, Loader2, PlusCircle, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useSession } from '@/lib/auth-client';
import {
    backendApiUrl,
    getLocalDateString,
    type DailyHistoryItemDTO,
    type DailySummaryDTO,
    type MacroSummaryDTO,
} from '@/lib/api';
import { AppShell } from '@/components/app-shell';
import { PageLoader } from '@/components/page-loader';

function ProgressBar({
    label,
    unit,
    summary,
}: {
    label: string;
    unit: string;
    summary: MacroSummaryDTO;
}) {
    const pct = summary.target > 0 ? Math.min(100, Math.round((summary.total / summary.target) * 100)) : 0;
    const remaining = Math.max(Math.round(summary.target - summary.total), 0);

    return (
        <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="font-semibold text-stone-900">{label}</span>
                <span className="tabular-nums text-stone-700">
                    <strong className="text-stone-900">{Math.round(summary.total)}</strong> / {Math.round(summary.target)}{' '}
                    {unit}
                </span>
            </div>
            <div className="w-full h-2.5 bg-stone-200 rounded-full overflow-hidden">
                <div
                    className="h-full bg-[#881C1C] rounded-full transition-all duration-300"
                    style={{ width: `${pct}%` }}
                />
            </div>
            <div className="flex items-center justify-between text-xs text-stone-500 tabular-nums">
                <span>{pct}% of daily target</span>
                <span>{remaining} {unit} remaining</span>
            </div>
        </div>
    );
}

function HistoryList({
    items,
    deletingId,
    onDelete,
}: {
    items: DailyHistoryItemDTO[];
    deletingId: number | null;
    onDelete: (id: number) => void;
}) {
    if (items.length === 0) {
        return (
            <div className="text-center py-8 px-4 rounded-xl border border-dashed border-stone-300 bg-stone-50 space-y-3">
                <p className="text-sm text-stone-600">No food logged for this date yet.</p>
                <Link
                    href="/dashboard/log"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#881C1C] text-white text-sm font-medium hover:bg-[#6f1616]"
                >
                    <PlusCircle className="w-4 h-4" />
                    Log Your First Meal
                </Link>
            </div>
        );
    }

    return (
        <div className="space-y-3">
            <h2 className="text-base font-semibold text-stone-900">Food History</h2>

            {/* Mobile stacked cards */}
            <div className="space-y-2.5 md:hidden">
                {items.map((entry) => (
                    <div
                        key={entry.id}
                        className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-stone-200 bg-white"
                    >
                        <div className="min-w-0">
                            <p className="font-medium text-stone-900 text-sm truncate">{entry.item}</p>
                            <p className="text-xs text-stone-500 capitalize mt-0.5 tabular-nums">
                                {entry.meal} &middot; {Math.round(entry.calories)} kcal &middot; {Math.round(entry.protein || 0)}g protein
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={() => onDelete(entry.id)}
                            disabled={deletingId === entry.id}
                            aria-label={`Delete ${entry.item}`}
                            className="w-10 h-10 shrink-0 rounded-lg text-stone-500 hover:text-red-600 hover:bg-red-50 inline-flex items-center justify-center transition-colors disabled:opacity-50"
                        >
                            {deletingId === entry.id ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                                <Trash2 className="w-4 h-4" />
                            )}
                        </button>
                    </div>
                ))}
            </div>

            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto border border-stone-200 rounded-xl bg-white">
                <table className="w-full text-sm">
                    <thead className="bg-stone-50 text-stone-600 border-b border-stone-200">
                        <tr>
                            <th className="px-4 py-2.5 text-left font-medium">Food</th>
                            <th className="px-4 py-2.5 text-left font-medium">Meal</th>
                            <th className="px-4 py-2.5 text-right font-medium">Calories</th>
                            <th className="px-4 py-2.5 text-right font-medium">Protein</th>
                            <th className="px-4 py-2.5 text-right font-medium">Action</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                        {items.map((entry) => (
                            <tr key={entry.id} className="hover:bg-stone-50/60">
                                <td className="px-4 py-3 font-medium text-stone-900">{entry.item}</td>
                                <td className="px-4 py-3 capitalize text-stone-600">{entry.meal}</td>
                                <td className="px-4 py-3 text-right tabular-nums text-stone-800">
                                    {Math.round(entry.calories)} kcal
                                </td>
                                <td className="px-4 py-3 text-right tabular-nums text-stone-800">
                                    {Math.round(entry.protein || 0)}g
                                </td>
                                <td className="px-4 py-3 text-right">
                                    <button
                                        type="button"
                                        onClick={() => onDelete(entry.id)}
                                        disabled={deletingId === entry.id}
                                        aria-label={`Delete ${entry.item}`}
                                        className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-stone-500 hover:text-red-600 hover:bg-red-50 transition-colors disabled:opacity-50"
                                    >
                                        {deletingId === entry.id ? (
                                            <Loader2 className="w-4 h-4 animate-spin" />
                                        ) : (
                                            <Trash2 className="w-4 h-4" />
                                        )}
                                    </button>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}

export default function DashboardPage() {
    const router = useRouter();
    const { data: session, isPending } = useSession();

    const [selectedDate, setSelectedDate] = useState<string>(() => getLocalDateString());
    const [summary, setSummary] = useState<DailySummaryDTO | null>(null);
    const [loading, setLoading] = useState<boolean>(true);
    const [error, setError] = useState<string | null>(null);
    const [deletingId, setDeletingId] = useState<number | null>(null);

    const [editingGoals, setEditingGoals] = useState(false);
    const [savingGoals, setSavingGoals] = useState(false);
    const [customCalories, setCustomCalories] = useState(2200);
    const [customProtein, setCustomProtein] = useState(110);

    const userId = session?.user?.id ?? null;

    useEffect(() => {
        if (!isPending && !userId) {
            router.replace('/login');
        }
    }, [isPending, userId, router]);

    const fetchSummary = useCallback(async () => {
        if (!userId) return;
        setLoading(true);
        setError(null);
        try {
            const res = await fetch(backendApiUrl(`users/${userId}/daily-summary?date=${selectedDate}`));
            if (res.status === 404) {
                router.replace('/onboarding');
                return;
            }
            if (!res.ok) {
                throw new Error(`Failed to load summary (${res.status})`);
            }
            const json: DailySummaryDTO = await res.json();
            setSummary(json);
            setCustomCalories(json.calories.target);
            setCustomProtein(json.protein.target);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to load summary');
            setSummary(null);
        } finally {
            setLoading(false);
        }
    }, [selectedDate, userId, router]);

    useEffect(() => {
        if (!userId) return;
        let cancelled = false;
        const load = async () => {
            try {
                const res = await fetch(backendApiUrl(`users/${userId}/daily-summary?date=${selectedDate}`));
                if (cancelled) return;
                if (res.status === 404) {
                    router.replace('/onboarding');
                    return;
                }
                if (!res.ok) {
                    throw new Error(`Failed to load summary (${res.status})`);
                }
                const json: DailySummaryDTO = await res.json();
                if (cancelled) return;
                setSummary(json);
                setError(null);
                setCustomCalories(json.calories.target);
                setCustomProtein(json.protein.target);
            } catch (err) {
                if (!cancelled) {
                    setError(err instanceof Error ? err.message : 'Failed to load summary');
                    setSummary(null);
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        };
        void load();
        return () => {
            cancelled = true;
        };
    }, [selectedDate, userId, router]);

    if (isPending || !userId) {
        return <PageLoader label="Loading dashboard..." />;
    }

    const handleSaveGoals = async () => {
        setSavingGoals(true);
        setError(null);
        try {
            const res = await fetch(backendApiUrl(`users/${userId}/goals`), {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ calories: customCalories, protein: customProtein }),
            });
            if (!res.ok) {
                throw new Error(`Failed to save goals (${res.status})`);
            }
            await fetchSummary();
            setEditingGoals(false);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to save goals');
        } finally {
            setSavingGoals(false);
        }
    };

    const handleDeleteEntry = async (logId: number) => {
        setDeletingId(logId);
        setError(null);
        try {
            const res = await fetch(backendApiUrl(`users/${userId}/log-food/${logId}`), {
                method: 'DELETE',
            });
            if (!res.ok) {
                throw new Error('Could not delete entry.');
            }
            await fetchSummary();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not delete entry.');
        } finally {
            setDeletingId(null);
        }
    };

    return (
        <AppShell>
            <main className="max-w-4xl w-full mx-auto px-4 py-6 sm:py-8 space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-stone-900">
                            Nutrition Dashboard
                        </h1>
                        <p className="text-sm text-stone-600 mt-0.5">Daily intake compared against your targets.</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <Link
                            href="/dashboard/log"
                            className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg bg-[#881C1C] text-white text-sm font-medium hover:bg-[#6f1616]"
                        >
                            <PlusCircle className="w-4 h-4" />
                            Log Food
                        </Link>
                        <Link
                            href="/meal-builder"
                            className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg bg-white border border-stone-300 text-stone-800 text-sm font-medium hover:bg-stone-50"
                        >
                            <ChefHat className="w-4 h-4" />
                            Meal Builder
                        </Link>
                    </div>
                </div>

                <div className="bg-white border border-stone-200 rounded-2xl p-5 sm:p-6 space-y-6">
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-stone-100">
                        <div className="flex items-center gap-2.5">
                            <label htmlFor="summary-date" className="text-sm font-medium text-stone-700">
                                Date
                            </label>
                            <input
                                id="summary-date"
                                type="date"
                                value={selectedDate}
                                onChange={(e) => setSelectedDate(e.target.value)}
                                className="h-10 px-3 border border-stone-300 rounded-lg text-sm text-stone-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#881C1C]/30 focus:border-[#881C1C]"
                            />
                        </div>

                        {summary && (
                            <button
                                type="button"
                                onClick={() => setEditingGoals((prev) => !prev)}
                                className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50 text-sm font-medium"
                            >
                                <SlidersHorizontal className="w-4 h-4" />
                                {editingGoals ? 'Close Targets' : 'Edit Targets'}
                            </button>
                        )}
                    </div>

                    {loading && (
                        <div className="py-10 flex items-center justify-center gap-2 text-sm text-stone-500">
                            <Loader2 className="w-4 h-4 animate-spin text-[#881C1C]" />
                            Loading daily summary...
                        </div>
                    )}

                    {error && (
                        <div
                            role="alert"
                            className="flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm"
                        >
                            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                            <span>{error}</span>
                        </div>
                    )}

                    {summary && !loading && (
                        <div className="space-y-6">
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-stone-50 border border-stone-200 px-4 py-3">
                                <span className="text-xs font-semibold uppercase tracking-wide text-stone-500">
                                    Active Goal
                                </span>
                                <span className="text-sm font-semibold text-stone-900">
                                    {summary.goal || 'Not set'}
                                </span>
                            </div>

                            {editingGoals && (
                                <div className="p-4 sm:p-5 rounded-xl border border-stone-200 bg-stone-50 space-y-4">
                                    <div className="space-y-1.5">
                                        <div className="flex justify-between text-sm">
                                            <label htmlFor="cal-range" className="font-medium text-stone-800">
                                                Daily Calories
                                            </label>
                                            <span className="font-semibold tabular-nums text-stone-900">
                                                {customCalories} kcal
                                            </span>
                                        </div>
                                        <input
                                            id="cal-range"
                                            type="range"
                                            min={1200}
                                            max={4000}
                                            step={50}
                                            value={customCalories}
                                            onChange={(e) => setCustomCalories(Number(e.target.value))}
                                            className="w-full accent-[#881C1C]"
                                        />
                                    </div>

                                    <div className="space-y-1.5">
                                        <div className="flex justify-between text-sm">
                                            <label htmlFor="pro-range" className="font-medium text-stone-800">
                                                Daily Protein
                                            </label>
                                            <span className="font-semibold tabular-nums text-stone-900">
                                                {customProtein} g
                                            </span>
                                        </div>
                                        <input
                                            id="pro-range"
                                            type="range"
                                            min={40}
                                            max={300}
                                            step={5}
                                            value={customProtein}
                                            onChange={(e) => setCustomProtein(Number(e.target.value))}
                                            className="w-full accent-[#881C1C]"
                                        />
                                    </div>

                                    <div className="flex flex-wrap gap-2 pt-1">
                                        <button
                                            type="button"
                                            onClick={handleSaveGoals}
                                            disabled={savingGoals}
                                            className="h-10 px-4 rounded-lg bg-[#881C1C] hover:bg-[#6f1616] text-white text-sm font-medium inline-flex items-center gap-1.5 disabled:opacity-60"
                                        >
                                            {savingGoals && <Loader2 className="w-4 h-4 animate-spin" />}
                                            Save Targets
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setEditingGoals(false)}
                                            disabled={savingGoals}
                                            className="h-10 px-4 rounded-lg bg-white border border-stone-300 text-stone-700 hover:bg-stone-100 text-sm font-medium"
                                        >
                                            Cancel
                                        </button>
                                    </div>
                                </div>
                            )}

                            <div className="grid sm:grid-cols-2 gap-6">
                                <ProgressBar label="Calories" unit="kcal" summary={summary.calories} />
                                <ProgressBar label="Protein" unit="g" summary={summary.protein} />
                                {summary.carbs && (
                                    <ProgressBar label="Carbs" unit="g" summary={summary.carbs} />
                                )}
                                {summary.fat && (
                                    <ProgressBar label="Fat" unit="g" summary={summary.fat} />
                                )}
                            </div>

                            <HistoryList
                                items={summary.history || []}
                                deletingId={deletingId}
                                onDelete={handleDeleteEntry}
                            />
                        </div>
                    )}
                </div>
            </main>
        </AppShell>
    );
}
