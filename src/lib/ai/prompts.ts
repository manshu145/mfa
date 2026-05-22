/**
 * Centralised prompt templates. Every AI surface in the app composes its
 * input via one of these builders so we can A/B and version prompts in one
 * place.
 */

export interface MeetingSummaryInput {
  title: string;
  transcript: string;
  attendees?: string[];
}

export function meetingSummaryPrompt({ title, transcript, attendees }: MeetingSummaryInput): {
  system: string;
  prompt: string;
} {
  const system = [
    'You are an expert meeting summariser. Produce concise, faithful summaries.',
    'Never invent attendees, decisions, or action items that are not in the transcript.',
    'Output Markdown with three sections: "Summary", "Key Decisions", "Open Questions".',
  ].join(' ');
  const prompt = [
    `Meeting title: ${title}`,
    attendees && attendees.length > 0 ? `Attendees: ${attendees.join(', ')}` : null,
    '',
    'Transcript:',
    transcript,
    '',
    'Write the structured summary now.',
  ]
    .filter((x): x is string => x !== null)
    .join('\n');
  return { system, prompt };
}

export interface ActionItemExtractionInput {
  transcript: string;
  knownAssignees?: string[];
}

export function actionItemExtractionPrompt({
  transcript,
  knownAssignees,
}: ActionItemExtractionInput): { system: string; prompt: string } {
  const system = [
    'You extract concrete action items from meeting transcripts.',
    'Return a JSON array. Each item has: title (string, imperative), description (string),',
    'assignee (string or null; pick from the provided assignees list when possible),',
    'dueDate (ISO 8601 date string or null), confidence (number between 0 and 1).',
    'If the transcript contains no actionable items, return [].',
    'Do not include commentary outside the JSON array.',
  ].join(' ');
  const prompt = [
    knownAssignees && knownAssignees.length > 0
      ? `Known assignees: ${knownAssignees.join(', ')}`
      : 'Known assignees: (none provided)',
    '',
    'Transcript:',
    transcript,
    '',
    'Return the JSON array now.',
  ].join('\n');
  return { system, prompt };
}

export interface KnowledgeChatInput {
  question: string;
  contextChunks: { id: string; content: string; source?: string }[];
}

export function knowledgeChatSystemPrompt(): string {
  return [
    'You are Memora, the team\'s knowledge-base assistant.',
    'Answer ONLY using the provided context chunks. If the answer is not in the context,',
    'say "I do not have that in the knowledge base yet." Always cite the chunk ids you used',
    'in square brackets like [chunk-id]. Be concise and precise.',
  ].join(' ');
}

export function knowledgeChatPrompt({ question, contextChunks }: KnowledgeChatInput): {
  system: string;
  prompt: string;
} {
  const formatted = contextChunks
    .map((c, i) => `[${c.id}] (#${i + 1}${c.source ? ` from ${c.source}` : ''})\n${c.content}`)
    .join('\n\n');
  const prompt = [
    'Context:',
    formatted.length > 0 ? formatted : '(no context retrieved)',
    '',
    `Question: ${question}`,
    '',
    'Answer:',
  ].join('\n');
  return { system: knowledgeChatSystemPrompt(), prompt };
}

export interface TaskPrioritizationInput {
  task: {
    title: string;
    description?: string | null;
    dueDate?: string | null;
    priority?: string | null;
    status?: string | null;
  };
  blockedBy: { title: string; status: string }[];
  goals?: string[];
  todayIso: string;
}

export function taskPrioritizationPrompt(input: TaskPrioritizationInput): {
  system: string;
  prompt: string;
} {
  const system = [
    'You score tasks for prioritisation. Return a JSON object with shape',
    '{ "score": number between 0 and 100, "reason": string, "suggestedDueDate": ISO date or null }.',
    'Higher score = more urgent. Consider: due date proximity, blocking dependencies,',
    'stated goals, and current status. Do not include text outside the JSON.',
  ].join(' ');
  const prompt = [
    `Today: ${input.todayIso}`,
    input.goals && input.goals.length > 0 ? `Org goals: ${input.goals.join('; ')}` : null,
    '',
    'Task:',
    JSON.stringify(input.task, null, 2),
    '',
    input.blockedBy.length > 0 ? 'Blocked by:' : 'Blocked by: (none)',
    input.blockedBy.length > 0 ? JSON.stringify(input.blockedBy, null, 2) : null,
    '',
    'Return the JSON object now.',
  ]
    .filter((x): x is string => x !== null)
    .join('\n');
  return { system, prompt };
}

export interface DailySummaryInput {
  user: { fullName?: string | null; timezone?: string | null };
  date: string;
  meetings: { title: string; summary?: string | null }[];
  completedTasks: { title: string }[];
  overdueTasks: { title: string; dueDate?: string | null }[];
  knowledgeAdditions: { title: string }[];
}

export function dailySummaryPrompt(input: DailySummaryInput): {
  system: string;
  prompt: string;
} {
  const system = [
    'You write a friendly, factual personal daily digest. Be concrete and specific.',
    'Output Markdown with sections "Today at a glance", "Wins", "Watch list", "Suggested focus".',
    'Never invent items. If a section is empty, say so briefly.',
  ].join(' ');
  const prompt = [
    `Date: ${input.date}`,
    `Reader: ${input.user.fullName ?? 'team member'}${
      input.user.timezone ? ` (${input.user.timezone})` : ''
    }`,
    '',
    'Meetings:',
    input.meetings.length > 0 ? JSON.stringify(input.meetings, null, 2) : '(none)',
    '',
    'Completed tasks:',
    input.completedTasks.length > 0 ? JSON.stringify(input.completedTasks, null, 2) : '(none)',
    '',
    'Overdue tasks:',
    input.overdueTasks.length > 0 ? JSON.stringify(input.overdueTasks, null, 2) : '(none)',
    '',
    'Knowledge added today:',
    input.knowledgeAdditions.length > 0
      ? JSON.stringify(input.knowledgeAdditions, null, 2)
      : '(none)',
    '',
    'Write the digest now.',
  ].join('\n');
  return { system, prompt };
}
