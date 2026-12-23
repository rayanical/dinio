import Image from 'next/image';
import { BRAND } from '@/lib/brand';
import { cn } from '@/lib/utils';

interface BrandMarkProps {
    size?: 'sm' | 'md' | 'lg';
    className?: string;
}

const SIZE_CONFIG = {
    sm: { px: 28, classes: 'w-7 h-7 rounded-md' },
    md: { px: 36, classes: 'w-9 h-9 rounded-lg' },
    lg: { px: 48, classes: 'w-12 h-12 rounded-xl' },
} as const;

export function BrandMark({ size = 'md', className }: BrandMarkProps) {
    const { px, classes } = SIZE_CONFIG[size];
    return (
        <Image
            src={BRAND.logoPath}
            alt={`${BRAND.name} logo`}
            width={px}
            height={px}
            priority
            className={cn('object-cover shrink-0 select-none', classes, className)}
        />
    );
}
