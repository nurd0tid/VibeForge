'use client';

import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

export function MarkdownDocument({ content }: { content: string }) {
  return (
    <div className="h-full overflow-auto bg-[#1e1e1e] px-8 py-6">
      <article className="prose prose-invert prose-sm max-w-3xl prose-headings:scroll-mt-4 prose-headings:font-semibold prose-p:text-[#d6d6d6] prose-li:text-[#d6d6d6] prose-code:text-[#e6c07b] prose-pre:bg-[#111111] prose-pre:text-[#d6d6d6] prose-a:text-sky-300">
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
      </article>
    </div>
  );
}
