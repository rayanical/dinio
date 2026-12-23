'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
    ChefHat,
    LayoutDashboard,
    MessageSquare,
    PlusCircle,
    Search,
    User,
} from 'lucide-react';
import { BRAND } from '@/lib/brand';
import { BrandMark } from '@/components/brand-mark';
import { PlateHeaderButton } from '@/components/plate-provider';
import { cn } from '@/lib/utils';

const DESKTOP_NAV = [
    { href: '/chat', label: 'Chat', icon: MessageSquare },
    { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { href: '/dashboard/log', label: 'Log Food', icon: PlusCircle },
    { href: '/meal-builder', label: 'Meal Builder', icon: ChefHat },
    { href: '/search', label: 'Menus', icon: Search },
] as const;

const MOBILE_TABS = [
    { href: '/chat', label: 'Chat', icon: MessageSquare },
    { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { href: '/dashboard/log', label: 'Log', icon: PlusCircle },
    { href: '/meal-builder', label: 'Builder', icon: ChefHat },
    { href: '/profile', label: 'Profile', icon: User },
] as const;

interface AppShellProps {
    children: React.ReactNode;
    fullHeight?: boolean;
}

export function AppShell({ children, fullHeight = false }: AppShellProps) {
    const pathname = usePathname();

    const isActive = (href: string) => {
        if (href === '/dashboard') {
            return pathname === '/dashboard';
        }
        return pathname === href || pathname.startsWith(`${href}/`);
    };

    return (
        <div
            className={cn(
                'flex flex-col bg-stone-50',
                fullHeight ? 'h-dvh overflow-hidden' : 'min-h-dvh',
            )}
        >
            <header className="sticky top-0 z-40 border-b border-stone-200 bg-white/95 backdrop-blur-xs shrink-0">
                <div className="max-w-6xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
                    <Link href="/chat" className="flex items-center gap-2.5 shrink-0">
                        <BrandMark size="sm" className="w-8 h-8 rounded-lg" />
                        <span className="font-bold tracking-tight text-stone-900 text-base">
                            {BRAND.name}
                        </span>
                    </Link>

                    <nav aria-label="Primary" className="hidden md:flex items-center gap-1">
                        {DESKTOP_NAV.map((item) => {
                            const Icon = item.icon;
                            const active = isActive(item.href);
                            return (
                                <Link
                                    key={item.href}
                                    href={item.href}
                                    className={cn(
                                        'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors',
                                        active
                                            ? 'bg-red-50 text-[#881C1C]'
                                            : 'text-stone-600 hover:text-stone-900 hover:bg-stone-100',
                                    )}
                                >
                                    <Icon className="w-4 h-4" />
                                    {item.label}
                                </Link>
                            );
                        })}
                    </nav>

                    <div className="flex items-center gap-1.5">
                        <PlateHeaderButton />
                        <Link
                            href="/search"
                            aria-label="Search menus"
                            className={cn(
                                'md:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg transition-colors',
                                isActive('/search')
                                    ? 'bg-red-50 text-[#881C1C]'
                                    : 'text-stone-600 hover:bg-stone-100',
                            )}
                        >
                            <Search className="w-5 h-5" />
                        </Link>
                        <Link
                            href="/profile"
                            className={cn(
                                'hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors',
                                isActive('/profile')
                                    ? 'bg-red-50 text-[#881C1C]'
                                    : 'text-stone-600 hover:text-stone-900 hover:bg-stone-100',
                            )}
                        >
                            <User className="w-4 h-4" />
                            Profile
                        </Link>
                    </div>
                </div>
            </header>

            <div
                className={cn(
                    'flex-1 flex flex-col',
                    fullHeight
                        ? 'min-h-0 overflow-hidden pb-[calc(3.75rem+env(safe-area-inset-bottom))] md:pb-0'
                        : 'pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-8',
                )}
            >
                {children}
            </div>

            <nav
                aria-label="Mobile navigation"
                className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-stone-200 bg-white/95 backdrop-blur-xs pb-[env(safe-area-inset-bottom)]"
            >
                <div className="grid grid-cols-5 h-15">
                    {MOBILE_TABS.map((item) => {
                        const Icon = item.icon;
                        const active = isActive(item.href);
                        return (
                            <Link
                                key={item.href}
                                href={item.href}
                                className={cn(
                                    'flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors',
                                    active ? 'text-[#881C1C]' : 'text-stone-500 hover:text-stone-900',
                                )}
                            >
                                <Icon className={cn('w-5 h-5', active && 'stroke-[2.25]')} />
                                <span>{item.label}</span>
                            </Link>
                        );
                    })}
                </div>
            </nav>
        </div>
    );
}
