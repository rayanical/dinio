'use client';

import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useState,
} from 'react';
import { usePathname } from 'next/navigation';
import {
    Check,
    ChevronDown,
    ChevronUp,
    Loader2,
    Minus,
    Plus,
    Trash2,
    Utensils,
    X,
} from 'lucide-react';
import { useSession } from '@/lib/auth-client';
import {
    backendApiUrl,
    getCurrentUmassMeal,
    getLocalDateString,
    type PlateDishInput,
    type PlateItem,
} from '@/lib/api';

const STORAGE_KEY = 'minuteeats_plate_v1';
const MEAL_OPTIONS = ['Breakfast', 'Lunch', 'Dinner', "Grab' n Go", 'Late Night'] as const;

interface PlateTotals {
    calories: number;
    protein: number;
    carbs: number;
    fat: number;
    count: number;
}

interface PlateContextValue {
    items: PlateItem[];
    totals: PlateTotals;
    addItem: (dish: PlateDishInput, servings?: number) => void;
    updateServings: (id: number, servings: number) => void;
    removeItem: (id: number) => void;
    clearPlate: () => void;
    hasItem: (id: number) => boolean;
}

const PlateContext = createContext<PlateContextValue | null>(null);

export function usePlate(): PlateContextValue {
    const ctx = useContext(PlateContext);
    if (!ctx) {
        throw new Error('usePlate must be used within PlateProvider');
    }
    return ctx;
}

export function PlateProvider({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const { data: session } = useSession();
    const userId = session?.user?.id ?? null;

    const [items, setItems] = useState<PlateItem[]>([]);
    const [open, setOpen] = useState(false);
    const [mealType, setMealType] = useState<string>(() => getCurrentUmassMeal());
    const [logging, setLogging] = useState(false);
    const [loggedBanner, setLoggedBanner] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        void Promise.resolve().then(() => {
            if (cancelled) return;
            try {
                const raw = window.sessionStorage.getItem(STORAGE_KEY);
                if (!raw) return;
                const parsed = JSON.parse(raw) as PlateItem[];
                if (Array.isArray(parsed)) {
                    setItems(parsed);
                }
            } catch {
                // Ignore malformed storage.
            }
        });
        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        try {
            window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(items));
        } catch {
            // Ignore storage quota errors.
        }
    }, [items]);

    const addItem = useCallback((dish: PlateDishInput, servings = 1) => {
        setLoggedBanner(null);
        setError(null);
        setItems((prev) => {
            const existing = prev.find((p) => p.id === dish.id);
            if (existing) {
                return prev.map((p) =>
                    p.id === dish.id
                        ? { ...p, servings: Math.min(4, Number((p.servings + servings).toFixed(2))) }
                        : p,
                );
            }
            return [...prev, { ...dish, servings }];
        });
    }, []);

    const updateServings = useCallback((id: number, servings: number) => {
        const clamped = Math.max(0.5, Math.min(4, Number(servings.toFixed(2))));
        setItems((prev) => prev.map((p) => (p.id === id ? { ...p, servings: clamped } : p)));
    }, []);

    const removeItem = useCallback((id: number) => {
        setItems((prev) => {
            const next = prev.filter((p) => p.id !== id);
            if (next.length === 0) setOpen(false);
            return next;
        });
    }, []);

    const clearPlate = useCallback(() => {
        setItems([]);
        setOpen(false);
        setError(null);
    }, []);

    const hasItem = useCallback(
        (id: number) => items.some((p) => p.id === id),
        [items],
    );

    const totals = useMemo<PlateTotals>(() => {
        return items.reduce(
            (acc, item) => {
                acc.calories += (item.calories ?? 0) * item.servings;
                acc.protein += (item.protein_g ?? 0) * item.servings;
                acc.carbs += (item.carbs_g ?? 0) * item.servings;
                acc.fat += (item.fat_g ?? 0) * item.servings;
                acc.count += 1;
                return acc;
            },
            { calories: 0, protein: 0, carbs: 0, fat: 0, count: 0 },
        );
    }, [items]);

    const handleLogEntirePlate = async () => {
        if (!userId || items.length === 0 || logging) return;
        setLogging(true);
        setError(null);
        try {
            const today = getLocalDateString();
            for (const dish of items) {
                const label = dish.servings === 1 ? dish.item : `${dish.item} (${dish.servings}x)`;
                const res = await fetch(backendApiUrl(`users/${userId}/log-food`), {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        item_name: label,
                        meal_type: mealType.toLowerCase(),
                        calories: Math.round((dish.calories ?? 0) * dish.servings),
                        protein: Number(((dish.protein_g ?? 0) * dish.servings).toFixed(1)),
                        carbs: Number(((dish.carbs_g ?? 0) * dish.servings).toFixed(1)),
                        fat: Number(((dish.fat_g ?? 0) * dish.servings).toFixed(1)),
                        date: today,
                    }),
                });
                if (!res.ok) {
                    throw new Error(`Failed to log ${dish.item}`);
                }
            }
            const loggedCount = items.length;
            setItems([]);
            setOpen(false);
            setLoggedBanner(`Logged ${loggedCount} ${loggedCount === 1 ? 'item' : 'items'} to ${mealType}`);
            window.dispatchEvent(new CustomEvent('minuteeats:log-updated'));
            window.setTimeout(() => setLoggedBanner(null), 4000);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not log plate.');
        } finally {
            setLogging(false);
        }
    };

    const value = useMemo<PlateContextValue>(
        () => ({ items, totals, addItem, updateServings, removeItem, clearPlate, hasItem }),
        [items, totals, addItem, updateServings, removeItem, clearPlate, hasItem],
    );

    const hiddenRoute = pathname === '/' || pathname === '/login' || pathname === '/signup';
    const showTray = !hiddenRoute && (items.length > 0 || Boolean(loggedBanner));

    return (
        <PlateContext.Provider value={value}>
            {children}

            {showTray && (
                <div className="fixed bottom-[calc(4.25rem+env(safe-area-inset-bottom))] md:bottom-5 right-3 left-3 md:left-auto md:w-96 z-40">
                    {loggedBanner && items.length === 0 ? (
                        <div className="rounded-2xl bg-emerald-700 text-white px-4 py-3 shadow-lg flex items-center justify-between gap-2 text-sm font-medium">
                            <span className="inline-flex items-center gap-2">
                                <Check className="w-4 h-4 shrink-0" />
                                {loggedBanner}
                            </span>
                            <button
                                type="button"
                                onClick={() => setLoggedBanner(null)}
                                aria-label="Dismiss notification"
                                className="p-1 rounded-md hover:bg-white/15"
                            >
                                <X className="w-3.5 h-3.5" />
                            </button>
                        </div>
                    ) : (
                        <div className="rounded-2xl border border-stone-200 bg-white shadow-xl overflow-hidden">
                            {/* Expandable tray body */}
                            {open && (
                                <div className="border-b border-stone-200 bg-stone-50">
                                    <div className="px-4 py-2.5 bg-white border-b border-stone-100 flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-2">
                                            <span className="text-xs font-semibold uppercase tracking-wide text-stone-500">
                                                Meal
                                            </span>
                                            <select
                                                aria-label="Plate meal type"
                                                value={mealType}
                                                onChange={(e) => setMealType(e.target.value)}
                                                className="h-8 px-2.5 rounded-lg border border-stone-300 bg-white text-xs font-medium text-stone-900"
                                            >
                                                {MEAL_OPTIONS.map((m) => (
                                                    <option key={m} value={m}>
                                                        {m}
                                                    </option>
                                                ))}
                                            </select>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={clearPlate}
                                            className="text-xs font-medium text-stone-500 hover:text-red-600 inline-flex items-center gap-1"
                                        >
                                            <Trash2 className="w-3.5 h-3.5" />
                                            Clear
                                        </button>
                                    </div>

                                    <div className="max-h-60 overflow-y-auto p-3 space-y-2">
                                        {items.map((dish) => (
                                            <div
                                                key={dish.id}
                                                className="rounded-xl bg-white border border-stone-200 p-2.5 flex items-center justify-between gap-2"
                                            >
                                                <div className="min-w-0">
                                                    <p className="text-xs font-semibold text-stone-900 truncate">
                                                        {dish.item}
                                                    </p>
                                                    <p className="text-[11px] text-stone-500 truncate tabular-nums">
                                                        {dish.dining_hall} ·{' '}
                                                        {Math.round((dish.calories ?? 0) * dish.servings)} kcal ·{' '}
                                                        {Math.round((dish.protein_g ?? 0) * dish.servings)}g pro
                                                    </p>
                                                </div>
                                                <div className="flex items-center gap-1 shrink-0">
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            dish.servings <= 0.5
                                                                ? removeItem(dish.id)
                                                                : updateServings(dish.id, dish.servings - 0.5)
                                                        }
                                                        aria-label={`Decrease servings for ${dish.item}`}
                                                        className="w-7 h-7 rounded-md border border-stone-200 text-stone-700 hover:bg-stone-100 inline-flex items-center justify-center"
                                                    >
                                                        <Minus className="w-3 h-3" />
                                                    </button>
                                                    <span className="w-8 text-center text-xs font-semibold tabular-nums text-stone-900">
                                                        {dish.servings}x
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={() => updateServings(dish.id, dish.servings + 0.5)}
                                                        aria-label={`Increase servings for ${dish.item}`}
                                                        className="w-7 h-7 rounded-md border border-stone-200 text-stone-700 hover:bg-stone-100 inline-flex items-center justify-center"
                                                    >
                                                        <Plus className="w-3 h-3" />
                                                    </button>
                                                </div>
                                            </div>
                                        ))}
                                    </div>

                                    {error && (
                                        <p className="px-4 pb-2 text-xs text-red-600">{error}</p>
                                    )}

                                    <div className="px-3 pb-3 flex items-center justify-between gap-2 text-[11px] text-stone-600 tabular-nums">
                                        <span>Carbs: {Math.round(totals.carbs)}g</span>
                                        <span>Fat: {Math.round(totals.fat)}g</span>
                                    </div>
                                </div>
                            )}

                            {/* Compact summary bar */}
                            <div className="px-3.5 py-2.5 bg-stone-900 text-white flex items-center justify-between gap-2">
                                <button
                                    type="button"
                                    onClick={() => setOpen((v) => !v)}
                                    className="flex items-center gap-2.5 min-w-0 text-left flex-1"
                                >
                                    <span className="w-8 h-8 rounded-lg bg-[#881C1C] inline-flex items-center justify-center shrink-0">
                                        <Utensils className="w-4 h-4" />
                                    </span>
                                    <div className="min-w-0">
                                        <p className="text-xs font-semibold leading-tight flex items-center gap-1">
                                            My Plate ({totals.count})
                                            {open ? (
                                                <ChevronDown className="w-3.5 h-3.5 text-stone-400" />
                                            ) : (
                                                <ChevronUp className="w-3.5 h-3.5 text-stone-400" />
                                            )}
                                        </p>
                                        <p className="text-[11px] text-stone-300 tabular-nums truncate">
                                            {Math.round(totals.calories)} kcal · {Math.round(totals.protein)}g protein
                                        </p>
                                    </div>
                                </button>

                                {userId ? (
                                    <button
                                        type="button"
                                        onClick={handleLogEntirePlate}
                                        disabled={logging}
                                        className="h-9 px-3.5 rounded-lg bg-[#881C1C] hover:bg-[#a62222] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-60"
                                    >
                                        {logging && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                                        Log Plate
                                    </button>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={() => setOpen((v) => !v)}
                                        className="h-9 px-3 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-medium shrink-0"
                                    >
                                        {open ? 'Hide' : 'View'}
                                    </button>
                                )}
                            </div>
                        </div>
                    )}
                </div>
            )}
        </PlateContext.Provider>
    );
}
