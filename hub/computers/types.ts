// What the hub needs from a computer it can copy. Two kinds exist:
//   sprites.ts   real Fly.io Sprites, where a copy is a whole Linux machine
//   folders.ts   folders on this machine, for tests and for trying the page without an account

export interface Computers {
  readonly kind: 'sprites' | 'folders';
  /** How many computers one job may use at once. With one, the hub rewinds it instead of copying it. */
  readonly most: number;
  /** Get a blank computer, ready to be given a job. Answers with its name, which is the one asked for unless it already had one. */
  first(name: string): Promise<string>;
  /** Remember this computer exactly as it is now, under a label. */
  save(name: string, label: string): Promise<void>;
  /** Make a new computer from a saved moment. The original carries on undisturbed. */
  copy(from: string, label: string, to: string): Promise<void>;
  /** Put a computer back to a saved moment. Anything since then is gone from it. */
  rewind(name: string, label: string): Promise<void>;
  /** Throw a computer away. */
  destroy(name: string): Promise<void>;
  /** Talk to a computer's mind door. */
  ask<T>(name: string, method: 'GET' | 'POST', path: string, body?: unknown): Promise<T>;
  /** Fetch one file the agent made. */
  file(name: string, path: string): Promise<Buffer>;
  /** The public address of a computer's view door, if it has one. */
  address(name: string): string | null;
  close(): Promise<void>;
}

/** A copy said no, and said why. */
export class Said extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** The computer itself could not be reached or controlled. */
export class Lost extends Error {}

/** There is no room for another computer right now: the plan's limit, or too many made in the last minute. */
export class Full extends Lost {
  /** How long to wait before asking for one again. */
  ms: number;
  constructor(message: string, ms: number) {
    super(message);
    this.ms = ms;
  }
}
