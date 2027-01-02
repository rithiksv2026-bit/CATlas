import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  closeDisabled?: boolean;
  title?: React.ReactNode;
  children: React.ReactNode;
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const modalStack: HTMLElement[] = [];
let savedBodyOverflow = '';

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  closeDisabled = false,
  title,
  children,
  maxWidth = 'md',
  className = '',
}) => {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const backdropDownRef = useRef(false);
  const close = useRef(onClose);
  close.current = () => { if (!closeDisabled) onClose(); };

  useEffect(() => {
    const element = panel.current;
    if (!isOpen || !element) return;
    const previous = document.activeElement;
    if (modalStack.length === 0) {
      savedBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    modalStack.push(element);
    element.focus({preventScroll:true});
    const handleKeyDown = (event: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== element) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        close.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const controls = [...element.querySelectorAll<HTMLElement>(
        'a[href],button:not(:disabled),input:not(:disabled):not([type=hidden]),select:not(:disabled),textarea:not(:disabled),summary,[tabindex="0"]',
      )].filter(control => control.getClientRects().length && getComputedStyle(control).visibility === 'visible');
      const first = controls[0];
      const last = controls.at(-1);
      const focus = document.activeElement;
      if (!first || !last || focus === element || !element.contains(focus) ||
          (event.shiftKey ? focus === first : focus === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      const idx = modalStack.lastIndexOf(element);
      if (idx !== -1) modalStack.splice(idx, 1);
      if (modalStack.length === 0) {
        document.body.style.overflow = savedBodyOverflow;
      }
      window.removeEventListener('keydown', handleKeyDown);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({preventScroll:true});
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const widths = {sm: 400, md: 460, lg: 540, xl: 700};

  const dialog = (
    <div 
      className="dialog-scrim"
      onMouseDown={(e) => { backdropDownRef.current = e.target === e.currentTarget; }}
      onClick={(e) => {
        const startedOnBackdrop = backdropDownRef.current;
        backdropDownRef.current = false;
        if (startedOnBackdrop && e.target === e.currentTarget) close.current();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby={title ? titleId : undefined}
      aria-label={title ? undefined : 'Dialog'}
    >
      <div 
        ref={panel}
        tabIndex={-1}
        className={`dialog ${className}`}
        style={{maxWidth: widths[maxWidth]}}
        onClick={(e) => e.stopPropagation()}
      >
        {title && (
          <div className="dialog-head">
            <h2 id={titleId}>
              {title}
            </h2>
            <button
              type="button"
              onClick={()=>close.current()}
              disabled={closeDisabled}
              className="icon-btn"
              aria-label="Close dialog"
            >
              <X size={18} aria-hidden="true"/>
            </button>
          </div>
        )}
        <div className="dialog-body">{children}</div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(dialog, document.body) : dialog;
};
