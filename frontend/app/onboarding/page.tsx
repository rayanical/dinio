'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, Check, Loader2 } from 'lucide-react';
import { useSession } from '@/lib/auth-client';
import { backendApiUrl } from '@/lib/api';
import { BRAND } from '@/lib/brand';
import { BrandMark } from '@/components/brand-mark';
import { PageLoader } from '@/components/page-loader';

const DIET_OPTIONS = ['Vegan', 'Vegetarian', 'Halal', 'Kosher'] as const;
const GOAL_OPTIONS = [
    'Lose Weight',
    'Maintain Weight',
    'Gain Muscle / Weight',
    'Just Exploring',
] as const;
const CUISINE_OPTIONS = [
    'Mediterranean',
    'East Asian',
    'Tandoori / South Asian',
    'Mexican / Latin American',
    'Italian (Pizza, Pasta)',
    'American Comfort',
    'Salads & Sandwiches',
] as const;

export default function OnboardingPage() {
    const router = useRouter();
    const { data: session, isPending } = useSession();

    const [step, setStep] = useState(1);
    const [diets, setDiets] = useState<string[]>([]);
    const [allergies, setAllergies] = useState('');
    const [goal, setGoal] = useState('Maintain Weight');
    const [cuisines, setCuisines] = useState<string[]>([]);
    const [dislikes, setDislikes] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const totalSteps = 5;

    useEffect(() => {
        if (!isPending && !session?.user) {
            router.replace('/login');
        }
    }, [isPending, session, router]);

    if (isPending || !session?.user) {
        return <PageLoader label="Loading onboarding..." />;
    }

    const toggleItem = (list: string[], setter: (next: string[]) => void, item: string) => {
        setter(list.includes(item) ? list.filter((i) => i !== item) : [...list, item]);
    };

    const handleSubmit = async () => {
        setSubmitting(true);
        setError(null);
        try {
            const allergyList = allergies
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean);

            const response = await fetch(backendApiUrl('users/profile'), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    user_id: session.user.id,
                    email: session.user.email || '',
                    diets,
                    allergies: allergyList,
                    goal,
                    dislikes: dislikes.trim(),
                    liked_cuisines: cuisines,
                }),
            });

            if (!response.ok) {
                throw new Error('Could not save your profile right now. Please try again.');
            }

            router.push('/chat');
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to save profile.');
            setSubmitting(false);
        }
    };

    return (
        <main className="min-h-dvh flex flex-col items-center justify-center bg-stone-50 px-4 py-8">
            <div className="w-full max-w-xl bg-white rounded-2xl border border-stone-200 shadow-xs overflow-hidden">
                <div className="w-full bg-stone-100 h-1.5">
                    <div
                        className="h-full bg-[#881C1C] transition-all duration-300"
                        style={{ width: `${(step / totalSteps) * 100}%` }}
                    />
                </div>

                <div className="px-6 pt-5 flex items-center justify-between text-xs font-medium text-stone-500">
                    <span className="inline-flex items-center gap-2 text-stone-700">
                        <BrandMark size="sm" className="w-5 h-5 rounded" />
                        {BRAND.name} Setup
                    </span>
                    <span className="tabular-nums">
                        Step {step} of {totalSteps}
                    </span>
                </div>

                <div className="p-6 sm:p-8 min-h-[340px] flex flex-col justify-center">
                    {error && (
                        <div
                            role="alert"
                            className="mb-5 flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm"
                        >
                            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                            <span>{error}</span>
                        </div>
                    )}

                    {step === 1 && (
                        <div className="text-center space-y-4">
                            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-stone-900">
                                Welcome to {BRAND.name}
                            </h1>
                            <p className="text-base text-stone-600 leading-relaxed max-w-md mx-auto">
                                Set up your dining profile once so chat answers and meal plans match your dietary needs and nutrition goals.
                            </p>
                        </div>
                    )}

                    {step === 2 && (
                        <div className="space-y-5">
                            <div>
                                <h2 className="text-xl sm:text-2xl font-bold text-stone-900">
                                    Dietary preferences and allergies
                                </h2>
                                <p className="mt-1 text-sm text-stone-600">
                                    Select any diets you follow and list allergens to exclude.
                                </p>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                {DIET_OPTIONS.map((item) => {
                                    const checked = diets.includes(item);
                                    return (
                                        <button
                                            key={item}
                                            type="button"
                                            onClick={() => toggleItem(diets, setDiets, item)}
                                            className={`flex items-center justify-between min-h-12 px-4 py-3 rounded-xl border text-left text-sm font-medium transition-colors ${
                                                checked
                                                    ? 'border-[#881C1C] bg-red-50/70 text-[#881C1C]'
                                                    : 'border-stone-200 bg-white text-stone-800 hover:bg-stone-50'
                                            }`}
                                        >
                                            <span>{item}</span>
                                            {checked && <Check className="w-4 h-4 shrink-0" />}
                                        </button>
                                    );
                                })}
                            </div>
                            <div className="space-y-1.5">
                                <label htmlFor="allergies" className="block text-sm font-medium text-stone-700">
                                    Allergies &amp; intolerances (comma-separated)
                                </label>
                                <input
                                    id="allergies"
                                    type="text"
                                    value={allergies}
                                    onChange={(e) => setAllergies(e.target.value)}
                                    placeholder="e.g., Peanuts, Dairy, Gluten, Shellfish"
                                    className="w-full h-11 px-3.5 border border-stone-300 rounded-lg text-base sm:text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-[#881C1C]/30 focus:border-[#881C1C]"
                                />
                            </div>
                        </div>
                    )}

                    {step === 3 && (
                        <div className="space-y-5">
                            <div>
                                <h2 className="text-xl sm:text-2xl font-bold text-stone-900">
                                    Primary health goal
                                </h2>
                                <p className="mt-1 text-sm text-stone-600">
                                    We use this to pick default daily calorie and protein targets. You can customize them anytime.
                                </p>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                {GOAL_OPTIONS.map((item) => {
                                    const selected = goal === item;
                                    return (
                                        <button
                                            key={item}
                                            type="button"
                                            onClick={() => setGoal(item)}
                                            className={`min-h-14 p-4 rounded-xl border-2 text-left font-medium text-sm transition-colors ${
                                                selected
                                                    ? 'border-[#881C1C] bg-red-50/70 text-[#881C1C]'
                                                    : 'border-stone-200 bg-white text-stone-800 hover:border-stone-300'
                                            }`}
                                        >
                                            {item}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {step === 4 && (
                        <div className="space-y-5">
                            <div>
                                <h2 className="text-xl sm:text-2xl font-bold text-stone-900">
                                    Cuisines you enjoy
                                </h2>
                                <p className="mt-1 text-sm text-stone-600">
                                    Pick a few favorites so recommendations feel personal.
                                </p>
                            </div>
                            <div className="flex flex-wrap gap-2.5">
                                {CUISINE_OPTIONS.map((item) => {
                                    const selected = cuisines.includes(item);
                                    return (
                                        <button
                                            key={item}
                                            type="button"
                                            onClick={() => toggleItem(cuisines, setCuisines, item)}
                                            className={`min-h-10 px-4 py-2 rounded-full border text-sm font-medium transition-colors ${
                                                selected
                                                    ? 'bg-[#881C1C] text-white border-[#881C1C]'
                                                    : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-100'
                                            }`}
                                        >
                                            {item}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {step === 5 && (
                        <div className="space-y-5">
                            <div>
                                <h2 className="text-xl sm:text-2xl font-bold text-stone-900">
                                    Any foods you dislike?
                                </h2>
                                <p className="mt-1 text-sm text-stone-600">
                                    Optional. Tell us anything you would rather skip.
                                </p>
                            </div>
                            <input
                                type="text"
                                value={dislikes}
                                onChange={(e) => setDislikes(e.target.value)}
                                placeholder="e.g., Olives, Spicy Food, Tofu, Mushrooms"
                                className="w-full h-11 px-3.5 border border-stone-300 rounded-lg text-base sm:text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-[#881C1C]/30 focus:border-[#881C1C]"
                            />
                        </div>
                    )}
                </div>

                <div className="flex justify-between items-center px-6 py-4 bg-stone-50 border-t border-stone-200 gap-3">
                    <button
                        type="button"
                        onClick={() => setStep((s) => Math.max(1, s - 1))}
                        disabled={step === 1 || submitting}
                        className="h-10 px-4 rounded-lg text-sm font-medium text-stone-700 bg-white border border-stone-300 hover:bg-stone-100 disabled:opacity-40"
                    >
                        Back
                    </button>

                    {step < totalSteps ? (
                        <button
                            type="button"
                            onClick={() => setStep((s) => Math.min(totalSteps, s + 1))}
                            className="h-10 px-6 rounded-lg text-sm font-medium text-white bg-[#881C1C] hover:bg-[#6f1616]"
                        >
                            Next
                        </button>
                    ) : (
                        <button
                            type="button"
                            onClick={handleSubmit}
                            disabled={submitting}
                            className="h-10 px-6 rounded-lg text-sm font-medium text-white bg-[#881C1C] hover:bg-[#6f1616] inline-flex items-center gap-2 disabled:opacity-60"
                        >
                            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                            Finish &amp; Start Chatting
                        </button>
                    )}
                </div>
            </div>
        </main>
    );
}
