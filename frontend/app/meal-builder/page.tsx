'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, CheckCircle2, ChefHat, Info, Loader2, RefreshCw, Utensils } from 'lucide-react';
import { useSession } from '@/lib/auth-client';
import { backendApiUrl, getCurrentUmassMeal, getLocalDateString } from '@/lib/api';
import { AppShell } from '@/components/app-shell';
import { PageLoader } from '@/components/page-loader';
import { usePlate } from '@/components/plate-provider';

type MealPlanItem = {
    id: number;
    item: string;
    dining_hall: string;
    station?: string | null;
    calories: number;
    protein: number;
    carbs?: number;
    fat?: number;
    availability?: string[];
    diet_types?: string[];
};

type MealPlan = {
    label: string;
    items: MealPlanItem[];
    totals: {
        calories: number;
        protein: number;
        carbs?: number;
        fat?: number;
    };
};

export default function MealBuilderPage() {
    const router = useRouter();
    const { data: session, isPending } = useSession();
    const userId = session?.user?.id ?? null;
    const { addItem: addToPlate, hasItem: isOnPlate } = usePlate();

    const [loading, setLoading] = useState(false);
    const [loggingIdx, setLoggingIdx] = useState<number | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [mealPlans, setMealPlans] = useState<MealPlan[]>([]);
    const [logStatus, setLogStatus] = useState<string | null>(null);

    const [selectedDate, setSelectedDate] = useState<string>(() => getLocalDateString());
    const [logMealType, setLogMealType] = useState<string>(() => getCurrentUmassMeal());
    const [selectedHall, setSelectedHall] = useState<string>('All');

    const [remainingCalories, setRemainingCalories] = useState<number>(0);
    const [remainingProtein, setRemainingProtein] = useState<number>(0);
    const [remainingCarbs, setRemainingCarbs] = useState<number>(0);
    const [remainingFat, setRemainingFat] = useState<number>(0);

    useEffect(() => {
        if (!isPending && !userId) {
            router.replace('/login');
        }
    }, [isPending, userId, router]);

    const loadGapAndPlans = useCallback(
        async (uid: string, dateStr: string, hall: string) => {
            setLoading(true);
            setError(null);
            try {
                const summaryRes = await fetch(backendApiUrl(`users/${uid}/daily-summary?date=${dateStr}`));
                if (summaryRes.status === 404) {
                    router.replace('/onboarding');
                    return;
                }
                if (!summaryRes.ok) {
                    throw new Error(`Failed to load nutrition targets (${summaryRes.status})`);
                }
                const summary = await summaryRes.json();
                const remCal = Math.max((summary.calories?.target || 0) - (summary.calories?.total || 0), 0);
                const remPro = Math.max((summary.protein?.target || 0) - (summary.protein?.total || 0), 0);
                const remCarbs = Math.max((summary.carbs?.target || 0) - (summary.carbs?.total || 0), 0);
                const remFat = Math.max((summary.fat?.target || 0) - (summary.fat?.total || 0), 0);

                setRemainingCalories(remCal);
                setRemainingProtein(remPro);
                setRemainingCarbs(remCarbs);
                setRemainingFat(remFat);

                const planRes = await fetch(backendApiUrl('meal-builder/suggest'), {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        user_id: uid,
                        date: dateStr,
                        calorie_target: remCal,
                        protein_target: remPro,
                        dining_halls: hall === 'All' ? undefined : [hall],
                        max_items: 4,
                    }),
                });
                if (!planRes.ok) {
                    throw new Error(`Failed to build meal plans (${planRes.status})`);
                }
                const planJson = await planRes.json();
                setMealPlans(planJson.meals || []);
            } catch (err) {
                setError(err instanceof Error ? err.message : 'Failed to build meal plans');
                setMealPlans([]);
            } finally {
                setLoading(false);
            }
        },
        [router],
    );

    useEffect(() => {
        if (!userId) return;
        let cancelled = false;
        const timer = window.setTimeout(() => {
            if (!cancelled) {
                void loadGapAndPlans(userId, selectedDate, selectedHall);
            }
        }, 0);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [userId, selectedDate, selectedHall, loadGapAndPlans]);

    useEffect(() => {
        if (!userId) return;
        const onLogUpdated = () => {
            void loadGapAndPlans(userId, selectedDate, selectedHall);
        };
        window.addEventListener('minuteeats:log-updated', onLogUpdated);
        return () => window.removeEventListener('minuteeats:log-updated', onLogUpdated);
    }, [userId, selectedDate, selectedHall, loadGapAndPlans]);

    if (isPending || !userId) {
        return <PageLoader label="Loading meal builder..." />;
    }

    const handleLogPlan = async (plan: MealPlan, idx: number) => {
        setLoggingIdx(idx);
        setLogStatus(null);
        setError(null);
        try {
            const responses = await Promise.all(
                plan.items.map((item) =>
                    fetch(backendApiUrl(`users/${userId}/log-food`), {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            item_name: item.item,
                            meal_type: logMealType.toLowerCase(),
                            calories: item.calories,
                            protein: item.protein,
                            carbs: item.carbs ?? 0,
                            fat: item.fat ?? 0,
                            date: selectedDate,
                        }),
                    }),
                ),
            );
            if (responses.some((r) => !r.ok)) {
                throw new Error('One or more items failed to log. Please check your Food Log.');
            }
            setLogStatus(`Logged meal: ${plan.label}`);
            await loadGapAndPlans(userId, selectedDate, selectedHall);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to log meal');
        } finally {
            setLoggingIdx(null);
        }
    };

    return (
        <AppShell>
            <main className="max-w-5xl w-full mx-auto px-4 py-6 sm:py-8 space-y-6">
                <header>
                    <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-stone-900">Meal Builder</h1>
                    <p className="text-sm text-stone-600 mt-0.5">
                        Deterministic meal plates built around your remaining daily targets and allergies.
                    </p>
                </header>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                    {/* Controls & Remaining Budget */}
                    <div className="space-y-4">
                        <div className="bg-white p-5 rounded-2xl border border-stone-200 space-y-4">
                            <h2 className="font-semibold text-stone-900">Plan Settings</h2>

                            <div className="space-y-1.5">
                                <label htmlFor="mb-date" className="text-xs font-semibold uppercase text-stone-500">
                                    Date
                                </label>
                                <input
                                    id="mb-date"
                                    type="date"
                                    value={selectedDate}
                                    onChange={(e) => setSelectedDate(e.target.value)}
                                    className="w-full h-10 px-3 border border-stone-300 rounded-lg text-sm bg-white"
                                />
                            </div>

                            <div className="space-y-1.5">
                                <label htmlFor="mb-meal" className="text-xs font-semibold uppercase text-stone-500">
                                    Log As
                                </label>
                                <select
                                    id="mb-meal"
                                    value={logMealType}
                                    onChange={(e) => setLogMealType(e.target.value)}
                                    className="w-full h-10 px-3 border border-stone-300 rounded-lg text-sm bg-white"
                                >
                                    <option>Breakfast</option>
                                    <option>Lunch</option>
                                    <option>Dinner</option>
                                    <option>Late Night</option>
                                </select>
                            </div>

                            <div className="space-y-1.5">
                                <label htmlFor="mb-hall" className="text-xs font-semibold uppercase text-stone-500">
                                    Dining Hall
                                </label>
                                <select
                                    id="mb-hall"
                                    value={selectedHall}
                                    onChange={(e) => setSelectedHall(e.target.value)}
                                    className="w-full h-10 px-3 border border-stone-300 rounded-lg text-sm bg-white"
                                >
                                    <option value="All">All Halls</option>
                                    <option value="Worcester">Worcester</option>
                                    <option value="Franklin">Franklin</option>
                                    <option value="Hampshire">Hampshire</option>
                                    <option value="Berkshire">Berkshire</option>
                                </select>
                            </div>

                            <div className="pt-4 border-t border-stone-100 space-y-2">
                                <p className="text-xs font-semibold text-stone-500 uppercase">Remaining Budget</p>
                                <div className="grid grid-cols-2 gap-2 text-sm tabular-nums">
                                    <div className="rounded-lg bg-stone-50 p-2.5">
                                        <p className="text-xs text-stone-500">Calories</p>
                                        <p className="font-bold text-stone-900">{Math.round(remainingCalories)} kcal</p>
                                    </div>
                                    <div className="rounded-lg bg-stone-50 p-2.5">
                                        <p className="text-xs text-stone-500">Protein</p>
                                        <p className="font-bold text-stone-900">{Math.round(remainingProtein)}g</p>
                                    </div>
                                    <div className="rounded-lg bg-stone-50 p-2.5">
                                        <p className="text-xs text-stone-500">Carbs Target</p>
                                        <p className="font-semibold text-stone-700">{Math.round(remainingCarbs)}g</p>
                                    </div>
                                    <div className="rounded-lg bg-stone-50 p-2.5">
                                        <p className="text-xs text-stone-500">Fat Target</p>
                                        <p className="font-semibold text-stone-700">{Math.round(remainingFat)}g</p>
                                    </div>
                                </div>
                            </div>

                            <button
                                type="button"
                                onClick={() => loadGapAndPlans(userId, selectedDate, selectedHall)}
                                disabled={loading}
                                className="w-full h-10 flex items-center justify-center gap-2 rounded-lg border border-stone-300 hover:bg-stone-50 text-sm font-medium text-stone-700 disabled:opacity-50"
                            >
                                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                                Refresh Options
                            </button>
                        </div>

                        {logStatus && (
                            <div className="p-3.5 bg-emerald-50 text-emerald-800 rounded-xl border border-emerald-200 text-sm flex items-center gap-2">
                                <CheckCircle2 className="w-4 h-4 shrink-0" />
                                <span>{logStatus}</span>
                            </div>
                        )}
                    </div>

                    {/* Generated Plans */}
                    <div className="lg:col-span-2 space-y-5">
                        {loading && (
                            <div className="py-12 bg-white rounded-2xl border border-stone-200 flex items-center justify-center gap-2 text-sm text-stone-500">
                                <Loader2 className="w-4 h-4 animate-spin text-[#881C1C]" />
                                Building meal plans from menu data...
                            </div>
                        )}

                        {error && (
                            <div
                                role="alert"
                                className="p-4 bg-red-50 text-red-700 rounded-2xl border border-red-200 text-sm flex items-start gap-2.5"
                            >
                                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                                <span>{error}</span>
                            </div>
                        )}

                        {!loading && !error && mealPlans.length === 0 && (
                            <div className="text-center py-12 px-4 bg-white rounded-2xl border border-dashed border-stone-300 space-y-2">
                                <ChefHat className="w-10 h-10 text-stone-300 mx-auto" />
                                <p className="text-sm text-stone-600">
                                    No suggestions matched your current dining hall or dietary filters.
                                </p>
                            </div>
                        )}

                        {!loading &&
                            mealPlans.map((plan, idx) => (
                                <div
                                    key={`${plan.label}-${idx}`}
                                    className="bg-white rounded-2xl border border-stone-200 overflow-hidden"
                                >
                                    <div className="p-4 border-b border-stone-100 bg-stone-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                        <div>
                                            <h3 className="font-bold text-stone-900">{plan.label}</h3>
                                            <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs sm:text-sm text-stone-600 mt-1 tabular-nums">
                                                <span>
                                                    <strong className="text-stone-900">
                                                        {Math.round(plan.totals.calories)}
                                                    </strong>{' '}
                                                    kcal
                                                </span>
                                                <span>
                                                    <strong className="text-stone-900">
                                                        {Math.round(plan.totals.protein)}g
                                                    </strong>{' '}
                                                    protein
                                                </span>
                                                {plan.totals.carbs !== undefined && (
                                                    <span>{Math.round(plan.totals.carbs)}g carbs</span>
                                                )}
                                                {plan.totals.fat !== undefined && (
                                                    <span>{Math.round(plan.totals.fat)}g fat</span>
                                                )}
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => handleLogPlan(plan, idx)}
                                            disabled={loggingIdx !== null}
                                            className="h-10 px-4 bg-[#881C1C] text-white rounded-lg text-sm font-medium hover:bg-[#6f1616] inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-60"
                                        >
                                            {loggingIdx === idx && <Loader2 className="w-4 h-4 animate-spin" />}
                                            Log Meal
                                        </button>
                                    </div>

                                    <div className="divide-y divide-stone-100">
                                        {plan.items.map((item) => (
                                            <div key={item.id} className="p-4 flex justify-between items-start gap-4">
                                                <div className="min-w-0">
                                                    <p className="font-medium text-stone-900 text-sm sm:text-base">
                                                        {item.item}
                                                    </p>
                                                    <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                                        <span className="px-2 py-0.5 rounded-full bg-stone-100 text-stone-600 text-[11px] font-medium border border-stone-200">
                                                            {item.dining_hall}
                                                            {item.station ? ` · ${item.station}` : ''}
                                                        </span>
                                                        {item.diet_types?.slice(0, 2).map((dt) => (
                                                            <span
                                                                key={dt}
                                                                className="text-[11px] font-medium text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full"
                                                            >
                                                                {dt}
                                                            </span>
                                                        ))}
                                                    </div>
                                                </div>
                                                <div className="flex items-center gap-3 shrink-0">
                                                    <div className="text-right text-xs sm:text-sm text-stone-600 tabular-nums">
                                                        <p className="font-semibold text-stone-900">
                                                            {Math.round(item.calories)} kcal
                                                        </p>
                                                        <p>{Math.round(item.protein)}g pro</p>
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            addToPlate({
                                                                id: item.id,
                                                                item: item.item,
                                                                dining_hall: item.dining_hall,
                                                                station: item.station,
                                                                calories: item.calories,
                                                                protein_g: item.protein,
                                                                carbs_g: item.carbs ?? null,
                                                                fat_g: item.fat ?? null,
                                                            })
                                                        }
                                                        aria-label={`Add ${item.item} to plate`}
                                                        className={`h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1 transition-colors ${
                                                            isOnPlate(item.id)
                                                                ? 'bg-red-50 text-[#881C1C] border-red-200'
                                                                : 'bg-white text-stone-700 border-stone-200 hover:border-[#881C1C]'
                                                        }`}
                                                    >
                                                        <Utensils className="w-3 h-3" />
                                                        {isOnPlate(item.id) ? '+1' : 'Plate'}
                                                    </button>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            ))}

                        {!loading && mealPlans.length > 0 && (
                            <div className="flex gap-2.5 items-start p-4 bg-stone-100 text-stone-700 rounded-xl text-xs sm:text-sm">
                                <Info className="w-4 h-4 shrink-0 mt-0.5 text-stone-500" />
                                <p>
                                    Suggestions are computed directly from your remaining daily targets and saved dietary restrictions. Logging a plate updates your remaining budget immediately.
                                </p>
                            </div>
                        )}
                    </div>
                </div>
            </main>
        </AppShell>
    );
}
