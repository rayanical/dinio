'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowLeft, Loader2, Sparkles } from 'lucide-react';
import { authClient, signIn, signUp, useSession } from '@/lib/auth-client';
import { BRAND } from '@/lib/brand';
import { BrandMark } from '@/components/brand-mark';
import { PageLoader } from '@/components/page-loader';

type AuthMode = 'signin' | 'signup';

export default function LoginPage() {
    const router = useRouter();
    const { data: session, isPending } = useSession();

    const [mode, setMode] = useState<AuthMode>('signin');
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [googleLoading, setGoogleLoading] = useState(false);
    const [demoLoading, setDemoLoading] = useState(false);
    const [googleEnabled, setGoogleEnabled] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!isPending && session?.user) {
            router.replace('/login-check');
        }
    }, [isPending, session, router]);

    useEffect(() => {
        fetch('/api/auth/providers')
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
                if (data && typeof data.google === 'boolean') {
                    setGoogleEnabled(data.google);
                }
            })
            .catch(() => {});
    }, []);

    if (isPending || session?.user) {
        return <PageLoader label="Checking your session..." />;
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);
        setSubmitting(true);

        try {
            if (mode === 'signup') {
                const displayName = name.trim() || email.split('@')[0] || 'UMass Student';
                const result = await signUp.email({
                    email: email.trim(),
                    password,
                    name: displayName,
                });
                if (result.error) {
                    setError(result.error.message || 'Could not create account.');
                    return;
                }
            } else {
                const result = await signIn.email({
                    email: email.trim(),
                    password,
                });
                if (result.error) {
                    setError(result.error.message || 'Invalid email or password.');
                    return;
                }
            }
            router.push('/login-check');
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Authentication failed. Please try again.');
        } finally {
            setSubmitting(false);
        }
    };

    const handleGoogleSignIn = async () => {
        setError(null);
        setGoogleLoading(true);
        try {
            const result = await signIn.social({
                provider: 'google',
                callbackURL: '/login-check',
            });
            if (result?.error) {
                setError(result.error.message || 'Google sign-in failed.');
                setGoogleLoading(false);
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Google sign-in failed.');
            setGoogleLoading(false);
        }
    };

    const handleDemoSignIn = async () => {
        setError(null);
        setDemoLoading(true);
        try {
            const res = await fetch('/api/auth/demo', { method: 'POST' });
            if (!res.ok) {
                const body = (await res.json().catch(() => null)) as { detail?: string } | null;
                throw new Error(body?.detail || 'Could not start demo session.');
            }
            await authClient.getSession({ fetchOptions: { cache: 'no-store' } });
            authClient.$store.notify('$sessionSignal');
            router.replace('/chat');
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not start demo session.');
            setDemoLoading(false);
        }
    };

    return (
        <main className="min-h-dvh flex flex-col items-center justify-center bg-stone-50 px-4 py-8">
            <div className="w-full max-w-md space-y-6">
                <div className="flex items-center justify-between">
                    <Link
                        href="/"
                        className="inline-flex items-center gap-1.5 text-sm font-medium text-stone-600 hover:text-stone-900"
                    >
                        <ArrowLeft className="w-4 h-4" />
                        Back
                    </Link>
                    <Link
                        href="/search"
                        className="text-sm font-medium text-[#881C1C] hover:underline"
                    >
                        Browse menus without signing in
                    </Link>
                </div>

                <div className="bg-white border border-stone-200 rounded-2xl p-6 sm:p-8 shadow-xs space-y-6">
                    <div className="text-center space-y-2">
                        <BrandMark size="lg" className="mx-auto shadow-xs" />
                        <h1 className="text-2xl font-bold tracking-tight text-stone-900">
                            {mode === 'signin' ? `Sign in to ${BRAND.name}` : `Create your ${BRAND.name} account`}
                        </h1>
                        <p className="text-sm text-stone-600">
                            Save dietary preferences, log meals, and personalize UMass dining advice.
                        </p>
                    </div>

                    <div className="grid grid-cols-2 rounded-lg bg-stone-100 p-1">
                        <button
                            type="button"
                            onClick={() => {
                                setMode('signin');
                                setError(null);
                            }}
                            className={`h-9 rounded-md text-sm font-medium transition-colors ${
                                mode === 'signin'
                                    ? 'bg-white text-stone-900 shadow-2xs'
                                    : 'text-stone-600 hover:text-stone-900'
                            }`}
                        >
                            Sign In
                        </button>
                        <button
                            type="button"
                            onClick={() => {
                                setMode('signup');
                                setError(null);
                            }}
                            className={`h-9 rounded-md text-sm font-medium transition-colors ${
                                mode === 'signup'
                                    ? 'bg-white text-stone-900 shadow-2xs'
                                    : 'text-stone-600 hover:text-stone-900'
                            }`}
                        >
                            Create Account
                        </button>
                    </div>

                    {error && (
                        <div
                            role="alert"
                            className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm"
                        >
                            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                            <span>{error}</span>
                        </div>
                    )}

                    <form onSubmit={handleSubmit} className="space-y-4">
                        {mode === 'signup' && (
                            <div className="space-y-1.5">
                                <label htmlFor="name" className="block text-sm font-medium text-stone-700">
                                    Name
                                </label>
                                <input
                                    id="name"
                                    type="text"
                                    autoComplete="name"
                                    value={name}
                                    onChange={(e) => setName(e.target.value)}
                                    placeholder="Sam Minuteman"
                                    className="w-full h-11 px-3.5 rounded-lg border border-stone-300 bg-white text-stone-900 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#881C1C]/30 focus:border-[#881C1C]"
                                />
                            </div>
                        )}

                        <div className="space-y-1.5">
                            <label htmlFor="email" className="block text-sm font-medium text-stone-700">
                                Email
                            </label>
                            <input
                                id="email"
                                type="email"
                                required
                                autoComplete="email"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                placeholder="you@umass.edu"
                                className="w-full h-11 px-3.5 rounded-lg border border-stone-300 bg-white text-stone-900 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#881C1C]/30 focus:border-[#881C1C]"
                            />
                        </div>

                        <div className="space-y-1.5">
                            <label htmlFor="password" className="block text-sm font-medium text-stone-700">
                                Password
                            </label>
                            <input
                                id="password"
                                type="password"
                                required
                                minLength={8}
                                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                placeholder="At least 8 characters"
                                className="w-full h-11 px-3.5 rounded-lg border border-stone-300 bg-white text-stone-900 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#881C1C]/30 focus:border-[#881C1C]"
                            />
                        </div>

                        <button
                            type="submit"
                            disabled={submitting}
                            className="w-full h-11 rounded-lg bg-[#881C1C] hover:bg-[#6f1616] text-white font-medium text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                        >
                            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                            {mode === 'signin' ? 'Sign In' : 'Create Account'}
                        </button>
                    </form>

                    {googleEnabled && (
                        <>
                            <div className="relative">
                                <div className="absolute inset-0 flex items-center">
                                    <span className="w-full border-t border-stone-200" />
                                </div>
                                <div className="relative flex justify-center text-xs uppercase">
                                    <span className="bg-white px-2 text-stone-500">or</span>
                                </div>
                            </div>

                            <button
                                type="button"
                                onClick={handleGoogleSignIn}
                                disabled={googleLoading || demoLoading}
                                className="w-full h-11 flex items-center justify-center gap-3 px-4 font-medium text-sm text-stone-700 bg-white border border-stone-300 rounded-lg hover:bg-stone-50 transition-colors disabled:opacity-60"
                            >
                                {googleLoading ? (
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                    <svg className="w-4 h-4" aria-hidden="true" viewBox="0 0 256 262">
                                        <path
                                            fill="#4285F4"
                                            d="M255.878 133.451c0-10.734-.871-18.567-2.756-26.69H130.55v48.448h71.045c-2.88 15.423-12.016 29.192-25.99 38.369v31.33h38.656c22.6-20.73 35.84-51.084 35.84-86.87Z"
                                        />
                                        <path
                                            fill="#34A853"
                                            d="M130.55 261.1c35.24 0 64.8-11.666 86.4-31.33l-38.656-31.33c-11.666 7.8-26.69 12.016-47.744 12.016-36.602 0-67.8-24.86-78.89-58.064H12.016v31.33C34.33 234.8 79.18 261.1 130.55 261.1Z"
                                        />
                                        <path
                                            fill="#FBBC05"
                                            d="M51.66 154.064c-4.75-14.24-7.4-29.19-7.4-44.18s2.65-29.94 7.4-44.18V34.42H12.016C4.24 53.04 0 77.29 0 104.88s4.24 51.84 12.016 70.46l39.644-31.28Z"
                                        />
                                        <path
                                            fill="#EB4335"
                                            d="M130.55 50.88c19.12 0 36.602 6.55 50.48 19.66l34.42-34.42C195.35 15.96 165.79 0 130.55 0 79.18 0 34.33 26.3 12.016 65.58l39.644 31.28c11.09-33.204 42.288-58.064 78.89-58.064Z"
                                        />
                                    </svg>
                                )}
                                Continue with Google
                            </button>
                        </>
                    )}

                    <div className="pt-2 border-t border-stone-100">
                        <button
                            type="button"
                            onClick={handleDemoSignIn}
                            disabled={demoLoading || submitting || googleLoading}
                            className="w-full h-11 flex items-center justify-center gap-2 px-4 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-800 font-medium text-sm transition-colors disabled:opacity-60"
                        >
                            {demoLoading ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                                <Sparkles className="w-4 h-4 text-[#881C1C]" />
                            )}
                            Try Demo Account (No sign-up)
                        </button>
                    </div>
                </div>
            </div>
        </main>
    );
}
