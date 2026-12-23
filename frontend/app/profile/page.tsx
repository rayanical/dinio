'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, Check, CheckCircle2, Loader2, LogOut, Pencil } from 'lucide-react';
import { signOut, useSession } from '@/lib/auth-client';
import { backendApiUrl } from '@/lib/api';
import { AppShell } from '@/components/app-shell';
import { PageLoader } from '@/components/page-loader';

interface ConstraintDTO {
    constraint: string;
    constraint_type: string;
}

interface ProfileSnapshot {
    goal: string | null;
    diets: string[];
    allergiesInput: string;
    cuisines: string[];
    dislikes: string;
}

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

export default function ProfilePage() {
    const router = useRouter();
    const { data: session, isPending } = useSession();
    const userId = session?.user?.id ?? null;
    const userEmail = session?.user?.email ?? '';

    const [loading, setLoading] = useState(true);
    const [isEditing, setIsEditing] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [savedMessage, setSavedMessage] = useState<string | null>(null);

    const [snapshot, setSnapshot] = useState<ProfileSnapshot | null>(null);
    const [goal, setGoal] = useState<string | null>(null);
    const [diets, setDiets] = useState<string[]>([]);
    const [allergiesInput, setAllergiesInput] = useState('');
    const [cuisines, setCuisines] = useState<string[]>([]);
    const [dislikes, setDislikes] = useState('');

    useEffect(() => {
        if (!isPending && !userId) {
            router.replace('/login');
        }
    }, [isPending, userId, router]);

    const applySnapshot = (data: ProfileSnapshot) => {
        setGoal(data.goal);
        setDiets(data.diets);
        setAllergiesInput(data.allergiesInput);
        setCuisines(data.cuisines);
        setDislikes(data.dislikes);
    };

    const loadProfile = useCallback(async () => {
        if (!userId) return;
        setLoading(true);
        setError(null);
        try {
            const resp = await fetch(backendApiUrl(`users/profile/${userId}`));
            if (resp.status === 404) {
                router.replace('/onboarding');
                return;
            }
            if (!resp.ok) {
                throw new Error(`Failed to load profile (${resp.status})`);
            }
            const json = await resp.json();
            const constraints: ConstraintDTO[] = json.dietary_constraints || [];
            const loaded: ProfileSnapshot = {
                goal: json.goal || null,
                diets: constraints
                    .filter((c) => c.constraint_type === 'preference')
                    .map((c) => c.constraint),
                allergiesInput: constraints
                    .filter((c) => c.constraint_type === 'allergy')
                    .map((c) => c.constraint)
                    .join(', '),
                cuisines: json.liked_cuisines || [],
                dislikes: json.dislikes || '',
            };
            setSnapshot(loaded);
            applySnapshot(loaded);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Unexpected error loading profile');
        } finally {
            setLoading(false);
        }
    }, [userId, router]);

    useEffect(() => {
        if (!userId) return;
        let cancelled = false;
        const timer = window.setTimeout(() => {
            if (!cancelled) {
                void loadProfile();
            }
        }, 0);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [userId, loadProfile]);

    if (isPending || !userId || loading) {
        return <PageLoader label="Loading your profile..." />;
    }

    const toggleItem = (list: string[], setter: (next: string[]) => void, item: string) => {
        setter(list.includes(item) ? list.filter((i) => i !== item) : [...list, item]);
    };

    const handleLogout = async () => {
        await signOut();
        router.push('/');
    };

    const handleCancel = () => {
        if (snapshot) {
            applySnapshot(snapshot);
        }
        setError(null);
        setIsEditing(false);
    };

    const handleSave = async () => {
        setIsSaving(true);
        setError(null);
        setSavedMessage(null);
        try {
            const allergyList = allergiesInput
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean);

            const response = await fetch(backendApiUrl('users/profile'), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    user_id: userId,
                    email: userEmail,
                    diets,
                    allergies: allergyList,
                    goal: goal || 'Maintain Weight',
                    dislikes: dislikes.trim(),
                    liked_cuisines: cuisines,
                }),
            });

            if (!response.ok) {
                throw new Error('Failed to update profile');
            }

            const updated: ProfileSnapshot = {
                goal: goal || 'Maintain Weight',
                diets,
                allergiesInput: allergyList.join(', '),
                cuisines,
                dislikes: dislikes.trim(),
            };
            setSnapshot(updated);
            applySnapshot(updated);
            setIsEditing(false);
            setSavedMessage('Profile updated.');
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to save changes.');
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <AppShell>
            <main className="max-w-3xl w-full mx-auto px-4 py-6 sm:py-8">
                <div className="bg-white border border-stone-200 rounded-2xl overflow-hidden">
                    <div className="p-5 sm:p-6 border-b border-stone-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="min-w-0">
                            <h1 className="text-2xl font-bold tracking-tight text-stone-900">Your Profile</h1>
                            <p className="text-stone-500 text-sm truncate mt-0.5">{userEmail}</p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                            {!isEditing && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setSavedMessage(null);
                                        setIsEditing(true);
                                    }}
                                    className="inline-flex items-center gap-1.5 h-10 px-4 text-sm font-medium text-stone-700 bg-stone-100 rounded-lg hover:bg-stone-200 transition-colors"
                                >
                                    <Pencil className="w-4 h-4" />
                                    Edit Profile
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={handleLogout}
                                className="inline-flex items-center gap-1.5 h-10 px-4 text-sm font-medium text-red-700 bg-red-50 rounded-lg hover:bg-red-100 transition-colors"
                            >
                                <LogOut className="w-4 h-4" />
                                Log Out
                            </button>
                        </div>
                    </div>

                    <div className="p-5 sm:p-6 space-y-6">
                        {savedMessage && (
                            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm flex items-center gap-2">
                                <CheckCircle2 className="w-4 h-4 shrink-0" />
                                <span>{savedMessage}</span>
                            </div>
                        )}

                        {error && (
                            <div
                                role="alert"
                                className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm flex items-center gap-2"
                            >
                                <AlertCircle className="w-4 h-4 shrink-0" />
                                <span>{error}</span>
                            </div>
                        )}

                        <section className="space-y-3">
                            <h2 className="text-base font-semibold text-stone-900">Health Goal</h2>
                            {isEditing ? (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    {GOAL_OPTIONS.map((item) => (
                                        <button
                                            key={item}
                                            type="button"
                                            onClick={() => setGoal(item)}
                                            className={`min-h-12 p-3.5 rounded-xl border-2 text-left text-sm font-medium transition-colors ${
                                                goal === item
                                                    ? 'border-[#881C1C] bg-red-50/70 text-[#881C1C]'
                                                    : 'border-stone-200 bg-white text-stone-800 hover:border-stone-300'
                                            }`}
                                        >
                                            {item}
                                        </button>
                                    ))}
                                </div>
                            ) : (
                                <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200 text-sm text-stone-900 font-medium">
                                    {goal || 'No goal selected'}
                                </div>
                            )}
                        </section>

                        <hr className="border-stone-100" />

                        <section className="space-y-3">
                            <h2 className="text-base font-semibold text-stone-900">Dietary Preferences</h2>
                            {isEditing ? (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    {DIET_OPTIONS.map((item) => {
                                        const checked = diets.includes(item);
                                        return (
                                            <button
                                                key={item}
                                                type="button"
                                                onClick={() => toggleItem(diets, setDiets, item)}
                                                className={`flex items-center justify-between min-h-11 px-4 py-2.5 rounded-xl border text-sm font-medium transition-colors ${
                                                    checked
                                                        ? 'border-[#881C1C] bg-red-50/70 text-[#881C1C]'
                                                        : 'border-stone-200 bg-white text-stone-800 hover:bg-stone-50'
                                                }`}
                                            >
                                                <span>{item}</span>
                                                {checked && <Check className="w-4 h-4" />}
                                            </button>
                                        );
                                    })}
                                </div>
                            ) : (
                                <div className="flex flex-wrap gap-2">
                                    {diets.length > 0 ? (
                                        diets.map((d) => (
                                            <span
                                                key={d}
                                                className="px-3 py-1 bg-emerald-50 text-emerald-700 rounded-full text-sm font-medium border border-emerald-100"
                                            >
                                                {d}
                                            </span>
                                        ))
                                    ) : (
                                        <p className="text-sm text-stone-500">No specific diets</p>
                                    )}
                                </div>
                            )}
                        </section>

                        <section className="space-y-3">
                            <h2 className="text-base font-semibold text-stone-900">Allergies &amp; Intolerances</h2>
                            {isEditing ? (
                                <input
                                    type="text"
                                    value={allergiesInput}
                                    onChange={(e) => setAllergiesInput(e.target.value)}
                                    placeholder="e.g., Peanuts, Dairy, Gluten (comma separated)"
                                    className="w-full h-11 px-3.5 border border-stone-300 rounded-xl text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#881C1C]/30 focus:border-[#881C1C]"
                                />
                            ) : allergiesInput ? (
                                <div className="flex flex-wrap gap-2">
                                    {allergiesInput
                                        .split(',')
                                        .map((a) => a.trim())
                                        .filter(Boolean)
                                        .map((a) => (
                                            <span
                                                key={a}
                                                className="px-3 py-1 bg-red-50 text-red-700 rounded-full text-sm font-medium border border-red-100"
                                            >
                                                {a}
                                            </span>
                                        ))}
                                </div>
                            ) : (
                                <p className="text-sm text-stone-500">No allergies listed</p>
                            )}
                        </section>

                        <hr className="border-stone-100" />

                        <section className="space-y-3">
                            <h2 className="text-base font-semibold text-stone-900">Liked Cuisines</h2>
                            {isEditing ? (
                                <div className="flex flex-wrap gap-2">
                                    {CUISINE_OPTIONS.map((item) => {
                                        const selected = cuisines.includes(item);
                                        return (
                                            <button
                                                key={item}
                                                type="button"
                                                onClick={() => toggleItem(cuisines, setCuisines, item)}
                                                className={`min-h-10 px-4 py-1.5 rounded-full border text-sm font-medium transition-colors ${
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
                            ) : (
                                <div className="flex flex-wrap gap-2">
                                    {cuisines.length > 0 ? (
                                        cuisines.map((c) => (
                                            <span
                                                key={c}
                                                className="px-3 py-1 bg-stone-100 text-stone-700 rounded-full text-sm font-medium border border-stone-200"
                                            >
                                                {c}
                                            </span>
                                        ))
                                    ) : (
                                        <p className="text-sm text-stone-500">No cuisine preferences</p>
                                    )}
                                </div>
                            )}
                        </section>

                        <section className="space-y-3">
                            <h2 className="text-base font-semibold text-stone-900">Dislikes / Exclusions</h2>
                            {isEditing ? (
                                <input
                                    type="text"
                                    value={dislikes}
                                    onChange={(e) => setDislikes(e.target.value)}
                                    placeholder="e.g., Mushrooms, Olives, Spicy Food"
                                    className="w-full h-11 px-3.5 border border-stone-300 rounded-xl text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#881C1C]/30 focus:border-[#881C1C]"
                                />
                            ) : (
                                <p className="text-sm text-stone-700">{dislikes || 'None'}</p>
                            )}
                        </section>

                        {isEditing && (
                            <div className="flex flex-col-reverse sm:flex-row gap-3 pt-4 border-t border-stone-100">
                                <button
                                    type="button"
                                    onClick={handleCancel}
                                    disabled={isSaving}
                                    className="h-11 px-5 bg-white border border-stone-300 text-stone-700 font-medium text-sm rounded-xl hover:bg-stone-50"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    onClick={handleSave}
                                    disabled={isSaving}
                                    className="flex-1 h-11 px-5 bg-[#881C1C] text-white font-medium text-sm rounded-xl hover:bg-[#6f1616] inline-flex items-center justify-center gap-2 disabled:opacity-60"
                                >
                                    {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                                    Save Changes
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            </main>
        </AppShell>
    );
}
