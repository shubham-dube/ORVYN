import { type RouteContext, type RouteResult, routeOne } from './route';
import { splitCapture } from './split';

export * from './route';
export { splitCapture } from './split';
export { GO_COMMANDS, type GoCommand, matchGo } from './go';
export { CAPTURE_SUGGESTIONS, type CaptureSuggestion } from './suggestions';

/**
 * What the words become (spec 0028 §A): split into items (`splitCapture` documents the rules), each with its ranked
 * candidates. The first candidate is the router's pick.
 */
export function routeCapture(text: string, ctx: RouteContext): RouteResult {
  return { items: splitCapture(text, ctx).map((p) => ({ text: p, candidates: routeOne(p, ctx) })) };
}
