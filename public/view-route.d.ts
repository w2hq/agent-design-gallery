interface ViewTarget {
  path?: string | null;
  group?: string | null;
  form?: string | null;
  element?: { id: string } | null;
}

interface ViewRoute {
  base?: string | null;
  scope: string;
  target: ViewTarget | null;
  onlyFrame?: string | null;
  isolated?: boolean;
  strict?: boolean;
}

export function viewerBase(pathname: string): string;
export function isViewPath(pathname: string): boolean;
export function readViewRoute(url: URL): ViewRoute;
export function viewURL(
  base: string | URL,
  scope: string,
  target?: ViewTarget,
  options?: { isolated?: boolean; onlyFrame?: string | null },
): URL;
