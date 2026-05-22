/**
 * Pure-text chunker used by the RAG indexer.
 *
 * Tokenisation strategy: we use a regex-based heuristic (1 token ~ 4 chars)
 * rather than `tiktoken` because `tiktoken` ships native bindings that fail
 * to install offline in the sandbox build environment. The heuristic is
 * intentionally conservative (it slightly overestimates) so we never feed
 * an oversized chunk to an embedding model. When the deployment can install
 * native deps we can swap `approxTokens()` for an exact tokeniser without
 * changing the chunk-boundary logic.
 *
 * Boundary preference: paragraphs (split on blank lines) > sentences
 * (period/question/exclamation followed by whitespace) > words. We never
 * break mid-word.
 */

export interface ChunkOptions {
  /** Soft cap on tokens per chunk. Default: 600. */
  maxTokens?: number;
  /** Tokens of overlap between adjacent chunks. Default: 80. */
  overlapTokens?: number;
}

export interface Chunk {
  /** Zero-based chunk index in the document. */
  idx: number;
  /** The chunk text. */
  content: string;
  /** Approximate token count, computed via the same heuristic as the cap. */
  tokenCount: number;
}

const CHARS_PER_TOKEN = 4;

/**
 * Approximate token count for a string. Uses 1 token per ~4 characters which
 * is close to the OpenAI text-embedding-3 / GPT-4 family ratio for English.
 * Strictly returns an integer >= 0.
 */
export function approxTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / CHARS_PER_TOKEN));
}

function splitParagraphs(text: string): string[] {
  return text
    .split(/\n{2,}/g)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
}

function splitSentences(paragraph: string): string[] {
  // Greedy: split after . ! ? followed by whitespace. Not perfect for
  // abbreviations but good enough for chunking and stable across runs.
  const parts = paragraph.split(/(?<=[.!?])\s+/g);
  return parts.map((s) => s.trim()).filter((s) => s.length > 0);
}

function splitWords(text: string): string[] {
  return text.split(/\s+/g).filter((w) => w.length > 0);
}

/**
 * Pull a tail slice of `text` worth roughly `tokens` tokens. Used to seed
 * the next chunk with overlap so the embedding can stitch context across
 * boundaries. Operates on character count via the same approximation.
 */
function tailForOverlap(text: string, tokens: number): string {
  if (tokens <= 0 || text.length === 0) return '';
  const targetChars = tokens * CHARS_PER_TOKEN;
  if (text.length <= targetChars) return text;
  // Snap to the nearest whitespace inside the tail so we never start the
  // overlap mid-word.
  const slice = text.slice(text.length - targetChars);
  const firstSpace = slice.search(/\s/);
  return firstSpace > 0 ? slice.slice(firstSpace + 1) : slice;
}

/**
 * Splits `text` into chunks of approximately `maxTokens` tokens with
 * `overlapTokens` tokens of overlap between adjacent chunks. Prefers
 * paragraph boundaries, then sentence boundaries, then word boundaries.
 *
 * Edge cases:
 *  - Empty / whitespace-only input: returns [].
 *  - A single very long paragraph: split by sentences, then by words.
 *  - A single very long sentence: split by words.
 */
export function chunkText(text: string, options: ChunkOptions = {}): Chunk[] {
  const maxTokens = Math.max(10, options.maxTokens ?? 600);
  const overlapTokens = Math.max(0, Math.min(options.overlapTokens ?? 80, maxTokens - 1));
  const trimmed = text?.trim() ?? '';
  if (trimmed.length === 0) return [];

  const paragraphs = splitParagraphs(trimmed);
  // Flatten into "atoms" we can pack greedily. Atoms inherit a separator hint
  // so we know whether to join them with "\n\n" (paragraph boundary) or " "
  // (sentence/word boundary) when emitting a chunk.
  type Atom = { text: string; isParagraphStart: boolean };
  const atoms: Atom[] = [];
  for (const para of paragraphs) {
    const paraTokens = approxTokens(para);
    if (paraTokens <= maxTokens) {
      atoms.push({ text: para, isParagraphStart: true });
      continue;
    }
    // Paragraph too big: split into sentences.
    const sentences = splitSentences(para);
    let firstInPara = true;
    for (const sentence of sentences) {
      const stoks = approxTokens(sentence);
      if (stoks <= maxTokens) {
        atoms.push({ text: sentence, isParagraphStart: firstInPara });
        firstInPara = false;
        continue;
      }
      // Sentence still too big: word split.
      const words = splitWords(sentence);
      let buf: string[] = [];
      let bufTokens = 0;
      for (const w of words) {
        const wTok = approxTokens(w);
        if (bufTokens + wTok > maxTokens && buf.length > 0) {
          atoms.push({ text: buf.join(' '), isParagraphStart: firstInPara });
          firstInPara = false;
          buf = [];
          bufTokens = 0;
        }
        buf.push(w);
        bufTokens += wTok;
      }
      if (buf.length > 0) {
        atoms.push({ text: buf.join(' '), isParagraphStart: firstInPara });
        firstInPara = false;
      }
    }
  }

  const chunks: Chunk[] = [];
  let buffer = '';
  let bufferTokens = 0;
  let pendingOverlap = '';

  const flushBuffer = () => {
    if (buffer.length === 0) return;
    chunks.push({
      idx: chunks.length,
      content: buffer,
      tokenCount: approxTokens(buffer),
    });
    pendingOverlap = tailForOverlap(buffer, overlapTokens);
    buffer = '';
    bufferTokens = 0;
  };

  for (const atom of atoms) {
    const atomTokens = approxTokens(atom.text);
    const sep = atom.isParagraphStart ? '\n\n' : ' ';
    const projected = bufferTokens + atomTokens + (buffer.length > 0 ? approxTokens(sep) : 0);
    if (projected > maxTokens && buffer.length > 0) {
      flushBuffer();
      if (pendingOverlap.length > 0) {
        buffer = pendingOverlap;
        bufferTokens = approxTokens(pendingOverlap);
      }
    }
    if (buffer.length === 0) {
      buffer = atom.text;
      bufferTokens = atomTokens;
    } else {
      buffer = buffer + sep + atom.text;
      bufferTokens = approxTokens(buffer);
    }
  }
  flushBuffer();

  return chunks;
}
