export const EXPORT_PROGRESS_ATTR = 'data-ddoc-export-progress';

const PAINT_FALLBACK_MS = 100;

// The same floating pill inline-loader.ts shows when the editor is unfocused.
export function showExportProgress(text: string): {
  painted: Promise<void>;
  remove(): void;
} {
  const el = document.createElement('div');
  el.setAttribute(EXPORT_PROGRESS_ATTR, '');
  el.setAttribute('role', 'status');
  el.textContent = text;
  el.className =
    'py-2 px-4 animate-pulse bg-black text-white text-sm font-medium rounded text-center w-fit mx-auto z-[999] left-0 right-0 absolute transition-all';
  el.style.bottom = '30px';
  el.style.transform = 'translateY(-1px)';
  document.body.appendChild(el);

  // rAF pauses in a hidden tab, so a timer backs the two frames.
  const painted = new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, PAINT_FALLBACK_MS);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        clearTimeout(timer);
        resolve();
      }),
    );
  });

  return { painted, remove: () => el.remove() };
}
