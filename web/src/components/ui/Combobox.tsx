import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Icon } from './Icon';
import { Spinner } from './States';

/** The value, updated only after it has stopped changing for `ms` (search-as-you-type). */
export function useDebouncedValue<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

export interface ComboboxProps<T> {
  label: string;
  /** Keep the label for screen readers only (a search box in a top bar). */
  hideLabel?: boolean;
  placeholder?: string;
  /**
   * Called with the trimmed query after `debounceMs` once it has `minChars` or more. Fetch suggestions here (e.g.
   * set a query key) and pass them back through `items`.
   */
  onSearch: (query: string) => void;
  /** Suggestions for the current query. */
  items: T[];
  getKey: (item: T) => string;
  getLabel: (item: T) => string;
  /** Optional second muted line under the label. */
  getDescription?: (item: T) => string | undefined;
  /** Full custom row; overrides label + description. */
  renderItem?: (item: T, active: boolean) => ReactNode;
  onSelect: (item: T) => void;
  loading?: boolean;
  /** Shown instead of the list when the search failed. */
  error?: string;
  /** Shown when the search finished with no items. */
  emptyText?: string;
  minChars?: number;
  debounceMs?: number;
  /** Most suggestions shown. */
  limit?: number;
  className?: string;
}

/**
 * Search box with suggestions: the ARIA 1.2 combobox pattern (input + listbox). Arrow keys move, Enter picks the
 * highlighted (or first) suggestion, Esc closes, and the mouse works too. Loading, empty and error states show in
 * the dropdown, so the page never jumps.
 */
export function Combobox<T>({
  label,
  hideLabel = false,
  placeholder,
  onSearch,
  items,
  getKey,
  getLabel,
  getDescription,
  renderItem,
  onSelect,
  loading = false,
  error,
  emptyText = 'No matches',
  minChars = 2,
  debounceMs = 250,
  limit = 8,
  className = '',
}: ComboboxProps<T>) {
  const id = useId();
  const listId = `${id}-list`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const trimmed = query.trim();
  const debounced = useDebouncedValue(trimmed, debounceMs);

  // Keep the latest callback without re-running the effect when the parent passes a new function each render.
  const onSearchRef = useRef(onSearch);
  onSearchRef.current = onSearch;
  useEffect(() => {
    if (debounced.length >= minChars) onSearchRef.current(debounced);
  }, [debounced, minChars]);

  const shown = items.slice(0, limit);
  const waiting = loading || (trimmed.length >= minChars && trimmed !== debounced);
  const show = open && trimmed.length >= minChars;
  const listShown = show && !error && shown.length > 0;

  const pick = (item: T) => {
    setQuery(getLabel(item));
    setOpen(false);
    setActive(-1);
    onSelect(item);
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(shown.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter') {
      const item = shown[active] ?? shown[0];
      if (show && item) {
        e.preventDefault();
        pick(item);
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
      setActive(-1);
    }
  };

  return (
    <div className={`relative space-y-2 ${className}`}>
      <label
        htmlFor={`${id}-input`}
        className={hideLabel ? 'sr-only' : 'block text-[13px] font-medium text-ds-muted'}
      >
        {label}
      </label>
      <div className="flex h-11 items-center gap-2 rounded-ds border border-ds-border bg-ds-canvas px-3.5 transition-colors duration-200 focus-within:border-ds-accent hover:border-ds-border-strong">
        <Icon name="search" size={18} className="shrink-0 text-ds-muted" />
        <input
          ref={inputRef}
          id={`${id}-input`}
          type="search"
          role="combobox"
          aria-expanded={listShown}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={listShown && active >= 0 ? `${id}-opt-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
          value={query}
          placeholder={placeholder}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onFocus={() => setOpen(true)}
          // Delay so a click on an option lands before the list closes.
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={onKey}
          className="h-full w-full border-0 bg-transparent p-0 text-[15px] text-ds-text placeholder:text-ds-muted focus:outline-none focus:ring-0"
        />
        {waiting && show && <Spinner label="Searching" className="shrink-0 scale-75" />}
      </div>
      {show && (
        <div className="absolute inset-x-0 top-full z-50 mt-2 overflow-hidden rounded-ds-md border border-ds-border bg-ds-card animate-fade-in">
          {error ? (
            <p role="alert" className="px-4 py-3 text-sm text-ds-danger">
              {error}
            </p>
          ) : shown.length === 0 ? (
            !waiting && <p className="px-4 py-3 text-sm text-ds-muted">{emptyText}</p>
          ) : null}
          <ul
            id={listId}
            role="listbox"
            aria-label={label}
            hidden={!listShown}
            className="max-h-80 overflow-auto py-1"
          >
            {listShown &&
              shown.map((item, i) => {
                const description = getDescription?.(item);
                return (
                  <li
                    key={getKey(item)}
                    id={`${id}-opt-${i}`}
                    role="option"
                    aria-selected={i === active}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pick(item)}
                    onMouseEnter={() => setActive(i)}
                    className={`cursor-pointer px-4 py-2.5 ${i === active ? 'bg-ds-canvas' : ''}`}
                  >
                    {renderItem ? (
                      renderItem(item, i === active)
                    ) : (
                      <>
                        <span className="block truncate text-[15px] text-ds-text">{getLabel(item)}</span>
                        {description && (
                          <span className="block truncate text-[13px] text-ds-muted">{description}</span>
                        )}
                      </>
                    )}
                  </li>
                );
              })}
          </ul>
        </div>
      )}
    </div>
  );
}
