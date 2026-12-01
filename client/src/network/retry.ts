/**
 * Sending something to the game server again when it could not be reached: a dropped connection
 * or a server restarting is over in seconds, and a finished night should not be lost to it.
 */

/** Seconds to wait before each further try at saving a solo run. */
export const RUN_RETRY: readonly number[] = [2, 4, 6];

/**
 * No try at saving a run begins later than this many seconds after the first. The server keeps
 * 15 s between one player's runs, so if a try did arrive and only its answer was lost, the
 * copies sent after it are refused there and the run is not counted twice.
 */
export const RUN_WITHIN = 13;

/**
 * Whether a failed request never got an answer from the game server itself: no connection
 * (status 0, see `net.api`) or the host's proxy answering for a server that is restarting.
 * A refusal (too many runs, a run that can't be real) is an answer and is not sent again.
 */
export function unreachable(e: unknown): boolean {
  const s = (e as { status?: unknown } | null)?.status;
  return s === 0 || s === 502 || s === 503 || s === 504;
}

export interface RetryClock {
  sleep: (seconds: number) => Promise<void>;
  /** Seconds, from any fixed start. */
  now: () => number;
}

const wall: RetryClock = {
  sleep: (seconds) => new Promise<void>((r) => setTimeout(r, seconds * 1000)),
  now: () => performance.now() / 1000,
};

/**
 * Runs `send`, and again after each of `waits` (seconds) for as long as it fails in a way `again`
 * says is worth another try and the next try would still begin `within` seconds of the first.
 * Throws the last failure.
 */
export async function withRetry<T>(send: () => Promise<T>, again: (e: unknown) => boolean, waits: readonly number[], within = Infinity, clock: RetryClock = wall): Promise<T> {
  const began = clock.now();
  for (let i = 0; ; i++) {
    try {
      return await send();
    } catch (e) {
      if (i >= waits.length || !again(e) || clock.now() - began + waits[i] >= within) throw e;
      await clock.sleep(waits[i]);
    }
  }
}
