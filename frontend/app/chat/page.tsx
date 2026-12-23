'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useChat } from '@ai-sdk/react';
import { TextStreamChatTransport } from 'ai';
import ReactMarkdown from 'react-markdown';
import { AlertCircle, ChevronDown, ChevronUp, Send, SlidersHorizontal, Square, X } from 'lucide-react';
import { useSession } from '@/lib/auth-client';
import { BRAND } from '@/lib/brand';
import { AppShell } from '@/components/app-shell';
import { PageLoader } from '@/components/page-loader';

type TextPart = { type: 'text'; text: string };
type ChatRole = 'user' | 'assistant' | 'system';
type ChatUIMessage = { id?: string; role: ChatRole; parts: TextPart[] };

const DINING_HALLS = ['Berkshire', 'Worcester', 'Hampshire', 'Franklin'] as const;
const MEALS = ['Breakfast', 'Lunch', 'Dinner', "Grab' n Go", 'Late Night'] as const;
const SUGGESTED_PROMPTS = [
    "What's high in protein at Worcester for dinner?",
    'Show me vegan options under 500 calories today',
    'Best lunch spots at Berkshire right now',
] as const;

const chatTransport = new TextStreamChatTransport({ api: '/api/ai-chat' });

export default function ChatPage() {
    const router = useRouter();
    const { data: session, isPending } = useSession();

    const inputRef = useRef<HTMLInputElement>(null);
    const messagesEndRef = useRef<HTMLDivElement>(null);

    const [input, setInput] = useState('');
    const [selectedHalls, setSelectedHalls] = useState<string[]>([]);
    const [selectedMeals, setSelectedMeals] = useState<string[]>([]);
    const [filtersOpen, setFiltersOpen] = useState(false);

    const { messages, sendMessage, status, error, stop } = useChat({
        messages: [
            {
                id: 'welcome',
                role: 'assistant',
                parts: [
                    {
                        type: 'text',
                        text: `Hi! I'm ${BRAND.name}. Ask about today's UMass dining hall menus, protein picks, or meals that fit your goals.`,
                    },
                ],
            },
        ],
        transport: chatTransport,
        onFinish() {
            inputRef.current?.focus();
        },
    });

    useEffect(() => {
        if (!isPending && !session?.user) {
            router.replace('/login');
        }
    }, [isPending, session, router]);

    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages]);

    if (isPending || !session?.user) {
        return <PageLoader label="Opening chat..." />;
    }

    const isStreaming = status === 'submitted' || status === 'streaming';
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

    const submitText = (text: string) => {
        const trimmed = text.trim();
        if (!trimmed || isStreaming) return;
        const hasFilters = selectedHalls.length > 0 || selectedMeals.length > 0;
        sendMessage(
            { text: trimmed },
            hasFilters
                ? { body: { filters: { dining_halls: selectedHalls, meals: selectedMeals } } }
                : undefined,
        );
        setInput('');
    };

    return (
        <AppShell fullHeight>
            <div className="flex-1 min-h-0 flex flex-col max-w-4xl w-full mx-auto bg-white md:border-x md:border-stone-200">
                {/* Filter bar (collapsible on mobile, always accessible) */}
                <div className="border-b border-stone-200 bg-white px-4 py-2.5 shrink-0">
                    <div className="flex items-center justify-between gap-2">
                        <button
                            type="button"
                            onClick={() => setFiltersOpen((prev) => !prev)}
                            className="inline-flex items-center gap-2 text-sm font-medium text-stone-700 hover:text-stone-900 min-h-9"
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

                        {activeFilterCount > 0 && (
                            <button
                                type="button"
                                onClick={clearFilters}
                                className="inline-flex items-center gap-1 text-xs font-medium text-stone-500 hover:text-stone-800"
                            >
                                <X className="w-3.5 h-3.5" />
                                Clear
                            </button>
                        )}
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
                    {messages.map((m: ChatUIMessage) => (
                        <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                            <div
                                className={`max-w-[88%] sm:max-w-xl px-4 py-3 rounded-2xl text-sm leading-relaxed ${
                                    m.role === 'user'
                                        ? 'bg-[#881C1C] text-white whitespace-pre-wrap rounded-br-sm'
                                        : 'bg-white border border-stone-200 text-stone-900 rounded-bl-sm prose prose-sm prose-stone max-w-none prose-p:my-1.5 prose-ul:my-1.5 prose-ol:my-1.5 prose-li:my-0.5 prose-strong:text-stone-900'
                                }`}
                            >
                                {m.parts?.map((part, i) =>
                                    part.type === 'text' ? (
                                        m.role === 'user' ? (
                                            <span key={`${m.id}-${i}`}>{part.text}</span>
                                        ) : (
                                            <ReactMarkdown key={`${m.id}-${i}`}>{part.text}</ReactMarkdown>
                                        )
                                    ) : null,
                                )}
                                {m.id === messages[messages.length - 1]?.id &&
                                    status === 'streaming' &&
                                    m.role === 'assistant' && (
                                        <span className="inline-block w-1.5 h-4 ml-1 align-middle bg-[#881C1C] animate-pulse" />
                                    )}
                            </div>
                        </div>
                    ))}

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
                                <p className="text-xs text-red-600 mt-0.5">{error.message}</p>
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
                                onClick={() => stop()}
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
