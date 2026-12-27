// Shapes shared by a copy and the hub. Types only: nothing here exists at run time,
// so a copy's computer needs no files except copy.ts.

export type Block = { type: string; [k: string]: unknown };
export type ToolUse = { type: 'tool_use'; id: string; name: string; input: unknown };
export type ToolResult = { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean };
export type Msg = { role: 'user' | 'assistant'; content: string | Block[] };

export type Topic = 'taste' | 'money' | 'time' | 'people' | 'other';

/** One way the owner could answer. `means` says what happens if they pick it. */
export type Option = { label: string; means: string };

/** A decision that belongs to the owner. `why` is the fact the agent found that made it ask. */
export type Question = { ask: string; why: string; topic: Topic; options: Option[] };

/** Something the agent wants to do in the real world. It is written down, never done, until the owner says so. */
export type Held = { kind: 'message' | 'booking' | 'purchase' | 'publish'; to: string; text: string };

export type Section = { kind: 'timeline' | 'list' | 'money' | 'text'; heading: string; rows: { a: string; b: string }[] };

/** A finished piece of work: a web page the agent wrote, or a plan in sections. */
export type Done = { title: string; summary: string; page: string | null; sections: Section[]; at: number };

export type Step = { kind: 'look' | 'read' | 'write' | 'run' | 'hold' | 'ask' | 'finish' | 'oops'; text: string };

export type FileInfo = { path: string; bytes: number; sha: string };

export type MindStatus = 'blank' | 'working' | 'asked' | 'finished';

/** Everything the agent is. This is the whole contents of mind.json. */
export type Mind = {
  status: MindStatus;
  /** How many replies from the model this mind has taken in. */
  turn: number;
  messages: Msg[];
  /** Set while it is stopped at a question: the tool call that is still waiting for its result. */
  open: { question: Question; call: string; ready: ToolResult[] } | null;
  answers: { ask: string; answer: string }[];
  held: Held[];
  /** Files the agent wrote itself. The public view shows these and never the owner's own files. */
  made: string[];
  done: Done | null;
  /** The last request and what it led to, so that a repeated request does nothing twice. */
  last: { turn: number; out: ActOut } | null;
  nudges: number;
};

export type BeginIn = { messages: Msg[]; files: { path: string; base64: string }[] };
export type ActIn = { turn: number; content: Block[]; given?: Record<string, string> };
export type ActOut = {
  turn: number;
  status: MindStatus;
  steps: Step[];
  question: Question | null;
  done: Done | null;
  held: Held[];
};
export type AnswerIn = { turn: number; answer: string };
