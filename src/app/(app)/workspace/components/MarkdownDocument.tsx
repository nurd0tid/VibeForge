'use client';

import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { markdownComponents } from '@/components/common/markdown';

export function MarkdownDocument({ content }: { content: string }) {
  return (
    <div className="h-full overflow-auto bg-[var(--ws-1e1e1e)] px-8 py-6">
      <article className="prose dark:prose-invert prose-sm max-w-3xl prose-headings:scroll-mt-4 prose-headings:font-semibold prose-p:text-[var(--ws-d6d6d6)] prose-li:text-[var(--ws-d6d6d6)] prose-code:text-[var(--ws-e6c07b)] prose-pre:bg-[var(--ws-111111)] prose-pre:text-[var(--ws-d6d6d6)] prose-a:text-sky-300">
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{content}</ReactMarkdown>
      </article>
    </div>
  );
}
