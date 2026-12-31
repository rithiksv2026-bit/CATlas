import React from 'react';
import {Loader2} from 'lucide-react';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  isLoading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

export function Button({children, variant = 'primary', size = 'md', isLoading = false, leftIcon, rightIcon, className = '', disabled, ...props}: ButtonProps) {
  return <button className={`btn ${className}`} data-variant={variant} data-size={size} disabled={disabled || isLoading} aria-busy={isLoading || undefined} {...props}>
    {isLoading ? <Loader2 size={16} className="spin" aria-hidden="true"/> : leftIcon}
    <span>{children}</span>
    {!isLoading && rightIcon}
  </button>;
}
