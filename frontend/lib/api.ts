/**
 * Client-side helpers for talking to the FastAPI backend through the same-origin
 * Next.js proxy (/api/backend/*). Keeps auth enforcement and backend URLs server-side.
 */

export function backendApiUrl(path: string): string {
    const clean = path.replace(/^\/+/, '');
    return `/api/backend/${clean}`;
}

export function getLocalDateString(d: Date = new Date()): string {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

export function getCurrentUmassMeal(now: Date = new Date()): 'Breakfast' | 'Lunch' | 'Dinner' | 'Late Night' {
    try {
        const hourStr = new Intl.DateTimeFormat('en-US', {
            timeZone: 'America/New_York',
            hour: 'numeric',
            hour12: false,
        }).format(now);
        const hour = Number(hourStr);
        if (hour >= 6 && hour < 11) return 'Breakfast';
        if (hour >= 11 && hour < 16) return 'Lunch';
        if (hour >= 16 && hour < 21) return 'Dinner';
        return 'Late Night';
    } catch {
        return 'Dinner';
    }
}

export interface FoodItemDTO {
    id: number;
    item: string;
    dining_hall: string;
    station?: string | null;
    calories: number | null;
    serving_size?: string | null;
    protein_g: number | null;
    carbs_g?: number | null;
    fat_g?: number | null;
    sugars_g?: number | null;
    availability_today: string[] | null;
    diet_types: string[] | null;
    allergens: string[] | null;
}

export interface FilterOptionsDTO {
    dining_halls: string[];
    meals: string[];
    diets: string[];
}

export interface MenuStatsDTO {
    total_items: number;
    halls: Record<string, number>;
    last_updated: string | null;
    sample_items: Array<{
        id: number;
        item: string;
        dining_hall: string;
        station?: string | null;
        calories: number | null;
        protein_g: number | null;
        diet_types: string[];
    }>;
}

export interface MacroSummaryDTO {
    total: number;
    target: number;
}

export interface DailyHistoryItemDTO {
    id: number;
    item: string;
    calories: number;
    protein: number;
    carbs?: number;
    fat?: number;
    meal: string;
}

export interface DailySummaryDTO {
    status: string;
    date: string;
    goal: string | null;
    calories: MacroSummaryDTO;
    protein: MacroSummaryDTO;
    carbs?: MacroSummaryDTO;
    fat?: MacroSummaryDTO;
    history: DailyHistoryItemDTO[];
}
