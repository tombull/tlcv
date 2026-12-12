import { useCallback, useEffect, useMemo, useState } from "react";

const NAVIGATE_EVENT = "tlcv:navigate";

export interface NavigateOptions {
  replace?: boolean;
}

export interface RouteState {
  pathname: string;
  searchParams: URLSearchParams;
  navigate: (to: string, opts?: NavigateOptions) => void;
}

function readLocation(): { pathname: string; search: string } {
  if (typeof window === "undefined") {
    return { pathname: "/", search: "" };
  }
  return {
    pathname: window.location.pathname,
    search: window.location.search,
  };
}

export function navigateTo(to: string, opts?: NavigateOptions): void {
  if (typeof window === "undefined") {
    return;
  }

  const nextUrl = new URL(to, window.location.origin);
  const nextPath = `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`;
  const currentPath = `${window.location.pathname}${window.location.search}${window.location.hash}`;

  if (nextPath !== currentPath) {
    if (opts?.replace) {
      window.history.replaceState(null, "", nextPath);
    } else {
      window.history.pushState(null, "", nextPath);
    }
  }

  window.dispatchEvent(new Event(NAVIGATE_EVENT));
}

export function useRoute(): RouteState {
  const [loc, setLoc] = useState(readLocation);

  useEffect(() => {
    const sync = () => {
      setLoc(readLocation());
    };

    window.addEventListener("popstate", sync);
    window.addEventListener(NAVIGATE_EVENT, sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener(NAVIGATE_EVENT, sync);
    };
  }, []);

  const searchParams = useMemo(
    () => new URLSearchParams(loc.search),
    [loc.search],
  );

  const navigate = useCallback((to: string, opts?: NavigateOptions) => {
    navigateTo(to, opts);
  }, []);

  return {
    pathname: loc.pathname,
    searchParams,
    navigate,
  };
}
