'use client';

import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { usePathname } from 'next/navigation';
import {
    Check,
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
    open: boolean;
    setOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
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

export function PlateHeaderButton() {
    const { items, totals, open, setOpen } = usePlate();
    if (items.length === 0) return null;

    return (
        <button
            type="button"
            onClick={() => setOpen((prev) => !prev)}
            aria-expanded={open}
            aria-label={`Open My Plate (${totals.count} items)`}
            className={`inline-flex items-center gap-1.5 h-9 px-2.5 sm:px-3 rounded-lg text-xs font-semibold transition-colors shrink-0 ${
                open
                    ? 'bg-stone-900 text-white'
                    : 'bg-[#881C1C] hover:bg-[#6f1616] text-white'
            }`}
        >
            <Utensils className="w-3.5 h-3.5 shrink-0" />
            <span className="tabular-nums">Plate ({totals.count})</span>
            <span className="hidden sm:inline text-red-100 font-medium tabular-nums">
                · {Math.round(totals.calories)} kcal
            </span>
        </button>
    );
}

export function PlateProvider({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const { data: session } = useSession();
    const userId = session?.user?.id ?? null;

    const [items, setItems] = useState<PlateItem[]>([]);
    const hydratedRef = useRef(false);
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
                if (raw) {
                    const parsed = JSON.parse(raw) as PlateItem[];
                    if (Array.isArray(parsed) && parsed.length > 0) {
                        setItems(parsed);
                    }
                }
            } catch {
                // Ignore malformed storage.
            } finally {
                hydratedRef.current = true;
            }
        });
        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        if (!hydratedRef.current) return;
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
        () => ({ items, totals, open, setOpen, addItem, updateServings, removeItem, clearPlate, hasItem }),
        [items, totals, open, addItem, updateServings, removeItem, clearPlate, hasItem],
    );

    const hiddenRoute = pathname === '/' || pathname === '/login' || pathname === '/signup';
    const showDrawer = !hiddenRoute && open && items.length > 0;
    const showToast = !hiddenRoute && Boolean(loggedBanner) && items.length === 0;

    return (
        <PlateContext.Provider value={value}>
            {children}

            {/* Non-blocking success toast anchored below top header */}
            {showToast && (
                <div className="fixed top-16 right-3 left-3 md:left-auto md:right-4 md:w-96 z-50">
                    <div className="rounded-xl bg-emerald-700 text-white px-4 py-2.5 shadow-lg flex items-center justify-between gap-2 text-sm font-medium">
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
                </div>
            )}

            {/* Top-anchored My Plate popover drawer (never covers bottom nav or chat composer) */}
            {showDrawer && (
                <>
                    <div
                        className="fixed inset-0 z-40 bg-black/20"
                        onClick={() => setOpen(false)}
                        aria-hidden="true"
                    />
                    <div
                        role="dialog"
                        aria-label="My Plate"
                        className="fixed top-15 inset-x-3 md:left-auto md:right-4 md:w-96 z-50 rounded-2xl border border-stone-200 bg-white shadow-xl overflow-hidden"
                    >
                        <div className="px-4 py-3 bg-stone-900 text-white flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                                <Utensils className="w-4 h-4 text-red-300 shrink-0" />
                                <div className="min-w-0">
                                    <p className="text-sm font-semibold leading-tight">
                                        My Plate ({totals.count})
                                    </p>
                                    <p className="text-[11px] text-stone-300 tabular-nums">
                                        {Math.round(totals.calories)} kcal · {Math.round(totals.protein)}g pro ·{' '}
                                        {Math.round(totals.carbs)}g carbs · {Math.round(totals.fat)}g fat
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setOpen(false)}
                                aria-label="Close My Plate"
                                className="w-8 h-8 rounded-lg hover:bg-white/15 inline-flex items-center justify-center shrink-0"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        </div>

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

                        <div className="max-h-64 overflow-y-auto p-3 space-y-2 bg-stone-50">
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

                        {error && <p className="px-4 py-2 text-xs text-red-600 bg-red-50">{error}</p>}

                        <div className="p-3 bg-white border-t border-stone-100 flex items-center justify-between gap-2">
                            <span className="text-xs text-stone-600 tabular-nums">
                                <strong className="text-stone-900">{Math.round(totals.calories)} kcal</strong> ·{' '}
                                <strong className="text-stone-900">{Math.round(totals.protein)}g</strong> pro
                            </span>
                            {userId && (
                                <button
                                    type="button"
                                    onClick={handleLogEntirePlate}
                                    disabled={logging}
                                    className="h-9 px-4 rounded-lg bg-[#881C1C] hover:bg-[#6f1616] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-60"
                                >
                                    {logging && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                                    Log Plate
                                </button>
                            )}
                        </div>
                    </div>
                </>
            )}
        </PlateContext.Provider>
    );
}
