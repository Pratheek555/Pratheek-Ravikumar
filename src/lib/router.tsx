import { useEffect, useState } from "react";

export type Route =
  | { page: "home" }
  | { page: "blog-index" }
  | { page: "blog-write"; slug?: string }
  | { page: "blog-post"; slug: string }
  | { page: "not-found"; path: string };

const NAVIGATE_EVENT = "app:navigate";

export function parseRoute(pathname: string): Route {
  const normalized = pathname.replace(/\/+$/, "") || "/";

  if (normalized === "/") {
    return { page: "home" };
  }

  if (normalized === "/blog") {
    return { page: "blog-index" };
  }

  if (normalized === "/blog/write") {
    return { page: "blog-write" };
  }

  if (normalized.startsWith("/blog/write/")) {
    const rawSlug = normalized.slice("/blog/write/".length);
    if (rawSlug && !rawSlug.includes("/")) {
      try {
        const slug = decodeURIComponent(rawSlug);
        if (slug) {
          return { page: "blog-write", slug };
        }
      } catch {
        return { page: "not-found", path: normalized };
      }
    }
    return { page: "not-found", path: normalized };
  }

  if (normalized.startsWith("/blog/")) {
    const rawSlug = normalized.slice("/blog/".length);
    if (rawSlug && !rawSlug.includes("/")) {
      try {
        const slug = decodeURIComponent(rawSlug);
        if (slug) {
          return { page: "blog-post", slug };
        }
      } catch {
        return { page: "not-found", path: normalized };
      }
    }
  }

  return { page: "not-found", path: normalized };
}

export function navigate(to: string): void {
  const current =
    window.location.pathname + window.location.search + window.location.hash;
  if (to !== current) {
    window.history.pushState(null, "", to);
  }
  window.dispatchEvent(new CustomEvent(NAVIGATE_EVENT));
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() =>
    parseRoute(window.location.pathname),
  );

  useEffect(() => {
    function handleRouteChange() {
      setRoute(parseRoute(window.location.pathname));
    }

    window.addEventListener("popstate", handleRouteChange);
    window.addEventListener(NAVIGATE_EVENT, handleRouteChange);
    return () => {
      window.removeEventListener("popstate", handleRouteChange);
      window.removeEventListener(NAVIGATE_EVENT, handleRouteChange);
    };
  }, []);

  return route;
}

export interface AppLinkProps
  extends React.AnchorHTMLAttributes<HTMLAnchorElement> {
  href: string;
}

export function AppLink({
  href,
  onClick,
  target,
  ...props
}: AppLinkProps): React.ReactNode {
  function handleClick(event: React.MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (event.defaultPrevented) {
      return;
    }

    const isInternalPath = href.startsWith("/") && !href.startsWith("//");
    const isPlainLeftClick =
      event.button === 0 &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.shiftKey &&
      !event.altKey &&
      !target;

    if (isInternalPath && isPlainLeftClick) {
      event.preventDefault();
      navigate(href);
    }
  }

  return <a href={href} target={target} onClick={handleClick} {...props} />;
}
