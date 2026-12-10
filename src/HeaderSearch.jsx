import React, { useEffect, useRef, useState } from "react";

export default function HeaderSearch({ onSearch, dark = false, initialQuery = "" }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(initialQuery);
  const rootRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const closeOutside = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  const submit = (event) => {
    event.preventDefault();
    setOpen(false);
    onSearch(query.trim());
  };

  return (
    <div ref={rootRef} className={`header-search${open ? " is-open" : ""}${dark ? " is-dark" : ""}`}>
      {open ? (
        <form className="header-search-form" role="search" onSubmit={submit} onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}>
          <input ref={inputRef} type="search" aria-label="Search albums" placeholder="Search albums" value={query} onChange={(event) => setQuery(event.target.value)} />
          <button className="icon-btn" type="submit" aria-label="Show search results">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>
          </button>
          <button className="icon-btn" type="button" aria-label="Close search" onClick={() => setOpen(false)}>×</button>
        </form>
      ) : (
        <button className="icon-btn" type="button" aria-label="Search albums" onClick={() => { setQuery(initialQuery); setOpen(true); }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>
        </button>
      )}
    </div>
  );
}
