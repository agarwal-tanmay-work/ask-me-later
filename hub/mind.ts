// What the agent is told, and what it can do. The same words for every copy, so that copies share the model's
// cache of everything up to the question they split at.

import type Anthropic from '@anthropic-ai/sdk';

export const systemPrompt = (maxQuestions: number) => `You are a personal agent. You live on your own computer and do jobs for one person, the owner. The work folder on this computer holds the owner's files for this job. The owner is busy and may not be around.

How to work:
1. Look through the folder and read what matters before anything else. The useful facts are in there, and some of them disagree with each other.
2. Do everything you can without asking.
3. When you reach a decision that really is the owner's (their taste, money, time, or other people), call ask_owner. Ask because of something you found, and say what you found in "why", with the actual numbers, names or times. Offer two or three options that lead to clearly different results. Don't ask about anything the files already answer, anything you can sensibly decide yourself, or two things at once.
4. Ask at most ${maxQuestions} question${maxQuestions === 1 ? '' : 's'} in the whole job. Get some real work done between one question and the next.
5. You can't send, book, buy or publish anything, so never say that you have. When the job needs one of those, write it down with hold_action, worded so it could be sent as it is.
6. When the work is done and you have checked it, call finish.

You may be one of several copies of yourself, each given a different answer to the same question. Take the answer you were given as final and commit to it. A half-hearted version is no use to the owner. Never mention copies or versions in the work itself.

Write like a capable person who respects the reader's time: plain words, short sentences, real details from the files, nothing invented.`;

type Tool = Anthropic.Tool;
const str = (description: string) => ({ type: 'string' as const, description });

const TOOLS: Record<string, Tool> = {
  list_files: {
    name: 'list_files', description: 'List every file in the work folder with its size.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  read_file: {
    name: 'read_file', description: 'Read a text file from the work folder.',
    input_schema: { type: 'object', properties: { path: str('For example notes/guests.md') }, required: ['path'], additionalProperties: false },
  },
  write_file: {
    name: 'write_file', description: 'Create or replace a file in the work folder. Always give the whole file.',
    input_schema: {
      type: 'object', properties: { path: str('For example index.html'), text: str('The complete contents of the file') },
      required: ['path', 'text'], additionalProperties: false,
    },
  },
  run: {
    name: 'run', description: 'Run a shell command in the work folder, for sums, conversions and checks. There is no internet.',
    input_schema: { type: 'object', properties: { command: str('A bash command') }, required: ['command'], additionalProperties: false },
  },
  look_up: {
    name: 'look_up', description: 'Look something up on the web. Returns short extracts with their addresses. Use it for facts the files do not have.',
    input_schema: { type: 'object', properties: { query: str('What to look for') }, required: ['query'], additionalProperties: false },
  },
  hold_action: {
    name: 'hold_action',
    description: 'Write down something to be sent, booked, bought or published. It does not happen now. It only happens if the owner chooses this version and says go.',
    input_schema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['message', 'booking', 'purchase', 'publish'] },
        to: str('Who or where: a name, business or address from the files'),
        text: str('The exact words to send, or exactly what to book, buy or publish'),
      },
      required: ['kind', 'to', 'text'], additionalProperties: false,
    },
  },
  ask_owner: {
    name: 'ask_owner',
    description: 'Ask the owner to decide something that is theirs to decide. Work stops here until there is an answer.',
    input_schema: {
      type: 'object',
      properties: {
        ask: str('One short question, under 90 characters'),
        why: str('What you found that makes this worth asking, with the real numbers, names or times. One or two sentences.'),
        topic: { type: 'string', enum: ['taste', 'money', 'time', 'people', 'other'] },
        options: {
          type: 'array', description: 'Two or three answers',
          items: {
            type: 'object',
            properties: { label: str('The answer in one to four words'), means: str('What happens if they pick it, under 100 characters') },
            required: ['label', 'means'], additionalProperties: false,
          },
        },
      },
      required: ['ask', 'why', 'topic', 'options'], additionalProperties: false,
    },
  },
  finish: {
    name: 'finish',
    description: 'Hand in the finished work. Give page if you wrote a web page. Otherwise give sections: the plan itself, laid out so it can be followed.',
    input_schema: {
      type: 'object',
      properties: {
        title: str('What this is, under 60 characters. Say what makes it this one and not another, the way you would tell two apart: “Biscuit in the window, all 23 on the board”'),
        summary: str('One sentence on what makes this version what it is'),
        page: str('The .html file to show, if the job was to make a web page'),
        sections: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['timeline', 'list', 'money', 'text'], description: 'timeline: a is a time. money: b is an amount.' },
              heading: str('Two or three words'),
              rows: {
                type: 'array',
                items: { type: 'object', properties: { a: str('Time, item or label'), b: str('Detail or amount') }, required: ['a', 'b'], additionalProperties: false },
              },
            },
            required: ['kind', 'heading', 'rows'], additionalProperties: false,
          },
        },
      },
      required: ['title', 'summary'], additionalProperties: false,
    },
  },
};

/**
 * The tool list never changes during a job. Taking ask_owner away once the questions are used up would throw
 * away the model's cache for every copy, so the limit is in the instructions and checked again by the hub.
 */
export function toolsFor(o: { shell: boolean; lookUp: boolean }): Tool[] {
  const { run, look_up, ...always } = TOOLS;
  return [...Object.values(always), ...(o.shell ? [run!] : []), ...(o.lookUp ? [look_up!] : [])];
}
