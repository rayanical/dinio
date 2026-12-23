'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import ReactMarkdown from 'react-markdown';
import {
    AlertCircle,
    Check,
    ChevronDown,
    ChevronUp,
    Clock,
    Loader2,
    Plus,
    RotateCcw,
    Send,
    SlidersHorizontal,
    Square,
    X,
} from 'lucide-react';
import { useSession } from '@/lib/auth-client';
import { backendApiUrl, getCurrentUmassMeal, getLocalDateString } from '@/lib/api';
import { BRAND } from '@/lib/brand';
import { AppShell } from '@/components/app-shell';
import { PageLoader } from '@/components/page-loader';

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
};

const DINING_HALLS = ['Berkshire', 'Worcester', 'Hampshire', 'Franklin'] as const;
const MEALS = ['Breakfast', 'Lunch', 'Dinner', "Grab' n Go", 'Late Night'] as const;
const SUGGESTED_PROMPTS = [
    "What's high in protein at Worcester for dinner?",
    'Show me vegan options under 500 calories today',
    'Best lunch picks at Berkshire right now',
] as const;

function makeWelcomeMessage(): ChatMessage {
    return {
        id: 'welcome',
        role: 'assistant',
        text: `Hi! I'm ${BRAND.name}. Ask about today's UMass dining hall menus, protein picks, or meals that fit your goals.`,
    };
}

export default function ChatPage() {
    const router = useRouter();
    const { data: session, isPending } = useSession();
    const userId = session?.user?.id ?? null;

    const inputRef = useRef<HTMLInputElement>(null);
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const abortRef = useRef<AbortController | null>(null);
    const msgCounterRef = useRef(0);

    const [messages, setMessages] = useState<ChatMessage[]>(() => [makeWelcomeMessage()]);
    const [input, setInput] = useState('');
    const [isStreaming, setIsStreaming] = useState(false);
    const [thinkingStatus, setThinkingStatus] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    const [selectedHalls, setSelectedHalls] = useState<string[]>([]);
    const [selectedMeals, setSelectedMeals] = useState<string[]>([]);
    const [filtersOpen, setFiltersOpen] = useState(false);

    const [loggingDishId, setLoggingDishId] = useState<number | null>(null);
    const [loggedDishIds, setLoggedDishIds] = useState<Set<number>>(() => new Set());

    const currentMeal = getCurrentUmassMeal();

    useEffect(() => {
        if (!isPending && !userId) {
            router.replace('/login');
        }
    }, [isPending, userId, router]);

    // Restore chat session per user so navigating to Dashboard or Meal Builder keeps context.
    useEffect(() => {
        if (!userId) return;
        let cancelled = false;
        void Promise.resolve().then(() => {
            if (cancelled) return;
            try {
                const raw = window.sessionStorage.getItem(`minuteeats_chat_${userId}`);
                if (!raw) return;
                const parsed = JSON.parse(raw) as ChatMessage[];
                if (Array.isArray(parsed) && parsed.length > 0) {
                    setMessages(parsed);
                }
            } catch {
                // Ignore malformed storage entries.
            }
        });
        return () => {
            cancelled = true;
        };
    }, [userId]);

    useEffect(() => {
        if (!userId || messages.length === 0) return;
        try {
            window.sessionStorage.setItem(`minuteeats_chat_${userId}`, JSON.stringify(messages.slice(-30)));
        } catch {
            // Ignore storage quota errors.
        }
    }, [userId, messages]);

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
                    try {
                        const evt = JSON.parse(line) as
                            | { type: 'status'; text: string }
                            | { type: 'items'; items: ChatDishCard[] }
                            | { type: 'delta'; text: string };
                        if (evt.type === 'status') {
                            setThinkingStatus(evt.text);
                        } else if (evt.type === 'items' && Array.isArray(evt.items)) {
                            attachItems(evt.items);
                        } else if (evt.type === 'delta' && evt.text) {
                            appendDelta(evt.text);
                        }
                    } catch {
                        // Fallback if an intermediate proxy emitted plain text.
                        appendDelta(line);
                    }
                }
            }

            if (buffer.trim()) {
                try {
                    const evt = JSON.parse(buffer.trim()) as { type?: string; text?: string };
                    if (evt.type === 'delta' && evt.text) appendDelta(evt.text);
                } catch {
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
                        <div className="flex items-center gap-2 min-w-0">
                            <button
                                type="button"
                                onClick={() => setFiltersOpen((prev) => !prev)}
                                className="inline-flex items-center gap-1.5 text-sm font-medium text-stone-700 hover:text-stone-900 min-h-9"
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
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                                    isCurrentMealSelected
                                        ? 'bg-[#881C1C] text-white border-[#881C1C]'
                                        : 'bg-stone-50 text-stone-700 border-stone-200 hover:border-[#881C1C]'
                                }`}
                            >
                                <Clock className="w-3 h-3" />
                                Now: {currentMeal}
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
                                                <ReactMarkdown>{m.text}</ReactMarkdown>
                                                {isLastAssistant && isStreaming && (
                                                    <span className="inline-block w-1.5 h-4 ml-1 align-middle bg-[#881C1C] animate-pulse" />
                                                )}
                                            </>
                                        )}
                                    </div>
                                </div>

                                {/* Compact inline dish quick-log cards */}
                                {m.role === 'assistant' && m.items && m.items.length > 0 && m.text && (
                                    <div className="flex gap-2 overflow-x-auto pb-1 max-w-full sm:max-w-2xl">
                                        {m.items.map((dish) => {
                                            const isLogged = loggedDishIds.has(dish.id);
                                            const isLogging = loggingDishId === dish.id;
                                            return (
                                                <div
                                                    key={dish.id}
                                                    className="shrink-0 w-56 rounded-xl border border-stone-200 bg-white p-3 flex flex-col justify-between gap-2"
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
                                                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-stone-100">
                                                        <span className="text-[11px] text-stone-700 tabular-nums">
                                                            {dish.calories !== null ? Math.round(dish.calories) : '—'} kcal ·{' '}
                                                            <strong>{dish.protein_g !== null ? Math.round(dish.protein_g) : 0}g</strong> pro
                                                        </span>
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
                                            );
                                        })}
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
                    <div className="flex items-center gap-2">
                        <input
                            ref={inputRef}
                            type="text"
                            value={input}
                            onChange={(e) => setInput(e.target.value)}
                            readOnly={isStreaming}
                            placeholder="Ask for meal plans, calories, or dining hall menus..."
                            className="flex-1 min-w-0 h-11 px-3.5 border border-stone-300 rounded-xl text-base sm:text-sm text-stone-900 bg-stone-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#881C1C]/30 focus:border-[#881C1C] disabled:opacity-50"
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
