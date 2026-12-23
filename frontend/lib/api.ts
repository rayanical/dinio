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

export interface FoodItemDTO {
    id: number;
    item: string;
    dining_hall: string;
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

export interface MacroSummaryDTO {
    total: number;
    target: number;
}

export interface DailyHistoryItemDTO {
    id: number;
    item: string;
    calories: number;
    protein: number;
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
