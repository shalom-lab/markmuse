import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Ellipsis } from 'lucide-react';

type Action = { title: string; run: () => void; danger?: boolean };

export default function FileActions({ label, actions, className = '' }: {
  label: string;
  actions: Action[];
  className?: string;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    if (!position) return;
    panel.current?.querySelector('button')?.focus();
    const close = () => setPosition(null);
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.current?.contains(event.target) && !anchor.current?.contains(event.target)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        close();
        anchor.current?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [position]);

  return (
    <>
      <button ref={anchor} type="button" title={label} aria-label={label} aria-expanded={!!position}
        className={`grid h-7 w-7 shrink-0 place-items-center rounded-md text-gray-500 hover:bg-gray-200 hover:text-gray-800 focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 ${className} ${position ? '!opacity-100 bg-gray-200' : ''}`}
        onDoubleClick={event => event.stopPropagation()}
        onClick={event => {
          event.stopPropagation();
          const r = event.currentTarget.getBoundingClientRect();
          const height = actions.length * 32 + 10;
          const top = r.bottom + height + 8 <= window.innerHeight ? r.bottom + 4 : Math.max(8, r.top - height - 4);
          setPosition(position ? null : { top, left: Math.max(8, r.right - 152) });
        }}
      ><Ellipsis size={16} aria-hidden="true" /></button>
      {position && createPortal(
        <div ref={panel} role="group" aria-label={label} style={position}
          onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
          className="fixed z-50 w-[152px] rounded-lg border border-gray-200 bg-white p-1 shadow-lg">
          {actions.map(action => (
            <button key={action.title} type="button"
              onClick={() => { setPosition(null); action.run(); }}
              className={`block h-8 w-full rounded-md px-2.5 text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 ${action.danger ? 'text-red-600 hover:bg-red-50' : 'text-gray-700 hover:bg-gray-100'}`}
            >{action.title}</button>
          ))}
        </div>, document.body)}
    </>
  );
}
