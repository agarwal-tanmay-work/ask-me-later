import type { Block, Msg } from '../../copy/types.ts';

export type Thought = {
  job: string;
  system: string;
  messages: Msg[];
  canLookUp: boolean;
  /** Called while a long file is being written, so the page has something to show. */
  onWriting?(file: string, bytes: number): void;
};

/** The model would rather not. Asking again won't change that. */
export class Declined extends Error {}

/** It has done all it does in a day. Asking again today won't change that, but somebody else might help. */
export class Spent extends Error {}

export interface Brain {
  readonly name: string;
  /** When it can be asked again, if it can't be now. */
  readonly restsUntil?: number;
  /** Find out whether it is there, now and then. */
  wake?(): Promise<void>;
  think(t: Thought): Promise<{ content: Block[]; usd: number }>;
}
