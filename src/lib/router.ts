import { useEffect, useState, useCallback } from 'react';

export type Route =
  | { name: 'feed' }
  | { name: 'quickclips' }
  | { name: 'watch'; id: string }
  | { name: 'creator'; id: string }
  | { name: 'upload' }
  | { name: 'collections' }
  | { name: 'collection'; id: string }
  | { name: 'login' }
  | { name: 'signup' }
  | { name: 'profile' }
  | { name: 'trending' }
  | { name: 'search'; q: string }
  | { name: 'studio' }
  | { name: 'history' }
  | { name: 'alerts' }
  | { name: 'admin' };

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function parseHash(hash: string): Route {
  const h = hash.replace(/^#\/?/, '').trim();
  if (!h) return { name: 'feed' };
  const parts = h.split('/');
  switch (parts[0]) {
    case 'quickclips': return { name: 'quickclips' };
    case 'trending': return { name: 'trending' };
    case 'watch': return parts[1] ? { name: 'watch', id: parts[1] } : { name: 'feed' };
    case 'creator': return parts[1] ? { name: 'creator', id: parts[1] } : { name: 'feed' };
    case 'upload': return { name: 'upload' };
    case 'collections': return { name: 'collections' };
    case 'collection': return parts[1] ? { name: 'collection', id: parts[1] } : { name: 'collections' };
    case 'login': return { name: 'login' };
    case 'signup': return { name: 'signup' };
    case 'profile': return { name: 'profile' };
    case 'search': return { name: 'search', q: parts[1] ? safeDecode(parts[1]) : '' };
    case 'studio': return { name: 'studio' };
    case 'history': return { name: 'history' };
    case 'alerts': return { name: 'alerts' };
    case 'admin': return { name: 'admin' };
    default: return { name: 'feed' };
  }
}

export function routeToHash(route: Route): string {
  switch (route.name) {
    case 'feed': return '#/';
    case 'quickclips': return '#/quickclips';
    case 'trending': return '#/trending';
    case 'watch': return `#/watch/${route.id}`;
    case 'creator': return `#/creator/${route.id}`;
    case 'upload': return '#/upload';
    case 'collections': return '#/collections';
    case 'collection': return `#/collection/${route.id}`;
    case 'login': return '#/login';
    case 'signup': return '#/signup';
    case 'profile': return '#/profile';
    case 'search': return `#/search/${encodeURIComponent(route.q)}`;
    case 'studio': return '#/studio';
    case 'history': return '#/history';
    case 'alerts': return '#/alerts';
    case 'admin': return '#/admin';
  }
}

export function useRoute(): [Route, (r: Route) => void] {
  const [route, setRouteState] = useState<Route>(() => parseHash(window.location.hash));

  useEffect(() => {
    const onChange = () => setRouteState(parseHash(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  const setRoute = useCallback((r: Route) => {
    window.location.hash = routeToHash(r);
  }, []);

  return [route, setRoute];
}

export function navigate(r: Route) {
  window.location.hash = routeToHash(r);
}
