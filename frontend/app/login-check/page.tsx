'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from '@/lib/auth-client';
import { backendApiUrl } from '@/lib/api';
import { PageLoader } from '@/components/page-loader';

export default function LoginCheckPage() {
    const router = useRouter();
    const { data: session, isPending } = useSession();

    useEffect(() => {
        if (isPending) return;

        if (!session?.user?.id) {
            router.replace('/login');
            return;
        }

        let cancelled = false;
        const checkProfile = async () => {
            try {
                const resp = await fetch(backendApiUrl(`users/profile/${session.user.id}`));
                if (cancelled) return;
                if (resp.ok) {
                    router.replace('/chat');
                } else {
                    router.replace('/onboarding');
                }
            } catch {
                if (!cancelled) {
                    router.replace('/onboarding');
                }
            }
        };

        checkProfile();
        return () => {
            cancelled = true;
        };
    }, [isPending, session, router]);

    return <PageLoader label="Preparing your profile..." />;
}
