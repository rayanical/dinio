'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
    AlertCircle,
    Award,
    ChefHat,
    Flame,
    Loader2,
    PlusCircle,
    SlidersHorizontal,
    Trash2,
    Utensils,
} from 'lucide-react';
import { useSession } from '@/lib/auth-client';
import {
    backendApiUrl,
    getLocalDateString,
    type BestHallResponseDTO,
    type DailyHistoryItemDTO,
    type DailySummaryDTO,
    type MacroSummaryDTO,
    type WeeklyTrendResponseDTO,
} from '@/lib/api';
import { AppShell } from '@/components/app-shell';
import { PageLoader } from '@/components/page-loader';
import { usePlate } from '@/components/plate-provider';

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

function WeeklyTrendCard({
    trend,
    selectedDate,
    onSelectDate,
}: {
    trend: WeeklyTrendResponseDTO;
    selectedDate: string;
    onSelectDate: (date: string) => void;
}) {
    const [metric, setMetric] = useState<'calories' | 'protein'>('calories');
    const target = metric === 'calories' ? trend.targets.calories : trend.targets.protein;
    const unit = metric === 'calories' ? 'kcal' : 'g';

    const maxVal = Math.max(
        target * 1.15,
        ...trend.days.map((d) => (metric === 'calories' ? d.calories : d.protein)),
        1,
    );
    const targetLinePct = Math.min(96, Math.max(8, Math.round((target / maxVal) * 100)));

    return (
        <section className="bg-white border border-stone-200 rounded-2xl p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                    <h2 className="text-base font-semibold text-stone-900">7-Day Trend</h2>
                    {trend.streak_days > 0 && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200 tabular-nums">
                            <Flame className="w-3.5 h-3.5 text-amber-600" />
                            {trend.streak_days}-day streak
                        </span>
                    )}
                </div>

                <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-0.5">
                    <button
                        type="button"
                        onClick={() => setMetric('calories')}
                        className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                            metric === 'calories'
                                ? 'bg-white text-stone-900 shadow-xs'
                                : 'text-stone-600 hover:text-stone-900'
                        }`}
                    >
                        Calories
                    </button>
                    <button
                        type="button"
                        onClick={() => setMetric('protein')}
                        className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                            metric === 'protein'
                                ? 'bg-white text-stone-900 shadow-xs'
                                : 'text-stone-600 hover:text-stone-900'
                        }`}
                    >
                        Protein
                    </button>
                </div>
            </div>

            <div className="relative pt-4">
                <div className="relative h-36 flex items-end gap-2 sm:gap-3">
                    {/* Dashed target reference line */}
                    <div
                        className="pointer-events-none absolute inset-x-0 border-t border-dashed border-stone-300 z-0"
                        style={{ bottom: `${targetLinePct}%` }}
                    >
                        <span className="absolute right-0 -top-4 text-[10px] font-medium text-stone-400 tabular-nums bg-white/90 px-1">
                            Target {Math.round(target)} {unit}
                        </span>
                    </div>

                    {trend.days.map((day) => {
                        const val = metric === 'calories' ? day.calories : day.protein;
                        const heightPct = val > 0 ? Math.max(6, Math.round((val / maxVal) * 100)) : 2;
                        const isSelected = day.date === selectedDate;
                        const hitGoal = val >= target * 0.85 && val <= target * 1.15;

                        return (
                            <button
                                key={day.date}
                                type="button"
                                onClick={() => onSelectDate(day.date)}
                                title={`${day.date}: ${Math.round(val)} ${unit}`}
                                className="relative z-10 flex-1 h-full flex flex-col justify-end items-center gap-1.5 group focus:outline-none"
                            >
                                <span className="text-[10px] tabular-nums text-stone-500 group-hover:text-stone-900 font-medium">
                                    {val > 0 ? Math.round(val) : '—'}
                                </span>
                                <div className="w-full max-w-10 flex-1 flex items-end">
                                    <div
                                        className={`w-full rounded-t-md transition-all ${
                                            isSelected
                                                ? 'bg-[#881C1C]'
                                                : hitGoal
                                                  ? 'bg-emerald-600/80 group-hover:bg-emerald-600'
                                                  : val > 0
                                                    ? 'bg-stone-300 group-hover:bg-stone-400'
                                                    : 'bg-stone-100'
                                        }`}
                                        style={{ height: `${heightPct}%` }}
                                    />
                                </div>
                            </button>
                        );
                    })}
                </div>

                <div className="grid grid-cols-7 gap-2 sm:gap-3 mt-2 pt-2 border-t border-stone-100">
                    {trend.days.map((day) => {
                        const isSelected = day.date === selectedDate;
                        return (
                            <button
                                key={day.date}
                                type="button"
                                onClick={() => onSelectDate(day.date)}
                                className={`text-center text-xs font-medium py-0.5 rounded ${
                                    isSelected ? 'text-[#881C1C] font-semibold' : 'text-stone-500 hover:text-stone-900'
                                }`}
                            >
                                {day.label}
                            </button>
                        );
                    })}
                </div>
            </div>
        </section>
    );
}

function BestHallCard({ data }: { data: BestHallResponseDTO }) {
    const { addItem, hasItem } = usePlate();
    const winnerRanking = data.rankings[0];
    if (!winnerRanking) return null;

    return (
        <section className="bg-white border border-stone-200 rounded-2xl p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-[#881C1C]">
                            <Award className="w-3.5 h-3.5" />
                            Best Hall Right Now
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-stone-100 text-stone-700">
                            {data.meal}
                        </span>
                        <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                                winnerRanking.is_open
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'bg-stone-100 text-stone-600'
                            }`}
                        >
                            {winnerRanking.status_label}
                        </span>
                    </div>
                    <h2 className="text-xl font-bold text-stone-900">{winnerRanking.dining_hall}</h2>
                    <p className="text-sm text-stone-600">{data.reason}</p>
                </div>

                <Link
                    href="/search"
                    className="h-9 px-3.5 rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-50 text-xs font-medium inline-flex items-center shrink-0"
                >
                    Browse Menus
                </Link>
            </div>

            {/* 4-hall compact comparison strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {data.rankings.map((hall, idx) => (
                    <div
                        key={hall.dining_hall}
                        className={`rounded-xl border px-3 py-2 text-xs ${
                            idx === 0
                                ? 'border-[#881C1C]/40 bg-red-50/40'
                                : 'border-stone-200 bg-stone-50/60'
                        }`}
                    >
                        <div className="flex items-center justify-between gap-1">
                            <span className="font-semibold text-stone-900 truncate">{hall.dining_hall}</span>
                            <span
                                className={`w-2 h-2 rounded-full shrink-0 ${
                                    hall.is_open ? 'bg-emerald-500' : 'bg-stone-300'
                                }`}
                                title={hall.status_label}
                            />
                        </div>
                        <p className="text-[11px] text-stone-600 mt-0.5 tabular-nums">
                            {hall.high_protein_count} high-pro · {hall.matching_dishes} total
                        </p>
                    </div>
                ))}
            </div>

            {/* Top picks at winning hall */}
            {winnerRanking.top_picks.length > 0 && (
                <div className="space-y-2 pt-1">
                    <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">
                        Top Picks at {winnerRanking.dining_hall}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {winnerRanking.top_picks.map((pick) => {
                            const onPlate = hasItem(pick.id);
                            return (
                                <div
                                    key={pick.id}
                                    className="rounded-xl border border-stone-200 bg-stone-50/70 p-3 flex flex-col justify-between gap-2"
                                >
                                    <div className="min-w-0">
                                        <p className="text-xs font-semibold text-stone-900 line-clamp-1">
                                            {pick.item}
                                        </p>
                                        {pick.station && (
                                            <p className="text-[11px] text-stone-500 truncate">{pick.station}</p>
                                        )}
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="text-[11px] text-stone-700 tabular-nums">
                                            {pick.calories !== null ? Math.round(pick.calories) : '—'} kcal ·{' '}
                                            <strong>{pick.protein_g !== null ? Math.round(pick.protein_g) : 0}g</strong>
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() =>
                                                addItem({
                                                    ...pick,
                                                    dining_hall: winnerRanking.dining_hall,
                                                })
                                            }
                                            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                                                onPlate
                                                    ? 'bg-red-50 text-[#881C1C] border-red-200'
                                                    : 'bg-white text-stone-700 border-stone-200 hover:border-[#881C1C]'
                                            }`}
                                        >
                                            <Utensils className="w-2.5 h-2.5" />
                                            {onPlate ? '+1' : 'Plate'}
                                        </button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}
        </section>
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
    const [weeklyTrend, setWeeklyTrend] = useState<WeeklyTrendResponseDTO | null>(null);
    const [bestHall, setBestHall] = useState<BestHallResponseDTO | null>(null);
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

    const fetchDashboardData = useCallback(async () => {
        if (!userId) return;
        setLoading(true);
        setError(null);
        try {
            const [sumRes, trendRes] = await Promise.all([
                fetch(backendApiUrl(`users/${userId}/daily-summary?date=${selectedDate}`)),
                fetch(backendApiUrl(`users/${userId}/weekly-trend?days=7`)),
            ]);
            if (sumRes.status === 404) {
                router.replace('/onboarding');
                return;
            }
            if (!sumRes.ok) {
                throw new Error(`Failed to load summary (${sumRes.status})`);
            }
            const json: DailySummaryDTO = await sumRes.json();
            setSummary(json);
            setCustomCalories(json.calories.target);
            setCustomProtein(json.protein.target);

            if (trendRes.ok) {
                setWeeklyTrend(await trendRes.json());
            }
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
                const [sumRes, trendRes] = await Promise.all([
                    fetch(backendApiUrl(`users/${userId}/daily-summary?date=${selectedDate}`)),
                    fetch(backendApiUrl(`users/${userId}/weekly-trend?days=7`)),
                ]);
                if (cancelled) return;
                if (sumRes.status === 404) {
                    router.replace('/onboarding');
                    return;
                }
                if (!sumRes.ok) {
                    throw new Error(`Failed to load summary (${sumRes.status})`);
                }
                const json: DailySummaryDTO = await sumRes.json();
                if (cancelled) return;
                setSummary(json);
                setError(null);
                setCustomCalories(json.calories.target);
                setCustomProtein(json.protein.target);

                if (trendRes.ok) {
                    const trendJson: WeeklyTrendResponseDTO = await trendRes.json();
                    if (!cancelled) setWeeklyTrend(trendJson);
                }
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

    useEffect(() => {
        if (!userId) return;
        let cancelled = false;
        fetch(backendApiUrl('food/best-hall'))
            .then((r) => (r.ok ? r.json() : null))
            .then((data: BestHallResponseDTO | null) => {
                if (!cancelled && data) setBestHall(data);
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, [userId]);

    useEffect(() => {
        const onLogUpdated = () => {
            void fetchDashboardData();
        };
        window.addEventListener('minuteeats:log-updated', onLogUpdated);
        return () => window.removeEventListener('minuteeats:log-updated', onLogUpdated);
    }, [fetchDashboardData]);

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
            await fetchDashboardData();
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
            await fetchDashboardData();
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

                {bestHall && <BestHallCard data={bestHall} />}

                {weeklyTrend && (
                    <WeeklyTrendCard
                        trend={weeklyTrend}
                        selectedDate={selectedDate}
                        onSelectDate={setSelectedDate}
                    />
                )}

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
