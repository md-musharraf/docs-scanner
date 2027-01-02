import React from 'react';
import type { LucideIcon } from 'lucide-react';
import { triggerHaptic } from '../../utils/formatters';

interface ActionButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'indigo' | 'emerald' | 'amber' | 'purple' | 'cyan' | 'secondary' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  isLoading?: boolean;
  loadingText?: string;
  icon?: LucideIcon;
  iconPosition?: 'left' | 'right';
  fullWidth?: boolean;
  haptic?: boolean;
}

const variantClasses = {
  primary: 'btn-navy border border-transparent touch-press',
  indigo: 'btn-navy border border-transparent touch-press',
  emerald: 'bg-[#1B6E3A] hover:bg-[#16592F] text-white border border-transparent touch-press',
  amber: 'bg-[#8F5400] hover:bg-[#734300] text-white border border-transparent touch-press',
  purple: 'btn-navy border border-transparent touch-press',
  cyan: 'btn-navy border border-transparent touch-press',
  secondary:
    'bg-paper-container hover:bg-paper-high text-ink border border-paper-border touch-press',
  danger:
    'bg-crimson-bg hover:opacity-90 text-crimson-ink border border-transparent touch-press',
  ghost:
    'bg-transparent hover:bg-paper-container text-ink-muted hover:text-ink border border-transparent touch-press',
};

const sizeClasses = {
  sm: 'px-3 py-2 text-xs rounded-lg min-h-[38px]',
  md: 'px-4 py-2.5 text-sm rounded-lg min-h-[44px]',
  lg: 'px-5 py-3 text-sm sm:text-base font-bold rounded-lg min-h-[48px]',
};

export const ActionButton: React.FC<ActionButtonProps> = ({
  children,
  variant = 'primary',
  size = 'md',
  isLoading = false,
  loadingText,
  icon: Icon,
  iconPosition = 'left',
  fullWidth = false,
  haptic = true,
  disabled,
  onClick,
  className = '',
  ...props
}) => {
  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (disabled || isLoading) return;
    if (haptic) triggerHaptic();
    if (onClick) onClick(e);
  };

  return (
    <button
      {...props}
      disabled={disabled || isLoading}
      onClick={handleClick}
      className={`inline-flex items-center justify-center font-bold select-none cursor-pointer transition-colors duration-150 disabled:opacity-45 disabled:cursor-not-allowed disabled:pointer-events-none ${
        variantClasses[variant]
      } ${sizeClasses[size]} ${fullWidth ? 'w-full' : ''} ${className}`}
    >
      {isLoading ? (
        <span className="flex items-center gap-2">
          <span className="w-4 h-4 border-2 border-current/30 border-t-current rounded-full animate-spin" />
          <span>{loadingText || 'Processing...'}</span>
        </span>
      ) : (
        <span className="flex items-center gap-2">
          {Icon && iconPosition === 'left' && <Icon className="w-4 h-4 flex-shrink-0" />}
          <span>{children}</span>
          {Icon && iconPosition === 'right' && <Icon className="w-4 h-4 flex-shrink-0" />}
        </span>
      )}
    </button>
  );
};
