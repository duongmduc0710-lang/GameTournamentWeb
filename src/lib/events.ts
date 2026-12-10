import { EventEmitter } from "node:events";

export interface TournamentEvent {
  type:
    | "tournament.updated"
    | "teams.updated"
    | "bracket.generated"
    | "match.updated"
    | "audit.logged";
  tournamentSlug: string;
  timestamp: string;
  detail?: Record<string, unknown>;
}

type GlobalEventBus = typeof globalThis & {
  __tourneyEventBus?: EventEmitter;
};

const g = globalThis as GlobalEventBus;

function getBus(): EventEmitter {
  if (!g.__tourneyEventBus) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(500);
    g.__tourneyEventBus = emitter;
  }
  return g.__tourneyEventBus;
}

export function publishTournamentEvent(event: TournamentEvent): void {
  getBus().emit(`tournament:${event.tournamentSlug}`, event);
}

export function subscribeTournamentEvents(
  slug: string,
  listener: (event: TournamentEvent) => void,
): () => void {
  const bus = getBus();
  const channel = `tournament:${slug}`;
  bus.on(channel, listener);
  return () => {
    bus.off(channel, listener);
  };
}
