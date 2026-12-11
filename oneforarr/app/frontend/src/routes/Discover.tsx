// Discover: shelves of trending, new and popular movies and shows on the
// streaming services, like browsing a streaming app. Titles already
// downloaded are left out. Tap one to read about it and add it.
// The magnifying glass searches TMDB for any movie or show by title.

import { useEffect, useRef, useState, type FormEvent } from "react";
import { errorText } from "../components/Form";
import { SearchIcon } from "../components/Icons";
import { Poster } from "../components/MovieBits";
import { api, type DiscoverItem, type DiscoverPage, type MovieLookup, type Preset, type SettingsView } from "../lib/api";
import { formatAge, formatDate } from "../lib/format";
import { onLinkClick } from "../lib/router";

// The last page shown, so coming back to Discover (or reloading the browser)
// shows it at once. The server keeps the TMDB lists for 6 hours anyway; the
// quiet re-check on each visit only hides titles downloaded since.
let lastPage: DiscoverPage | null = readSaved();

function readSaved(): DiscoverPage | null {
  try {
    const raw = window.localStorage.getItem("discover");
    return raw ? (JSON.parse(raw) as DiscoverPage) : null;
  } catch {
    return null;
  }
}

function remember(p: DiscoverPage) {
  lastPage = p;
  try {
    window.localStorage.setItem("discover", JSON.stringify(p));
  } catch {
    // Storage full or off: it's only a shortcut.
  }
}

export function Discover() {
  const [page, setPage] = useState<DiscoverPage | null>(lastPage);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<DiscoverItem | null>(null);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [searching, setSearching] = useState(false);

  // The server's saved lists are used (it asks TMDB again every 6 hours).
  // When a page is already on screen, nothing changes while this quick
  // check runs.
  async function load() {
    const first = !lastPage;
    if (first) setBusy(true);
    setError("");
    try {
      const p = await api.get<DiscoverPage>("/api/discover");
      remember(p);
      setPage(p);
    } catch (err) {
      if (first) setError(errorText(err));
    } finally {
      if (first) setBusy(false);
    }
  }
  useEffect(() => { load(); }, []);

  return (
    <>
      <header className="page-head">
        <h1>Discover</h1>
        {searching ? (
          <button type="button" className="button" onClick={() => setSearching(false)}>Cancel</button>
        ) : (
          <button type="button" className="button primary icon-button" onClick={() => setSearching(true)}
            aria-label="Search movies and shows" title="Search movies and shows">
            <SearchIcon />
          </button>
        )}
      </header>

      {searching && <TitleSearch added={added} onOpen={setOpen} />}

      {!searching && error && <p className="error" role="alert">{error}</p>}
      {!searching && !page && busy && <p className="muted">Gathering what's on the streaming services… the first time takes a few seconds.</p>}

      {!searching && page?.rows.map((row) => (
        <section key={row.id} className="shelf" aria-label={row.title}>
          <h2 className="shelf-title">
            {row.logoPath && <img className="shelf-logo" src={`https://image.tmdb.org/t/p/w92${row.logoPath}`} alt="" />}
            {row.title}
          </h2>
          <ul className="shelf-row">
            {row.items.map((it) => (
              <li key={`${it.kind}:${it.tmdbId}`}><TitleCard item={it} added={added} onOpen={setOpen} /></li>
            ))}
          </ul>
        </section>
      ))}

      {!searching && page && (
        <p className="muted small">
          {page.rows.length === 0 && "Nothing to show: everything here is already downloaded. "}
          Lists from <a href="https://www.themoviedb.org" target="_blank" rel="noreferrer">TMDB</a>; which service streams
          what comes from <a href="https://www.justwatch.com" target="_blank" rel="noreferrer">JustWatch</a>. Country: {page.region}{" "}
          (change it in <a href="/settings" onClick={onLinkClick}>Settings</a>). Updated {formatAge(page.updatedAt) === "now" ? "just now" : `${formatAge(page.updatedAt)} ago`}.
          {page.problems && page.problems.length > 0 && ` Some rows are missing: ${page.problems.join("; ")}`}
        </p>
      )}

      {open && (
        <Details item={open} added={added.has(`${open.kind}:${open.tmdbId}`)} onClose={() => setOpen(null)}
          onAdded={() => setAdded((s) => new Set(s).add(`${open.kind}:${open.tmdbId}`))} />
      )}
    </>
  );
}

// TitleCard is one poster on a shelf or in the search results; tapping it
// opens the sheet.
function TitleCard({ item, added, onOpen }: { item: DiscoverItem; added: Set<string>; onOpen: (it: DiscoverItem) => void }) {
  const inApp = item.inApp || added.has(`${item.kind}:${item.tmdbId}`);
  const when = item.kind === "movie" && item.releaseDate ? ` · ${formatDate(item.releaseDate)}` : item.year ? ` · ${item.year}` : "";
  return (
    <button type="button" className="shelf-card" onClick={() => onOpen(item)}>
      <Poster path={item.posterPath} title={item.title} width={342} />
      {inApp && <span className="badge badge-wanted">In app</span>}
      <span className="poster-title">{item.title}</span>
      <span className="muted small">{item.kind === "show" ? "Show" : "Movie"}{when}</span>
    </button>
  );
}

// TitleSearch looks up a title on TMDB as both a movie and a show, and lists
// the matches as posters, with tabs to switch between movies (first) and
// shows. Tapping one opens the same sheet as the shelves.
function TitleSearch({ added, onOpen }: { added: Set<string>; onOpen: (it: DiscoverItem) => void }) {
  const [text, setText] = useState("");
  const [results, setResults] = useState<{ movies: DiscoverItem[]; shows: DiscoverItem[] } | null>(null);
  const [tab, setTab] = useState<"movies" | "shows">("movies");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function search(e: FormEvent) {
    e.preventDefault();
    const q = encodeURIComponent(text.trim());
    if (!q) return;
    setBusy(true);
    setError("");
    try {
      const [movies, shows] = await Promise.all([
        api.get<MovieLookup[]>(`/api/movies/lookup?q=${q}`),
        api.get<MovieLookup[]>(`/api/shows/lookup?q=${q}`),
      ]);
      setResults({ movies: movies.map((r) => fromLookup(r, "movie")), shows: shows.map((r) => fromLookup(r, "show")) });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const shown = results ? results[tab] : [];
  return (
    <>
      <form className="card search-form" onSubmit={search}>
        <input type="search" placeholder="Movie or show title" value={text} autoFocus
          onChange={(e) => setText(e.target.value)} aria-label="Movie or show title" enterKeyHint="search" />
        <button className="button primary" disabled={busy}>{busy ? "Searching…" : "Search"}</button>
      </form>

      {error && <p className="error" role="alert">{error}</p>}

      {results && (
        <div className="chips" role="group" aria-label="Show">
          {(["movies", "shows"] as const).map((t) => (
            <button key={t} type="button" className="chip" aria-pressed={tab === t} onClick={() => setTab(t)}>
              {t === "movies" ? "Movies" : "Shows"} ({results[t].length})
            </button>
          ))}
        </div>
      )}

      {results && shown.length === 0 && <p className="muted">No {tab} found on TMDB.</p>}
      <ul className="poster-grid">
        {shown.map((it) => (
          <li key={it.tmdbId}><TitleCard item={it} added={added} onOpen={onOpen} /></li>
        ))}
      </ul>
    </>
  );
}

// fromLookup turns a search match into the shape the cards and sheet use.
// Search matches have no wide picture or rating; the sheet does without.
function fromLookup(r: MovieLookup, kind: "movie" | "show"): DiscoverItem {
  return {
    kind, tmdbId: r.tmdbId, title: r.title, year: r.year, overview: r.overview,
    posterPath: r.posterPath, backdropPath: "", rating: 0, votes: 0, inApp: r.inLibrary,
  };
}

const followOptions = [
  { id: "all", label: "All episodes" },
  { id: "future", label: "Future episodes only" },
  { id: "latest", label: "Latest season and new ones" },
  { id: "none", label: "Nothing (choose later)" },
];

// Details is the sheet that opens over the page for one title.
function Details({ item, added, onClose, onAdded }: { item: DiscoverItem; added: boolean; onClose: () => void; onAdded: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [quality, setQuality] = useState("");
  const [follow, setFollow] = useState("none"); // nothing followed until you choose
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(added || item.inApp);
  const path = `/${item.kind === "show" ? "shows" : "movies"}`;

  useEffect(() => {
    dialog.current?.showModal();
    api.get<Preset[]>("/api/movies/presets").then(setPresets).catch(() => {});
    api.get<SettingsView>("/api/settings")
      .then((s) => setQuality(item.kind === "show" ? s.shows.quality : s.movies.quality))
      .catch(() => setQuality("1080p"));
  }, [item]);

  async function add() {
    setBusy(true);
    setError("");
    try {
      const body = item.kind === "show"
        ? { tmdbId: item.tmdbId, quality, monitor: follow, search: follow !== "none" }
        : { tmdbId: item.tmdbId, quality, search: true };
      await api.post(`/api${path}`, body);
      setDone(true);
      onAdded();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} className="sheet" onClose={onClose} onClick={(e) => { if (e.target === dialog.current) dialog.current?.close(); }}>
      <div className="sheet-body">
        {item.backdropPath && (
          <div className="sheet-picture">
            <img className="sheet-backdrop" src={`https://image.tmdb.org/t/p/w780${item.backdropPath}`} alt="" />
          </div>
        )}
        <div className="sheet-text">
          {/* tabIndex makes the title the first thing that can take focus, so
              opening the sheet focuses it, not the Quality list (on iPhone a
              focused list pops open its picker). */}
          <h2 tabIndex={-1} className="sheet-title">{item.title}</h2>
          <button type="button" className="sheet-close" aria-label="Close" title="Close" onClick={() => dialog.current?.close()}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
          <p className="muted small">
            {item.kind === "show" ? "Show" : "Movie"}
            {item.kind === "movie" && item.releaseDate ? ` · Released ${formatDate(item.releaseDate)}` : item.year ? ` · ${item.year}` : ""}
            {item.votes > 0 ? ` · ★ ${item.rating.toFixed(1)}` : ""}
          </p>
          <Description text={item.overview || "No description on TMDB."} />

          {done ? (
            <a className="button primary" href={`${path}/${item.tmdbId}`} onClick={(e) => { dialog.current?.close(); onLinkClick(e); }}>
              Open {item.kind === "show" ? "show" : "movie"}
            </a>
          ) : (
            <div className="sheet-form">
              <label className="field">
                <span>Quality</span>
                <select value={quality} onChange={(e) => setQuality(e.target.value)}>
                  {presets.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
              </label>
              {item.kind === "show" && (
                <label className="field">
                  <span>Follow</span>
                  <select value={follow} onChange={(e) => setFollow(e.target.value)}>
                    {followOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                  </select>
                </label>
              )}
              <button type="button" className="button primary" onClick={add} disabled={busy || !quality}>
                {busy ? "Adding…" : item.kind === "show" && follow === "none" ? "Add" : "Add and search"}
              </button>
            </div>
          )}
          {error && <p className="error" role="alert">{error}</p>}
        </div>
      </div>
    </dialog>
  );
}

// Description shows at most five lines, ending in "…", with "Read more" to
// show the rest. The link only appears when the text is actually cut off.
// It's measured whenever the paragraph changes size: the sheet is still
// hidden when this first draws, so a one-time check would see nothing cut.
function Description({ text }: { text: string }) {
  const para = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);

  useEffect(() => {
    const p = para.current;
    if (!p || open) return;
    const measure = () => setCut(p.scrollHeight > p.clientHeight + 1);
    const watcher = new ResizeObserver(measure);
    watcher.observe(p);
    measure();
    return () => watcher.disconnect();
  }, [text, open]);

  return (
    <div className="description">
      <p ref={para} className={open ? "" : "clamp-5"}>{text}</p>
      {cut && (
        <button type="button" className="link-button small" onClick={() => setOpen(!open)}>
          {open ? "Show less" : "Read more"}
        </button>
      )}
    </div>
  );
}
