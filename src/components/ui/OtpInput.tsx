'use client';

import { useEffect, useRef, useState } from 'react';

interface OtpInputProps {
  length?: number;
  value: string;
  onChange: (value: string) => void;
  /** Fires once per completed code — guarded so AutoFill + a lingering keystroke can't double-submit. */
  onComplete?: (value: string) => void;
  onEnter?: () => void;
  disabled?: boolean;
  autoFocus?: boolean;
  id?: string;
  variant?: 'single' | 'boxed';
  /** 'single' variant only — classes for the one visible input. */
  className?: string;
  placeholder?: string;
  /** 'boxed' variant only — classes per box, or a function of (index, filled). */
  boxClassName?: string | ((index: number, filled: boolean) => string);
  boxStyle?: (index: number, filled: boolean) => React.CSSProperties | undefined;
}

/**
 * Single real <input autoComplete="one-time-code"> under the hood even in
 * "boxed" mode — iOS/Android only offer the AutoFill suggestion against one
 * physical field, so the visual boxes are just divs mirroring state, with
 * the real input absolutely positioned and invisible on top.
 */
export default function OtpInput({
  length = 6,
  value,
  onChange,
  onComplete,
  onEnter,
  disabled,
  autoFocus,
  id,
  variant = 'single',
  className = '',
  placeholder,
  boxClassName,
  boxStyle,
}: OtpInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const firedRef = useRef(false);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  useEffect(() => {
    if (value.length === length) {
      if (!firedRef.current) {
        firedRef.current = true;
        onComplete?.(value);
      }
    } else {
      firedRef.current = false;
    }
  }, [value, length, onComplete]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    onChange(e.target.value.replace(/\D/g, '').slice(0, length));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') onEnter?.();
  };

  const sharedInputProps = {
    ref: inputRef,
    id,
    type: 'text' as const,
    inputMode: 'numeric' as const,
    autoComplete: 'one-time-code',
    pattern: '[0-9]*',
    maxLength: length,
    value,
    onChange: handleChange,
    onKeyDown: handleKeyDown,
    disabled,
    'aria-label': 'Verification code',
  };

  if (variant === 'boxed') {
    return (
      <div className="relative" onClick={() => inputRef.current?.focus()}>
        <input
          {...sharedInputProps}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          className="absolute inset-0 z-10 h-full w-full cursor-text opacity-0"
          style={{ caretColor: 'transparent' }}
        />
        <div className="flex gap-2" aria-hidden="true">
          {Array.from({ length }).map((_, i) => {
            const char = value[i] ?? '';
            const isCursor = focused && i === value.length;
            const cls = typeof boxClassName === 'function' ? boxClassName(i, !!char) : boxClassName;
            return (
              <div key={i} className={cls} style={boxStyle?.(i, !!char)}>
                {char}
                {isCursor && !char && <span className="ml-px inline-block h-5 w-px animate-pulse bg-current" />}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return <input {...sharedInputProps} placeholder={placeholder} className={className} />;
}
