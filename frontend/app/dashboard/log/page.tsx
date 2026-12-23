'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
    AlertCircle,
    ArrowLeft,
    Calendar,
    CheckCircle2,
    Filter,
    Loader2,
    PlusCircle,
    Search,
    Trash2,
    Utensils,
    X,
} from 'lucide-react';
import { useSession } from '@/lib/auth-client';
import {
    backendApiUrl,
    getCurrentUmassMeal,
    getLocalDateString,
    type FilterOptionsDTO,
    type FoodItemDTO,
} from '@/lib/api';
import { AppShell } from '@/components/app-shell';
import { PageLoader } from '@/components/page-loader';
import { usePlate } from '@/components/plate-provider';

type LogEntry = {
    id: number;
    item: string;
    calories: number;
    protein_g: number;
    mealtime: string;
};

const MEAL_OPTIONS = ['Breakfast', 'Lunch', 'Dinner', "Grab' n Go", 'Late Night'] as const;

export default function FoodLogPage() {
    const router = useRouter();
    const { data: session, isPending } = useSession();
    const userId = session?.user?.id ?? null;
    const { addItem: addToPlate, hasItem: isOnPlate } = usePlate();

    const [loading, setLoading] = useState(false);
    const [loggingItemId, setLoggingItemId] = useState<number | null>(null);
    const [submittingCustom, setSubmittingCustom] = useState(false);
    const [deletingLogId, setDeletingLogId] = useState<number | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [logStatus, setLogStatus] = useState<string | null>(null);
    const [hasSearched, setHasSearched] = useState(false);

    const [viewMode, setViewMode] = useState<'search' | 'custom'>('search');

    const [searchTerm, setSearchTerm] = useState('');
    const [results, setResults] = useState<FoodItemDTO[]>([]);
    const [dailyLog, setDailyLog] = useState<LogEntry[]>([]);

    const [customName, setCustomName] = useState('');
    const [customCals, setCustomCals] = useState('');
    const [customProtein, setCustomProtein] = useState('');

    const [showFilters, setShowFilters] = useState(false);
    const [filterOptions, setFilterOptions] = useState<FilterOptionsDTO | null>(null);
    const [selectedHall, setSelectedHall] = useState('');
    const [selectedMealFilter, setSelectedMealFilter] = useState('');
    const [selectedDiet, setSelectedDiet] = useState('');
    const [minCal, setMinCal] = useState('');
    const [maxCal, setMaxCal] = useState('');

    const [mealType, setMealType] = useState<string>(() => getCurrentUmassMeal());
    const [logDate, setLogDate] = useState<string>(() => getLocalDateString());

    const totalCalories = dailyLog.reduce((sum, entry) => sum + (entry.calories || 0), 0);
    const totalProtein = dailyLog.reduce((sum, entry) => sum + (entry.protein_g || 0), 0);

    useEffect(() => {
        if (!isPending && !userId) {
            router.replace('/login');
        }
    }, [isPending, userId, router]);

    const fetchDailyLog = useCallback(async (uid: string, dateStr: string) => {
        try {
            const res = await fetch(backendApiUrl(`users/${uid}/log?date_str=${dateStr}`));
            if (res.ok) {
                setDailyLog(await res.json());
            }
        } catch {
            // Leave existing log visible if background refresh fails.
        }
    }, []);

    useEffect(() => {
        if (!userId) return;
        let cancelled = false;
        fetch(backendApiUrl('food/options'))
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
                if (!cancelled && data) setFilterOptions(data);
            })
            .catch(() => {});
        fetch(backendApiUrl(`users/${userId}/log?date_str=${logDate}`))
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
                if (!cancelled && data) setDailyLog(data);
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, [userId, logDate]);

    useEffect(() => {
        if (!userId) return;
        const onLogUpdated = () => {
            void fetchDailyLog(userId, logDate);
        };
        window.addEventListener('minuteeats:log-updated', onLogUpdated);
        return () => window.removeEventListener('minuteeats:log-updated', onLogUpdated);
    }, [userId, logDate, fetchDailyLog]);

    if (isPending || !userId) {
        return <PageLoader label="Loading food log..." />;
    }

    const handleSearch = async (e?: React.FormEvent) => {
        e?.preventDefault();
        setLoading(true);
        setError(null);
        setLogStatus(null);
        setHasSearched(true);

        try {
            const params = new URLSearchParams();
            if (searchTerm.trim()) params.append('q', searchTerm.trim());
            if (selectedHall) params.append('dining_hall', selectedHall);
            if (selectedMealFilter) params.append('meal', selectedMealFilter);
            if (selectedDiet) params.append('diets', selectedDiet);
            if (minCal) params.append('min_calories', minCal);
            if (maxCal) params.append('max_calories', maxCal);
            params.append('limit', '50');

            const res = await fetch(backendApiUrl(`food/search?${params.toString()}`));
            if (!res.ok) throw new Error('Menu search failed. Please try again.');

            const data = await res.json();
            setResults(Array.isArray(data) ? data : data.results || []);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Search failed');
        } finally {
            setLoading(false);
        }
    };

    const handleLog = async (item: FoodItemDTO) => {
        setLoggingItemId(item.id);
        setLogStatus(null);
        setError(null);
        try {
            const res = await fetch(backendApiUrl(`users/${userId}/log-food`), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    item_name: item.item,
                    calories: item.calories ?? 0,
                    protein: item.protein_g ?? 0,
                    carbs: item.carbs_g ?? 0,
                    fat: item.fat_g ?? 0,
                    meal_type: mealType.toLowerCase(),
                    date: logDate,
                }),
            });
            if (!res.ok) throw new Error('Failed to log food item.');
            setLogStatus(`Logged ${item.item}`);
            await fetchDailyLog(userId, logDate);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to log food');
        } finally {
            setLoggingItemId(null);
        }
    };

    const handleCustomLog = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!customName.trim() || !customCals) {
            setError('Please enter an item name and calorie amount.');
            return;
        }
        setSubmittingCustom(true);
        setError(null);
        setLogStatus(null);

        try {
            const res = await fetch(backendApiUrl(`users/${userId}/log-food`), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    item_name: customName.trim(),
                    calories: parseFloat(customCals),
                    protein: customProtein ? parseFloat(customProtein) : 0,
                    meal_type: mealType.toLowerCase(),
                    date: logDate,
                }),
            });
            if (!res.ok) throw new Error('Failed to log custom item.');

            setLogStatus(`Logged custom item: ${customName.trim()}`);
            setCustomName('');
            setCustomCals('');
            setCustomProtein('');
            setViewMode('search');
            await fetchDailyLog(userId, logDate);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to log custom item');
        } finally {
            setSubmittingCustom(false);
        }
    };

    const handleDeleteLog = async (logId: number) => {
        setDeletingLogId(logId);
        try {
            const res = await fetch(backendApiUrl(`users/${userId}/log-food/${logId}`), {
                method: 'DELETE',
            });
            if (res.ok) {
                await fetchDailyLog(userId, logDate);
            }
        } finally {
            setDeletingLogId(null);
        }
    };

    const clearFilters = () => {
        setSelectedHall('');
        setSelectedMealFilter('');
        setSelectedDiet('');
        setMinCal('');
        setMaxCal('');
    };

    return (
        <AppShell>
            <main className="max-w-6xl w-full mx-auto px-4 py-6 sm:py-8 space-y-6">
                <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-stone-900">Food Log</h1>
                        <p className="text-sm text-stone-600 mt-0.5">Search UMass dining dishes or log custom meals.</p>
                    </div>

                    {/* Compact mobile daily summary pill */}
                    <div className="lg:hidden flex items-center justify-between gap-4 px-4 py-2.5 rounded-xl bg-[#881C1C] text-white">
                        <div>
                            <p className="text-[11px] uppercase tracking-wide text-red-100">Logged on {logDate}</p>
                            <p className="text-base font-bold tabular-nums">
                                {Math.round(totalCalories)} kcal &middot; {Math.round(totalProtein)}g protein
                            </p>
                        </div>
                        <span className="text-xs bg-white/15 px-2.5 py-1 rounded-full tabular-nums">
                            {dailyLog.length} {dailyLog.length === 1 ? 'item' : 'items'}
                        </span>
                    </div>
                </header>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                    <div className="lg:col-span-2 space-y-5">
                        {/* Meal & Date selector */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-white p-4 rounded-2xl border border-stone-200">
                            <div className="flex items-center justify-between sm:justify-start gap-2.5">
                                <label htmlFor="log-meal" className="text-sm font-medium text-stone-700 shrink-0">
                                    Log As
                                </label>
                                <select
                                    id="log-meal"
                                    value={mealType}
                                    onChange={(e) => setMealType(e.target.value)}
                                    className="flex-1 sm:flex-initial h-10 px-3 border border-stone-300 rounded-lg text-sm bg-white text-stone-900"
                                >
                                    {MEAL_OPTIONS.map((m) => (
                                        <option key={m} value={m}>
                                            {m}
                                        </option>
                                    ))}
                                </select>
                            </div>
                            <div className="flex items-center justify-between sm:justify-start gap-2.5">
                                <label htmlFor="log-date" className="text-sm font-medium text-stone-700 shrink-0">
                                    Date
                                </label>
                                <input
                                    id="log-date"
                                    type="date"
                                    value={logDate}
                                    onChange={(e) => setLogDate(e.target.value)}
                                    className="flex-1 sm:flex-initial h-10 px-3 border border-stone-300 rounded-lg text-sm bg-white text-stone-900"
                                />
                            </div>
                        </div>

                        {logStatus && (
                            <div className="p-3.5 bg-emerald-50 text-emerald-800 rounded-xl text-sm border border-emerald-200 flex items-center gap-2">
                                <CheckCircle2 className="w-4 h-4 shrink-0" />
                                <span>{logStatus}</span>
                            </div>
                        )}
                        {error && (
                            <div
                                role="alert"
                                className="p-3.5 bg-red-50 text-red-700 rounded-xl text-sm border border-red-200 flex items-center gap-2"
                            >
                                <AlertCircle className="w-4 h-4 shrink-0" />
                                <span>{error}</span>
                            </div>
                        )}

                        {viewMode === 'search' ? (
                            <div className="space-y-5">
                                <div className="bg-white p-4 sm:p-5 rounded-2xl border border-stone-200 space-y-4">
                                    <form onSubmit={handleSearch} className="space-y-3">
                                        <div className="flex flex-col sm:flex-row gap-2">
                                            <input
                                                type="text"
                                                value={searchTerm}
                                                onChange={(e) => setSearchTerm(e.target.value)}
                                                placeholder="Search food (e.g., 'chicken')"
                                                className="flex-1 h-11 px-3.5 border border-stone-300 rounded-xl text-base sm:text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-[#881C1C]/30 focus:border-[#881C1C]"
                                            />
                                            <select
                                                aria-label="Dining hall filter"
                                                value={selectedHall}
                                                onChange={(e) => setSelectedHall(e.target.value)}
                                                className="h-11 sm:w-44 px-3 border border-stone-300 rounded-xl bg-white text-sm text-stone-900"
                                            >
                                                <option value="">All Dining Halls</option>
                                                {filterOptions?.dining_halls.map((h) => (
                                                    <option key={h} value={h}>
                                                        {h}
                                                    </option>
                                                ))}
                                            </select>
                                            <div className="flex gap-2">
                                                <button
                                                    type="button"
                                                    onClick={() => setShowFilters((v) => !v)}
                                                    aria-label="Toggle advanced filters"
                                                    className={`h-11 px-3.5 rounded-xl border inline-flex items-center justify-center gap-1.5 text-sm font-medium transition-colors ${
                                                        showFilters
                                                            ? 'bg-stone-100 border-stone-400 text-stone-900'
                                                            : 'border-stone-300 text-stone-700 hover:bg-stone-50'
                                                    }`}
                                                >
                                                    <Filter className="w-4 h-4" />
                                                    <span className="sm:hidden">Filters</span>
                                                </button>
                                                <button
                                                    type="submit"
                                                    disabled={loading}
                                                    className="flex-1 sm:flex-initial h-11 px-5 rounded-xl bg-[#881C1C] text-white hover:bg-[#6f1616] disabled:opacity-50 font-medium text-sm inline-flex items-center justify-center gap-1.5"
                                                >
                                                    {loading ? (
                                                        <Loader2 className="w-4 h-4 animate-spin" />
                                                    ) : (
                                                        <Search className="w-4 h-4" />
                                                    )}
                                                    Search
                                                </button>
                                            </div>
                                        </div>

                                        {showFilters && (
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-stone-100">
                                                <div className="space-y-1">
                                                    <label className="text-xs font-semibold text-stone-500 uppercase">
                                                        Meal Period
                                                    </label>
                                                    <select
                                                        value={selectedMealFilter}
                                                        onChange={(e) => setSelectedMealFilter(e.target.value)}
                                                        className="w-full h-10 px-3 border border-stone-300 rounded-lg text-sm bg-white"
                                                    >
                                                        <option value="">Any</option>
                                                        {filterOptions?.meals.map((m) => (
                                                            <option key={m} value={m}>
                                                                {m}
                                                            </option>
                                                        ))}
                                                    </select>
                                                </div>
                                                <div className="space-y-1">
                                                    <label className="text-xs font-semibold text-stone-500 uppercase">
                                                        Diet
                                                    </label>
                                                    <select
                                                        value={selectedDiet}
                                                        onChange={(e) => setSelectedDiet(e.target.value)}
                                                        className="w-full h-10 px-3 border border-stone-300 rounded-lg text-sm bg-white"
                                                    >
                                                        <option value="">Any</option>
                                                        {filterOptions?.diets.map((d) => (
                                                            <option key={d} value={d}>
                                                                {d}
                                                            </option>
                                                        ))}
                                                    </select>
                                                </div>
                                                <div className="space-y-1">
                                                    <label className="text-xs font-semibold text-stone-500 uppercase">
                                                        Min Calories
                                                    </label>
                                                    <input
                                                        type="number"
                                                        value={minCal}
                                                        onChange={(e) => setMinCal(e.target.value)}
                                                        placeholder="0"
                                                        className="w-full h-10 px-3 border border-stone-300 rounded-lg text-sm"
                                                    />
                                                </div>
                                                <div className="space-y-1">
                                                    <label className="text-xs font-semibold text-stone-500 uppercase">
                                                        Max Calories
                                                    </label>
                                                    <input
                                                        type="number"
                                                        value={maxCal}
                                                        onChange={(e) => setMaxCal(e.target.value)}
                                                        placeholder="2000"
                                                        className="w-full h-10 px-3 border border-stone-300 rounded-lg text-sm"
                                                    />
                                                </div>
                                                <div className="sm:col-span-2 flex justify-end">
                                                    <button
                                                        type="button"
                                                        onClick={clearFilters}
                                                        className="text-xs font-medium text-stone-500 hover:text-stone-900 inline-flex items-center gap-1"
                                                    >
                                                        <X className="w-3.5 h-3.5" />
                                                        Clear Filters
                                                    </button>
                                                </div>
                                            </div>
                                        )}
                                    </form>
                                </div>

                                <section className="space-y-3">
                                    {results.length === 0 ? (
                                        <div className="text-center py-10 px-4 border border-dashed border-stone-300 rounded-2xl bg-white">
                                            <p className="text-sm text-stone-600">
                                                {hasSearched
                                                    ? 'No dining hall items matched those filters.'
                                                    : 'Search for a dish or select a dining hall to browse items to log.'}
                                            </p>
                                        </div>
                                    ) : (
                                        <div className="grid gap-3">
                                            {results.map((item) => (
                                                <div
                                                    key={item.id}
                                                    className="border border-stone-200 rounded-xl p-4 bg-white flex items-start justify-between gap-4"
                                                >
                                                    <div className="min-w-0 space-y-1">
                                                        <div className="flex flex-wrap items-center gap-2">
                                                            <h3 className="font-semibold text-stone-900 text-sm sm:text-base">
                                                                {item.item}
                                                            </h3>
                                                            <span className="px-2 py-0.5 rounded-full bg-stone-100 text-stone-600 text-[11px] font-medium border border-stone-200">
                                                                {item.dining_hall}
                                                                {item.station ? ` · ${item.station}` : ''}
                                                            </span>
                                                        </div>
                                                        <div className="text-sm text-stone-600 flex items-center gap-2 tabular-nums">
                                                            <span className="font-medium text-stone-900">
                                                                {item.calories !== null ? Math.round(item.calories) : '—'} kcal
                                                            </span>
                                                            <span className="text-stone-300">&middot;</span>
                                                            <span>
                                                                {item.protein_g !== null ? Math.round(item.protein_g) : 0}g protein
                                                            </span>
                                                        </div>
                                                        {item.diet_types && item.diet_types.length > 0 && (
                                                            <div className="flex flex-wrap gap-1 pt-1">
                                                                {item.diet_types.map((diet) => (
                                                                    <span
                                                                        key={diet}
                                                                        className="text-[11px] font-medium text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full"
                                                                    >
                                                                        {diet}
                                                                    </span>
                                                                ))}
                                                            </div>
                                                        )}
                                                    </div>
                                                    <div className="flex items-center gap-1.5 shrink-0">
                                                        <button
                                                            type="button"
                                                            onClick={() => addToPlate(item)}
                                                            className={`h-10 px-3 rounded-lg border text-sm font-medium inline-flex items-center gap-1 transition-colors ${
                                                                isOnPlate(item.id)
                                                                    ? 'bg-red-50 text-[#881C1C] border-red-200'
                                                                    : 'bg-white text-stone-700 border-stone-300 hover:border-[#881C1C]'
                                                            }`}
                                                        >
                                                            <Utensils className="w-3.5 h-3.5" />
                                                            {isOnPlate(item.id) ? '+1' : 'Plate'}
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleLog(item)}
                                                            disabled={loggingItemId === item.id}
                                                            className="h-10 px-4 rounded-lg bg-stone-900 text-white hover:bg-[#881C1C] text-sm font-medium transition-colors inline-flex items-center gap-1.5 disabled:opacity-60"
                                                        >
                                                            {loggingItemId === item.id && (
                                                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                                            )}
                                                            Log
                                                        </button>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    )}

                                    <div className="flex justify-center pt-2">
                                        <button
                                            type="button"
                                            onClick={() => setViewMode('custom')}
                                            className="inline-flex items-center gap-2 h-11 px-5 rounded-full bg-white border border-stone-300 text-stone-700 text-sm font-medium hover:border-[#881C1C] hover:text-[#881C1C] transition-colors"
                                        >
                                            <PlusCircle className="w-4 h-4" />
                                            Can&apos;t find it? Add Custom Food
                                        </button>
                                    </div>
                                </section>
                            </div>
                        ) : (
                            <div className="bg-white p-5 sm:p-6 rounded-2xl border border-stone-200 space-y-6">
                                <div className="flex items-center gap-3 pb-4 border-b border-stone-100">
                                    <button
                                        type="button"
                                        onClick={() => setViewMode('search')}
                                        aria-label="Back to search"
                                        className="w-9 h-9 rounded-lg hover:bg-stone-100 text-stone-600 inline-flex items-center justify-center"
                                    >
                                        <ArrowLeft className="w-5 h-5" />
                                    </button>
                                    <h2 className="text-lg font-bold text-stone-900">Add Custom Item</h2>
                                </div>

                                <form onSubmit={handleCustomLog} className="space-y-5">
                                    <div className="space-y-1.5">
                                        <label htmlFor="custom-name" className="block text-sm font-medium text-stone-700">
                                            Item Name <span className="text-red-600">*</span>
                                        </label>
                                        <input
                                            id="custom-name"
                                            type="text"
                                            required
                                            value={customName}
                                            onChange={(e) => setCustomName(e.target.value)}
                                            placeholder="e.g. Homemade Sandwich"
                                            className="w-full h-11 px-3.5 border border-stone-300 rounded-xl text-base sm:text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-[#881C1C]/30 focus:border-[#881C1C]"
                                        />
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                        <div className="space-y-1.5">
                                            <label htmlFor="custom-cals" className="block text-sm font-medium text-stone-700">
                                                Calories (kcal) <span className="text-red-600">*</span>
                                            </label>
                                            <input
                                                id="custom-cals"
                                                type="number"
                                                min="0"
                                                step="any"
                                                required
                                                value={customCals}
                                                onChange={(e) => setCustomCals(e.target.value)}
                                                placeholder="0"
                                                className="w-full h-11 px-3.5 border border-stone-300 rounded-xl text-base sm:text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-[#881C1C]/30 focus:border-[#881C1C]"
                                            />
                                        </div>
                                        <div className="space-y-1.5">
                                            <label htmlFor="custom-pro" className="block text-sm font-medium text-stone-700">
                                                Protein (g, optional)
                                            </label>
                                            <input
                                                id="custom-pro"
                                                type="number"
                                                min="0"
                                                step="any"
                                                value={customProtein}
                                                onChange={(e) => setCustomProtein(e.target.value)}
                                                placeholder="0"
                                                className="w-full h-11 px-3.5 border border-stone-300 rounded-xl text-base sm:text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-[#881C1C]/30 focus:border-[#881C1C]"
                                            />
                                        </div>
                                    </div>

                                    <div className="flex flex-col-reverse sm:flex-row gap-3 pt-2">
                                        <button
                                            type="button"
                                            onClick={() => setViewMode('search')}
                                            className="h-11 px-5 rounded-xl border border-stone-300 text-stone-700 font-medium text-sm hover:bg-stone-50"
                                        >
                                            Cancel
                                        </button>
                                        <button
                                            type="submit"
                                            disabled={submittingCustom}
                                            className="flex-1 h-11 px-5 rounded-xl bg-[#881C1C] text-white font-medium text-sm hover:bg-[#6f1616] inline-flex items-center justify-center gap-2 disabled:opacity-60"
                                        >
                                            {submittingCustom && <Loader2 className="w-4 h-4 animate-spin" />}
                                            Add to Log
                                        </button>
                                    </div>
                                </form>
                            </div>
                        )}
                    </div>

                    {/* Daily Log Sidebar */}
                    <aside className="lg:col-span-1">
                        <div className="lg:sticky lg:top-20 bg-white rounded-2xl border border-stone-200 overflow-hidden">
                            <div className="bg-[#881C1C] px-5 py-4 text-white">
                                <h2 className="font-semibold text-base flex items-center gap-2">
                                    <Calendar className="w-4 h-4" />
                                    Today&apos;s Summary
                                </h2>
                                <p className="text-red-100 text-xs mt-0.5 tabular-nums">{logDate}</p>
                            </div>

                            <div className="p-5 grid grid-cols-2 divide-x divide-stone-100 text-center border-b border-stone-100">
                                <div>
                                    <div className="text-3xl font-bold text-stone-900 tabular-nums">
                                        {Math.round(totalCalories)}
                                    </div>
                                    <div className="text-[11px] font-medium text-stone-500 uppercase tracking-wide mt-0.5">
                                        Calories
                                    </div>
                                </div>
                                <div>
                                    <div className="text-3xl font-bold text-stone-900 tabular-nums">
                                        {Math.round(totalProtein)}g
                                    </div>
                                    <div className="text-[11px] font-medium text-stone-500 uppercase tracking-wide mt-0.5">
                                        Protein
                                    </div>
                                </div>
                            </div>

                            <div className="p-3 bg-stone-50 max-h-[420px] overflow-y-auto space-y-2">
                                {dailyLog.length === 0 ? (
                                    <p className="text-center text-sm text-stone-500 py-5">No items logged for this day.</p>
                                ) : (
                                    dailyLog.map((log) => (
                                        <div
                                            key={log.id}
                                            className="bg-white p-3 rounded-xl border border-stone-200 flex items-center justify-between gap-2"
                                        >
                                            <div className="min-w-0">
                                                <p className="font-medium text-stone-800 text-sm truncate">{log.item}</p>
                                                <p className="text-xs text-stone-500 capitalize tabular-nums">
                                                    {log.mealtime} &middot; {Math.round(log.calories)} kcal
                                                </p>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => handleDeleteLog(log.id)}
                                                disabled={deletingLogId === log.id}
                                                aria-label={`Remove ${log.item}`}
                                                className="w-8 h-8 shrink-0 rounded-lg text-stone-400 hover:text-red-600 hover:bg-red-50 inline-flex items-center justify-center"
                                            >
                                                {deletingLogId === log.id ? (
                                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                                ) : (
                                                    <Trash2 className="w-3.5 h-3.5" />
                                                )}
                                            </button>
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>
                    </aside>
                </div>
            </main>
        </AppShell>
    );
}
