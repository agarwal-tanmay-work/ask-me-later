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

export interface Brain {
  readonly name: string;
  think(t: Thought): Promise<{ content: Block[]; usd: number }>;
}
