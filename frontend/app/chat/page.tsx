'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
    AlertCircle,
    Award,
    Check,
    ChevronDown,
    ChevronUp,
    Clock,
    Loader2,
    Minus,
    Plus,
    RotateCcw,
    Send,
    SlidersHorizontal,
    Sparkles,
    Square,
    Utensils,
    X,
} from 'lucide-react';
import { useSession } from '@/lib/auth-client';
import {
    backendApiUrl,
    getCurrentUmassMeal,
    getLocalDateString,
    type BestHallResponseDTO,
    type LogProposalDTO,
    type LogProposalItemDTO,
    type ProfileProposalDTO,
} from '@/lib/api';
import { BRAND } from '@/lib/brand';
import { AppShell } from '@/components/app-shell';
import { PageLoader } from '@/components/page-loader';
import { usePlate } from '@/components/plate-provider';

type ChatDishCard = {
    id: number;
    item: string;
    dining_hall: string;
    station?: string | null;
    calories: number | null;
    protein_g: number | null;
    carbs_g?: number | null;
    fat_g?: number | null;
    diet_types?: string[];
    availability_today?: string[];
};

type ChatMessage = {
    id: string;
    role: 'user' | 'assistant';
    text: string;
    items?: ChatDishCard[];
    logProposal?: LogProposalDTO;
    profileProposal?: ProfileProposalDTO;
    followups?: string[];
};

const DINING_HALLS = ['Berkshire', 'Worcester', 'Hampshire', 'Franklin'] as const;
const MEALS = ['Breakfast', 'Lunch', 'Dinner', "Grab' n Go", 'Late Night'] as const;
const SUGGESTED_PROMPTS = [
    "What's high in protein at Worcester for dinner?",
    'Show me vegan options under 500 calories today',
    'I just ate 2 servings of chicken at Worcester',
] as const;

function makeWelcomeMessage(): ChatMessage {
    return {
        id: 'welcome',
        role: 'assistant',
        text: `Hi! I'm ${BRAND.name}. Ask about today's UMass dining hall menus, protein picks, or tell me what you ate to log it.`,
    };
}

function LogProposalCard({
    proposal,
    userId,
    defaultMeal,
}: {
    proposal: LogProposalDTO;
    userId: string;
    defaultMeal: string;
}) {
    const [items, setItems] = useState<LogProposalItemDTO[]>(proposal.items);
    const [meal, setMeal] = useState<string>(proposal.meal || defaultMeal);
    const [submitting, setSubmitting] = useState(false);
    const [logged, setLogged] = useState(false);
    const [errMsg, setErrMsg] = useState<string | null>(null);

    const adjustServings = (idx: number, delta: number) => {
        setItems((prev) =>
            prev.map((it, i) => {
                if (i !== idx) return it;
                const nextServings = Math.max(0.5, Math.min(6, Number((it.servings + delta).toFixed(2))));
                const unitCal = it.unit_calories ?? (it.servings > 0 ? it.calories / it.servings : it.calories);
                const unitPro = it.unit_protein_g ?? (it.servings > 0 ? it.protein_g / it.servings : it.protein_g);
                const unitCarbs = it.unit_carbs_g ?? (it.servings > 0 ? it.carbs_g / it.servings : it.carbs_g);
                const unitFat = it.unit_fat_g ?? (it.servings > 0 ? it.fat_g / it.servings : it.fat_g);
                return {
                    ...it,
                    servings: nextServings,
                    calories: Number((unitCal * nextServings).toFixed(1)),
                    protein_g: Number((unitPro * nextServings).toFixed(1)),
                    carbs_g: Number((unitCarbs * nextServings).toFixed(1)),
                    fat_g: Number((unitFat * nextServings).toFixed(1)),
                };
            }),
        );
    };

    const totalCal = Math.round(items.reduce((s, i) => s + i.calories, 0));
    const totalPro = Math.round(items.reduce((s, i) => s + i.protein_g, 0));

    const handleConfirm = async () => {
        setSubmitting(true);
        setErrMsg(null);
        try {
            const today = getLocalDateString();
            for (const item of items) {
                const label = item.servings === 1 ? item.item : `${item.item} (${item.servings}x)`;
                const res = await fetch(backendApiUrl(`users/${userId}/log-food`), {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        item_name: label,
                        meal_type: meal.toLowerCase(),
                        calories: Math.round(item.calories),
                        protein: Number(item.protein_g.toFixed(1)),
                        carbs: Number(item.carbs_g.toFixed(1)),
                        fat: Number(item.fat_g.toFixed(1)),
                        date: today,
                    }),
                });
                if (!res.ok) throw new Error(`Could not log ${item.item}`);
            }
            setLogged(true);
            window.dispatchEvent(new CustomEvent('minuteeats:log-updated'));
        } catch (err) {
            setErrMsg(err instanceof Error ? err.message : 'Failed to log meal');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="max-w-full sm:max-w-xl rounded-2xl border border-stone-200 bg-white p-3.5 space-y-3 shadow-xs">
            <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-[#881C1C]">
                    Ready to Log
                </span>
                <select
                    aria-label="Meal type for log proposal"
                    value={meal}
                    disabled={logged}
                    onChange={(e) => setMeal(e.target.value)}
                    className="h-8 px-2.5 rounded-lg border border-stone-300 bg-white text-xs font-medium text-stone-800 disabled:opacity-60"
                >
                    {MEALS.map((m) => (
                        <option key={m} value={m}>
                            {m}
                        </option>
                    ))}
                </select>
            </div>

            <div className="space-y-2">
                {items.map((item, idx) => (
                    <div
                        key={`${item.id}-${idx}`}
                        className="flex items-center justify-between gap-2 rounded-xl bg-stone-50 border border-stone-200/80 px-3 py-2"
                    >
                        <div className="min-w-0">
                            <p className="text-xs font-semibold text-stone-900 truncate">{item.item}</p>
                            <p className="text-[11px] text-stone-500 truncate tabular-nums">
                                {item.dining_hall} · {Math.round(item.calories)} kcal · {Math.round(item.protein_g)}g pro
                            </p>
                        </div>
                        {!logged && (
                            <div className="flex items-center gap-1 shrink-0">
                                <button
                                    type="button"
                                    onClick={() => adjustServings(idx, -0.5)}
                                    disabled={item.servings <= 0.5}
                                    aria-label={`Decrease servings of ${item.item}`}
                                    className="w-7 h-7 rounded-md border border-stone-200 bg-white text-stone-700 hover:bg-stone-100 inline-flex items-center justify-center disabled:opacity-40"
                                >
                                    <Minus className="w-3 h-3" />
                                </button>
                                <span className="w-8 text-center text-xs font-semibold tabular-nums text-stone-900">
                                    {item.servings}x
                                </span>
                                <button
                                    type="button"
                                    onClick={() => adjustServings(idx, 0.5)}
                                    aria-label={`Increase servings of ${item.item}`}
                                    className="w-7 h-7 rounded-md border border-stone-200 bg-white text-stone-700 hover:bg-stone-100 inline-flex items-center justify-center"
                                >
                                    <Plus className="w-3 h-3" />
                                </button>
                            </div>
                        )}
                    </div>
                ))}
            </div>

            {errMsg && <p className="text-xs text-red-600">{errMsg}</p>}

            <div className="flex items-center justify-between gap-3 pt-1">
                <span className="text-xs font-medium text-stone-700 tabular-nums">
                    Total: <strong className="text-stone-900">{totalCal} kcal</strong> ·{' '}
                    <strong className="text-stone-900">{totalPro}g</strong> protein
                </span>
                <button
                    type="button"
                    onClick={handleConfirm}
                    disabled={submitting || logged}
                    className={`h-9 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                        logged
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-[#881C1C] hover:bg-[#6f1616] text-white'
                    }`}
                >
                    {submitting ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : logged ? (
                        <Check className="w-3.5 h-3.5" />
                    ) : (
                        <Plus className="w-3.5 h-3.5" />
                    )}
                    {logged ? `Logged to ${meal}` : 'Confirm & Log'}
                </button>
            </div>
        </div>
    );
}

function ProfileProposalCard({
    proposal,
    userId,
}: {
    proposal: ProfileProposalDTO;
    userId: string;
}) {
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState(false);
    const [dismissed, setDismissed] = useState(false);
    const [errMsg, setErrMsg] = useState<string | null>(null);

    if (dismissed) return null;

    const c = proposal.changes;
    const pills: Array<{ label: string; tone: 'add' | 'remove' | 'goal' }> = [];
    for (const d of c.add_dislikes || []) pills.push({ label: `+ Dislike: ${d}`, tone: 'add' });
    for (const d of c.remove_dislikes || []) pills.push({ label: `− Dislike: ${d}`, tone: 'remove' });
    for (const a of c.add_allergies || []) pills.push({ label: `+ Allergy: ${a}`, tone: 'add' });
    for (const a of c.remove_allergies || []) pills.push({ label: `− Allergy: ${a}`, tone: 'remove' });
    for (const d of c.add_diets || []) pills.push({ label: `+ Diet: ${d}`, tone: 'add' });
    for (const d of c.remove_diets || []) pills.push({ label: `− Diet: ${d}`, tone: 'remove' });
    for (const cu of c.add_liked_cuisines || []) pills.push({ label: `+ Cuisine: ${cu}`, tone: 'add' });
    for (const cu of c.remove_liked_cuisines || []) pills.push({ label: `− Cuisine: ${cu}`, tone: 'remove' });
    if (c.goal) pills.push({ label: `Goal → ${c.goal}`, tone: 'goal' });
    if (c.calories_target) pills.push({ label: `Calories → ${c.calories_target} kcal`, tone: 'goal' });
    if (c.protein_target) pills.push({ label: `Protein → ${c.protein_target}g`, tone: 'goal' });

    const handleSave = async () => {
        setSaving(true);
        setErrMsg(null);
        try {
            const res = await fetch(backendApiUrl(`users/${userId}/preferences`), {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(proposal.changes),
            });
            if (!res.ok) throw new Error('Could not save preferences.');
            setSaved(true);
        } catch (err) {
            setErrMsg(err instanceof Error ? err.message : 'Failed to save preferences');
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="max-w-full sm:max-w-xl rounded-2xl border border-stone-200 bg-white p-3.5 space-y-2.5 shadow-xs">
            <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-[#881C1C] shrink-0" />
                    <span className="text-xs font-semibold uppercase tracking-wide text-[#881C1C]">
                        Update Preferences?
                    </span>
                </div>
                {!saved && (
                    <button
                        type="button"
                        onClick={() => setDismissed(true)}
                        aria-label="Dismiss preference suggestion"
                        className="p-1 rounded-md text-stone-400 hover:text-stone-700 hover:bg-stone-100"
                    >
                        <X className="w-3.5 h-3.5" />
                    </button>
                )}
            </div>

            <p className="text-xs text-stone-700">{proposal.summary}</p>

            {pills.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                    {pills.map((pill) => (
                        <span
                            key={pill.label}
                            className={`px-2.5 py-1 rounded-full text-[11px] font-medium border ${
                                pill.tone === 'remove'
                                    ? 'bg-stone-100 text-stone-700 border-stone-200'
                                    : pill.tone === 'goal'
                                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                                      : 'bg-red-50 text-[#881C1C] border-red-200'
                            }`}
                        >
                            {pill.label}
                        </span>
                    ))}
                </div>
            )}

            {errMsg && <p className="text-xs text-red-600">{errMsg}</p>}

            <div className="flex items-center justify-end gap-2 pt-0.5">
                {!saved && (
                    <button
                        type="button"
                        onClick={() => setDismissed(true)}
                        disabled={saving}
                        className="h-8 px-3 rounded-lg border border-stone-200 bg-white text-stone-600 hover:bg-stone-50 text-xs font-medium"
                    >
                        Not now
                    </button>
                )}
                <button
                    type="button"
                    onClick={handleSave}
                    disabled={saving || saved}
                    className={`h-8 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                        saved
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-[#881C1C] hover:bg-[#6f1616] text-white'
                    }`}
                >
                    {saving ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : saved ? (
                        <Check className="w-3.5 h-3.5" />
                    ) : (
                        <Check className="w-3.5 h-3.5" />
                    )}
                    {saved ? 'Saved to Profile' : 'Save Preference'}
                </button>
            </div>
        </div>
    );
}

export default function ChatPage() {
    const router = useRouter();
    const { data: session, isPending } = useSession();
    const userId = session?.user?.id ?? null;
    const { addItem: addToPlate, hasItem: isOnPlate } = usePlate();

    const inputRef = useRef<HTMLTextAreaElement>(null);
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const abortRef = useRef<AbortController | null>(null);
    const msgCounterRef = useRef(0);
    const chatHydratedRef = useRef(false);

    const [messages, setMessages] = useState<ChatMessage[]>(() => [makeWelcomeMessage()]);
    const [input, setInput] = useState('');
    const [isStreaming, setIsStreaming] = useState(false);
    const [thinkingStatus, setThinkingStatus] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    const [selectedHalls, setSelectedHalls] = useState<string[]>([]);
    const [selectedMeals, setSelectedMeals] = useState<string[]>([]);
    const [filtersOpen, setFiltersOpen] = useState(false);

    const [bestHallOpen, setBestHallOpen] = useState(false);
    const [bestHallData, setBestHallData] = useState<BestHallResponseDTO | null>(null);
    const [bestHallLoading, setBestHallLoading] = useState(false);

    const [loggingDishId, setLoggingDishId] = useState<number | null>(null);
    const [loggedDishIds, setLoggedDishIds] = useState<Set<number>>(() => new Set());

    const currentMeal = getCurrentUmassMeal();

    useEffect(() => {
        if (!isPending && !userId) {
            router.replace('/login');
        }
    }, [isPending, userId, router]);

    useEffect(() => {
        if (!userId) return;
        let cancelled = false;
        void Promise.resolve().then(() => {
            if (cancelled) return;
            try {
                const raw = window.sessionStorage.getItem(`minuteeats_chat_${userId}`);
                if (raw) {
                    const parsed = JSON.parse(raw) as ChatMessage[];
                    if (Array.isArray(parsed) && parsed.length > 0) {
                        setMessages(parsed);
                    }
                }
            } catch {
                // Ignore malformed storage entries.
            } finally {
                chatHydratedRef.current = true;
            }
        });
        return () => {
            cancelled = true;
        };
    }, [userId]);

    useEffect(() => {
        if (!userId || !chatHydratedRef.current || messages.length === 0) return;
        try {
            window.sessionStorage.setItem(`minuteeats_chat_${userId}`, JSON.stringify(messages.slice(-30)));
        } catch {
            // Ignore storage quota errors.
        }
    }, [userId, messages]);

    useEffect(() => {
        const el = inputRef.current;
        if (!el) return;
        el.style.height = 'auto';
        el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
    }, [input]);

    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages, thinkingStatus]);

    if (isPending || !userId) {
        return <PageLoader label="Opening chat..." />;
    }

    const activeFilterCount = selectedHalls.length + selectedMeals.length;

    const toggleHall = (hall: string) => {
        setSelectedHalls((prev) => (prev.includes(hall) ? prev.filter((h) => h !== hall) : [...prev, hall]));
    };

    const toggleMeal = (meal: string) => {
        setSelectedMeals((prev) => (prev.includes(meal) ? prev.filter((m) => m !== meal) : [...prev, meal]));
    };

    const clearFilters = () => {
        setSelectedHalls([]);
        setSelectedMeals([]);
    };

    const toggleBestHall = async () => {
        if (bestHallOpen) {
            setBestHallOpen(false);
            return;
        }
        setBestHallOpen(true);
        if (bestHallData) return;
        setBestHallLoading(true);
        try {
            const res = await fetch(backendApiUrl('food/best-hall'));
            if (res.ok) {
                setBestHallData(await res.json());
            }
        } finally {
            setBestHallLoading(false);
        }
    };

    const resetChat = () => {
        abortRef.current?.abort();
        setIsStreaming(false);
        setThinkingStatus(null);
        setError(null);
        const fresh = [makeWelcomeMessage()];
        setMessages(fresh);
        try {
            window.sessionStorage.removeItem(`minuteeats_chat_${userId}`);
        } catch {}
    };

    const handleQuickLogDish = async (dish: ChatDishCard) => {
        setLoggingDishId(dish.id);
        setError(null);
        try {
            const mealChoice = (selectedMeals[0] || currentMeal).toLowerCase();
            const res = await fetch(backendApiUrl(`users/${userId}/log-food`), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    item_name: dish.item,
                    meal_type: mealChoice,
                    calories: dish.calories ?? 0,
                    protein: dish.protein_g ?? 0,
                    carbs: dish.carbs_g ?? 0,
                    fat: dish.fat_g ?? 0,
                    date: getLocalDateString(),
                }),
            });
            if (!res.ok) throw new Error('Could not log dish.');
            setLoggedDishIds((prev) => {
                const next = new Set(prev);
                next.add(dish.id);
                return next;
            });
            window.dispatchEvent(new CustomEvent('minuteeats:log-updated'));
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not log dish.');
        } finally {
            setLoggingDishId(null);
        }
    };

    const submitText = async (text: string) => {
        const trimmed = text.trim();
        if (!trimmed || isStreaming) return;

        setError(null);
        setInput('');

        msgCounterRef.current += 1;
        const userIdKey = `u-${msgCounterRef.current}`;
        msgCounterRef.current += 1;
        const assistantId = `a-${msgCounterRef.current}`;
        const userMsg: ChatMessage = { id: userIdKey, role: 'user', text: trimmed };
        const assistantPlaceholder: ChatMessage = { id: assistantId, role: 'assistant', text: '' };

        const historyPayload = [...messages, userMsg]
            .filter((m) => m.id !== 'welcome')
            .map((m) => ({
                id: m.id,
                role: m.role,
                parts: [{ type: 'text', text: m.text }],
            }));

        setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);
        setIsStreaming(true);
        setThinkingStatus(
            selectedHalls.length > 0
                ? `Checking ${selectedHalls.join(', ')}...`
                : 'Checking UMass dining menus...',
        );

        const controller = new AbortController();
        abortRef.current = controller;

        try {
            const hasFilters = selectedHalls.length > 0 || selectedMeals.length > 0;
            const res = await fetch('/api/ai-chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: controller.signal,
                body: JSON.stringify({
                    messages: historyPayload,
                    filters: hasFilters
                        ? { dining_halls: selectedHalls, meals: selectedMeals }
                        : undefined,
                    stream_events: true,
                }),
            });

            if (!res.ok) {
                const msg = await res.text();
                throw new Error(msg || `Assistant returned ${res.status}`);
            }

            if (!res.body) {
                throw new Error('Empty response stream.');
            }

            const contentType = res.headers.get('content-type') || '';
            const isNdjson = contentType.includes('ndjson');
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';

            const appendDelta = (delta: string) => {
                setThinkingStatus(null);
                setMessages((prev) =>
                    prev.map((m) => (m.id === assistantId ? { ...m, text: m.text + delta } : m)),
                );
            };

            const attachItems = (items: ChatDishCard[]) => {
                setMessages((prev) =>
                    prev.map((m) => (m.id === assistantId ? { ...m, items } : m)),
                );
            };

            const attachProposal = (proposal: LogProposalDTO) => {
                setMessages((prev) =>
                    prev.map((m) => (m.id === assistantId ? { ...m, logProposal: proposal } : m)),
                );
            };

            const attachProfileProposal = (proposal: ProfileProposalDTO) => {
                setMessages((prev) =>
                    prev.map((m) => (m.id === assistantId ? { ...m, profileProposal: proposal } : m)),
                );
            };

            const attachFollowups = (suggestions: string[]) => {
                setMessages((prev) =>
                    prev.map((m) => (m.id === assistantId ? { ...m, followups: suggestions } : m)),
                );
            };

            const handleNdjsonLine = (line: string) => {
                try {
                    const evt = JSON.parse(line) as
                        | { type: 'status'; text: string }
                        | { type: 'items'; items: ChatDishCard[] }
                        | { type: 'log_proposal'; proposal: LogProposalDTO }
                        | { type: 'profile_proposal'; proposal: ProfileProposalDTO }
                        | { type: 'followups'; suggestions: string[] }
                        | { type: 'delta'; text: string };
                    if (evt.type === 'status') {
                        setThinkingStatus(evt.text);
                    } else if (evt.type === 'items' && Array.isArray(evt.items)) {
                        attachItems(evt.items);
                    } else if (evt.type === 'log_proposal' && evt.proposal) {
                        attachProposal(evt.proposal);
                    } else if (evt.type === 'profile_proposal' && evt.proposal) {
                        attachProfileProposal(evt.proposal);
                    } else if (evt.type === 'followups' && Array.isArray(evt.suggestions)) {
                        attachFollowups(evt.suggestions);
                    } else if (evt.type === 'delta' && evt.text) {
                        appendDelta(evt.text);
                    }
                } catch {
                    appendDelta(line);
                }
            };

            while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                const chunk = decoder.decode(value, { stream: true });

                if (!isNdjson) {
                    appendDelta(chunk);
                    continue;
                }

                buffer += chunk;
                const lines = buffer.split('\n');
                buffer = lines.pop() ?? '';

                for (const rawLine of lines) {
                    const line = rawLine.trim();
                    if (!line) continue;
                    handleNdjsonLine(line);
                }
            }

            if (buffer.trim()) {
                if (isNdjson) {
                    handleNdjsonLine(buffer.trim());
                } else {
                    appendDelta(buffer);
                }
            }
        } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') {
                return;
            }
            const msg = err instanceof Error ? err.message : 'Unable to reach menu assistant.';
            setError(msg);
            setMessages((prev) =>
                prev.filter((m) => !(m.id === assistantId && !m.text)),
            );
        } finally {
            setIsStreaming(false);
            setThinkingStatus(null);
            abortRef.current = null;
            inputRef.current?.focus();
        }
    };

    const isCurrentMealSelected = selectedMeals.includes(currentMeal);

    return (
        <AppShell fullHeight>
            <div className="flex-1 min-h-0 flex flex-col max-w-4xl w-full mx-auto bg-white md:border-x md:border-stone-200">
                {/* Filter & quick controls bar */}
                <div className="border-b border-stone-200 bg-white px-4 py-2.5 shrink-0">
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 overflow-x-auto">
                            <button
                                type="button"
                                onClick={() => setFiltersOpen((prev) => !prev)}
                                className="inline-flex items-center gap-1.5 text-sm font-medium text-stone-700 hover:text-stone-900 min-h-9 shrink-0"
                            >
                                <SlidersHorizontal className="w-4 h-4 text-[#881C1C]" />
                                <span>Filters</span>
                                {activeFilterCount > 0 && (
                                    <span className="px-2 py-0.5 text-xs font-semibold rounded-full bg-red-50 text-[#881C1C] tabular-nums">
                                        {activeFilterCount}
                                    </span>
                                )}
                                {filtersOpen ? (
                                    <ChevronUp className="w-4 h-4 text-stone-400" />
                                ) : (
                                    <ChevronDown className="w-4 h-4 text-stone-400" />
                                )}
                            </button>

                            <button
                                type="button"
                                onClick={() => toggleMeal(currentMeal)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors shrink-0 ${
                                    isCurrentMealSelected
                                        ? 'bg-[#881C1C] text-white border-[#881C1C]'
                                        : 'bg-stone-50 text-stone-700 border-stone-200 hover:border-[#881C1C]'
                                }`}
                            >
                                <Clock className="w-3 h-3" />
                                {currentMeal}
                            </button>

                            <button
                                type="button"
                                onClick={toggleBestHall}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors shrink-0 ${
                                    bestHallOpen
                                        ? 'bg-stone-900 text-white border-stone-900'
                                        : 'bg-stone-50 text-stone-700 border-stone-200 hover:border-[#881C1C]'
                                }`}
                            >
                                <Award className="w-3 h-3" />
                                Best Hall
                            </button>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                            {activeFilterCount > 0 && (
                                <button
                                    type="button"
                                    onClick={clearFilters}
                                    className="inline-flex items-center gap-1 text-xs font-medium text-stone-500 hover:text-stone-800"
                                >
                                    <X className="w-3.5 h-3.5" />
                                    <span className="hidden sm:inline">Clear</span>
                                </button>
                            )}
                            {messages.length > 1 && (
                                <button
                                    type="button"
                                    onClick={resetChat}
                                    className="inline-flex items-center gap-1 text-xs font-medium text-stone-500 hover:text-stone-900 px-2 py-1 rounded-md hover:bg-stone-100"
                                    title="Start a new conversation"
                                >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                    <span className="hidden sm:inline">New chat</span>
                                </button>
                            )}
                        </div>
                    </div>

                    {bestHallOpen && (
                        <div className="mt-2.5 pt-2.5 border-t border-stone-100">
                            {bestHallLoading ? (
                                <div className="flex items-center gap-2 text-xs text-stone-500 py-1">
                                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#881C1C]" />
                                    Ranking dining halls for your profile...
                                </div>
                            ) : bestHallData?.winner ? (
                                <div className="rounded-xl bg-stone-50 border border-stone-200 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                                    <div className="min-w-0">
                                        <p className="text-xs font-semibold text-stone-900">
                                            Top pick right now:{' '}
                                            <span className="text-[#881C1C]">{bestHallData.winner}</span>
                                        </p>
                                        <p className="text-xs text-stone-600 mt-0.5">{bestHallData.reason}</p>
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (bestHallData.winner) {
                                                    setSelectedHalls([bestHallData.winner]);
                                                    setBestHallOpen(false);
                                                    submitText(`Best dishes at ${bestHallData.winner} right now`);
                                                }
                                            }}
                                            className="h-8 px-3 rounded-lg bg-[#881C1C] text-white text-xs font-medium hover:bg-[#6f1616]"
                                        >
                                            Ask about {bestHallData.winner}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setBestHallOpen(false)}
                                            aria-label="Close best hall summary"
                                            className="w-8 h-8 rounded-lg text-stone-500 hover:bg-stone-200/70 inline-flex items-center justify-center"
                                        >
                                            <X className="w-3.5 h-3.5" />
                                        </button>
                                    </div>
                                </div>
                            ) : (
                                <p className="text-xs text-stone-500 py-1">Unable to rank halls right now.</p>
                            )}
                        </div>
                    )}

                    {filtersOpen && (
                        <div className="mt-3 pt-3 border-t border-stone-100 space-y-2.5">
                            <div className="flex flex-wrap gap-1.5 items-center">
                                <span className="text-xs font-semibold uppercase tracking-wide text-stone-500 mr-1">
                                    Hall
                                </span>
                                {DINING_HALLS.map((hall) => (
                                    <button
                                        key={hall}
                                        type="button"
                                        onClick={() => toggleHall(hall)}
                                        className={`px-3 py-1.5 text-xs font-medium rounded-full border transition-colors ${
                                            selectedHalls.includes(hall)
                                                ? 'bg-[#881C1C] text-white border-[#881C1C]'
                                                : 'bg-white text-stone-700 border-stone-300 hover:border-[#881C1C]'
                                        }`}
                                    >
                                        {hall}
                                    </button>
                                ))}
                            </div>
                            <div className="flex flex-wrap gap-1.5 items-center">
                                <span className="text-xs font-semibold uppercase tracking-wide text-stone-500 mr-1">
                                    Meal
                                </span>
                                {MEALS.map((meal) => (
                                    <button
                                        key={meal}
                                        type="button"
                                        onClick={() => toggleMeal(meal)}
                                        className={`px-3 py-1.5 text-xs font-medium rounded-full border transition-colors ${
                                            selectedMeals.includes(meal)
                                                ? 'bg-[#881C1C] text-white border-[#881C1C]'
                                                : 'bg-white text-stone-700 border-stone-300 hover:border-[#881C1C]'
                                        }`}
                                    >
                                        {meal}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}
                </div>

                {/* Message stream */}
                <div className="flex-1 min-h-0 overflow-y-auto px-4 py-5 space-y-4 bg-stone-50">
                    {messages.map((m, idx) => {
                        const isLastAssistant = idx === messages.length - 1 && m.role === 'assistant';
                        const showThinking = isLastAssistant && isStreaming && !m.text && thinkingStatus;

                        return (
                            <div key={m.id} className="space-y-2">
                                <div className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                                    <div
                                        className={`max-w-[88%] sm:max-w-xl px-4 py-3 rounded-2xl text-sm leading-relaxed ${
                                            m.role === 'user'
                                                ? 'bg-[#881C1C] text-white whitespace-pre-wrap rounded-br-sm'
                                                : 'bg-white border border-stone-200 text-stone-900 rounded-bl-sm prose prose-sm prose-stone max-w-none prose-p:my-1.5 prose-ul:my-1.5 prose-ol:my-1.5 prose-li:my-0.5 prose-strong:text-stone-900'
                                        }`}
                                    >
                                        {showThinking ? (
                                            <div className="flex items-center gap-2 text-stone-600 not-prose">
                                                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#881C1C] shrink-0" />
                                                <span className="text-xs sm:text-sm">{thinkingStatus}</span>
                                            </div>
                                        ) : m.role === 'user' ? (
                                            <span>{m.text}</span>
                                        ) : (
                                            <>
                                                <ReactMarkdown
                                                    remarkPlugins={[remarkGfm]}
                                                    components={{
                                                        p: ({ children }) => <p className="my-1.5 last:mb-0 first:mt-0">{children}</p>,
                                                        ul: ({ children }) => <ul className="my-1.5 list-disc pl-4 space-y-1">{children}</ul>,
                                                        ol: ({ children }) => <ol className="my-1.5 list-decimal pl-4 space-y-1">{children}</ol>,
                                                        li: ({ children }) => <li className="leading-snug">{children}</li>,
                                                        strong: ({ children }) => <strong className="font-semibold text-stone-900">{children}</strong>,
                                                        table: ({ children }) => (
                                                            <div className="my-2 overflow-x-auto rounded-lg border border-stone-200">
                                                                <table className="w-full text-xs text-left border-collapse">{children}</table>
                                                            </div>
                                                        ),
                                                        thead: ({ children }) => <thead className="bg-stone-50 text-stone-600">{children}</thead>,
                                                        th: ({ children }) => <th className="px-2.5 py-1.5 font-semibold border-b border-stone-200 whitespace-nowrap">{children}</th>,
                                                        td: ({ children }) => <td className="px-2.5 py-1.5 border-b border-stone-100">{children}</td>,
                                                    }}
                                                >
                                                    {m.text}
                                                </ReactMarkdown>
                                                {isLastAssistant && isStreaming && (
                                                    <span className="inline-block w-1.5 h-4 ml-1 align-middle bg-[#881C1C] animate-pulse" />
                                                )}
                                            </>
                                        )}
                                    </div>
                                </div>

                                {/* Natural-language meal log confirmation card */}
                                {m.role === 'assistant' && m.logProposal && m.logProposal.items.length > 0 && (
                                    <LogProposalCard
                                        proposal={m.logProposal}
                                        userId={userId}
                                        defaultMeal={selectedMeals[0] || currentMeal}
                                    />
                                )}

                                {/* Preference update confirmation card */}
                                {m.role === 'assistant' && m.profileProposal && (
                                    <ProfileProposalCard proposal={m.profileProposal} userId={userId} />
                                )}

                                {/* Compact inline dish quick-log & plate cards */}
                                {m.role === 'assistant' && m.items && m.items.length > 0 && m.text && (
                                    <div className="flex gap-2 overflow-x-auto pb-1 max-w-full sm:max-w-2xl">
                                        {m.items.map((dish) => {
                                            const isLogged = loggedDishIds.has(dish.id);
                                            const isLogging = loggingDishId === dish.id;
                                            const onPlate = isOnPlate(dish.id);
                                            return (
                                                <div
                                                    key={dish.id}
                                                    className="shrink-0 w-60 rounded-xl border border-stone-200 bg-white p-3 flex flex-col justify-between gap-2"
                                                >
                                                    <div className="min-w-0">
                                                        <p className="text-xs font-semibold text-stone-900 line-clamp-1">
                                                            {dish.item}
                                                        </p>
                                                        <p className="text-[11px] text-stone-500 truncate mt-0.5">
                                                            {dish.dining_hall}
                                                            {dish.station ? ` · ${dish.station}` : ''}
                                                        </p>
                                                    </div>
                                                    <div className="flex items-center justify-between gap-1.5 pt-1.5 border-t border-stone-100">
                                                        <span className="text-[11px] text-stone-700 tabular-nums truncate">
                                                            {dish.calories !== null ? Math.round(dish.calories) : '—'} kcal ·{' '}
                                                            <strong>{dish.protein_g !== null ? Math.round(dish.protein_g) : 0}g</strong>
                                                        </span>
                                                        <div className="flex items-center gap-1 shrink-0">
                                                            <button
                                                                type="button"
                                                                onClick={() => addToPlate(dish)}
                                                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                                                                    onPlate
                                                                        ? 'bg-red-50 text-[#881C1C] border-red-200'
                                                                        : 'bg-white text-stone-700 border-stone-200 hover:border-[#881C1C]'
                                                                }`}
                                                            >
                                                                <Utensils className="w-2.5 h-2.5" />
                                                                {onPlate ? '+1' : 'Plate'}
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => handleQuickLogDish(dish)}
                                                                disabled={isLogging || isLogged}
                                                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors ${
                                                                    isLogged
                                                                        ? 'bg-emerald-50 text-emerald-700'
                                                                        : 'bg-stone-900 text-white hover:bg-[#881C1C]'
                                                                }`}
                                                            >
                                                                {isLogging ? (
                                                                    <Loader2 className="w-3 h-3 animate-spin" />
                                                                ) : isLogged ? (
                                                                    <Check className="w-3 h-3" />
                                                                ) : (
                                                                    <Plus className="w-3 h-3" />
                                                                )}
                                                                {isLogged ? 'Logged' : 'Log'}
                                                            </button>
                                                        </div>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}

                                {/* Smart follow-up chips under the latest completed assistant answer */}
                                {isLastAssistant && !isStreaming && m.followups && m.followups.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5 pt-1 max-w-full sm:max-w-2xl">
                                        {m.followups.map((suggestion) => (
                                            <button
                                                key={suggestion}
                                                type="button"
                                                onClick={() => submitText(suggestion)}
                                                className="text-left text-xs px-3 py-1.5 rounded-full bg-white border border-stone-200 text-stone-700 hover:border-[#881C1C] hover:text-[#881C1C] transition-colors"
                                            >
                                                {suggestion}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        );
                    })}

                    {messages.length === 1 && !isStreaming && (
                        <div className="pt-2 flex flex-wrap gap-2">
                            {SUGGESTED_PROMPTS.map((prompt) => (
                                <button
                                    key={prompt}
                                    type="button"
                                    onClick={() => submitText(prompt)}
                                    className="text-left text-xs sm:text-sm px-3.5 py-2 rounded-xl bg-white border border-stone-200 text-stone-700 hover:border-[#881C1C] hover:text-[#881C1C] transition-colors"
                                >
                                    {prompt}
                                </button>
                            ))}
                        </div>
                    )}

                    {error && (
                        <div
                            role="alert"
                            className="flex items-start gap-2.5 max-w-xl px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm"
                        >
                            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                            <div>
                                <p className="font-medium">Unable to reach the menu assistant</p>
                                <p className="text-xs text-red-600 mt-0.5">{error}</p>
                            </div>
                        </div>
                    )}

                    <div ref={messagesEndRef} />
                </div>

                {/* Composer */}
                <form
                    onSubmit={(e) => {
                        e.preventDefault();
                        submitText(input);
                    }}
                    className="p-3 sm:p-4 border-t border-stone-200 bg-white shrink-0"
                >
                    <div className="flex items-end gap-2">
                        <textarea
                            ref={inputRef}
                            rows={1}
                            value={input}
                            onChange={(e) => setInput(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey) {
                                    e.preventDefault();
                                    submitText(input);
                                }
                            }}
                            readOnly={isStreaming}
                            placeholder="Ask menus or say 'I just ate grilled chicken at Worcester'..."
                            className="flex-1 min-w-0 min-h-11 max-h-32 py-2.5 px-3.5 border border-stone-300 rounded-xl text-base sm:text-sm leading-snug text-stone-900 bg-stone-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#881C1C]/30 focus:border-[#881C1C] resize-none overflow-y-auto disabled:opacity-50"
                        />
                        {isStreaming ? (
                            <button
                                type="button"
                                onClick={() => abortRef.current?.abort()}
                                aria-label="Stop response"
                                className="h-11 px-4 rounded-xl border border-[#881C1C] text-[#881C1C] hover:bg-red-50 font-medium text-sm inline-flex items-center gap-1.5 shrink-0"
                            >
                                <Square className="w-3.5 h-3.5 fill-current" />
                                <span className="hidden sm:inline">Stop</span>
                            </button>
                        ) : (
                            <button
                                type="submit"
                                disabled={!input.trim()}
                                aria-label="Send message"
                                className="h-11 px-4 rounded-xl bg-[#881C1C] hover:bg-[#6f1616] text-white font-medium text-sm inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
                            >
                                <Send className="w-4 h-4" />
                                <span className="hidden sm:inline">Send</span>
                            </button>
                        )}
                    </div>
                </form>
            </div>
        </AppShell>
    );
}
