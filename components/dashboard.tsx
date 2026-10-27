"use client";

import { useEffect, useState } from "react";

export function Dashboard() {
  const [markup, setMarkup] = useState<string | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/dashboard.html")
      .then((response) => {
        if (!response.ok) throw new Error("Dashboard markup could not be loaded");
        return response.text();
      })
      .then((html) => {
        if (!cancelled) setMarkup(html);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (markup === null) return;

    const script = document.createElement("script");
    script.src = "/dashboard.js";
    script.defer = true;
    script.onerror = () => setError(true);
    document.body.appendChild(script);

    return () => script.remove();
  }, [markup]);

  if (error) {
    return <main className="dashboard-loading" role="alert">The dashboard could not be loaded. Refresh the page to try again.</main>;
  }

  if (markup === null) {
    return <main className="dashboard-loading" aria-live="polite">Loading CarePaws dashboard…</main>;
  }

  return <div className="dashboard-root" dangerouslySetInnerHTML={{ __html: markup }} />;
}
