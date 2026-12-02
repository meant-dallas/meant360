'use client';

import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

const descriptionMarkdownComponents = {
  p: ({ children }: { children?: React.ReactNode }) => <p className="mb-2 last:mb-0">{children}</p>,
  h1: ({ children }: { children?: React.ReactNode }) => <h3 className="text-sm font-semibold text-slate-800 mt-3 mb-1">{children}</h3>,
  h2: ({ children }: { children?: React.ReactNode }) => <h3 className="text-sm font-semibold text-slate-800 mt-3 mb-1">{children}</h3>,
  h3: ({ children }: { children?: React.ReactNode }) => <h3 className="text-sm font-semibold text-slate-800 mt-3 mb-1">{children}</h3>,
  ul: ({ children }: { children?: React.ReactNode }) => <ul className="list-disc pl-5 mb-2 space-y-1">{children}</ul>,
  ol: ({ children }: { children?: React.ReactNode }) => <ol className="list-decimal pl-5 mb-2 space-y-1">{children}</ol>,
  a: ({ children, href }: { children?: React.ReactNode; href?: string }) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className="text-primary-600 underline break-words"
      onClick={(e) => e.stopPropagation()}
    >
      {children}
    </a>
  ),
  img: ({ src, alt }: { src?: string; alt?: string }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt ?? ''} className="max-w-full h-auto rounded-lg my-2" />
  ),
};

// A plain-text teaser for the collapsed state — markdown can embed images
// and headings, which CSS line-clamp/height-clipping handles unreliably
// (clips mid-element, or an absolutely-positioned fade overlay can end up
// misaligned with the actual rendered height). Stripping markup to plain
// text sidesteps that entirely; full markdown only renders once expanded.
function stripMarkdown(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '') // images
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // links -> label text
    .replace(/[#>*_`~-]/g, '') // headings/emphasis/code/list markers
    .replace(/\s+/g, ' ')
    .trim();
}

const TEASER_LENGTH = 220;

export function EventDescription({ description }: { description: string }) {
  const [expanded, setExpanded] = useState(false);
  const teaser = stripMarkdown(description);
  const needsTruncation = teaser.length > TEASER_LENGTH;

  return (
    <div className="text-sm text-slate-600 leading-relaxed">
      {expanded ? (
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={descriptionMarkdownComponents}>
          {description}
        </ReactMarkdown>
      ) : (
        <p>{needsTruncation ? `${teaser.slice(0, TEASER_LENGTH).trimEnd()}…` : teaser}</p>
      )}
      {(needsTruncation || expanded) && (
        <button
          onClick={() => setExpanded(!expanded)}
          className="text-xs font-medium transition-colors mt-2"
          style={{ color: 'var(--btn-color)' }}
        >
          {expanded ? 'Show less' : 'Read more'}
        </button>
      )}
    </div>
  );
}
