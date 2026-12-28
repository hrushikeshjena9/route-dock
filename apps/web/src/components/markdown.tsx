import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

/** Answers are untrusted text. HTML is shown as text, and images are not loaded because their address could leak data. */
export const Markdown = ({ children }: { children: string }) => (
  <div className="prose-dock"><ReactMarkdown remarkPlugins={[remarkGfm]} components={{
    img: ({ alt }) => <span>[Image: {alt}]</span>, pre: ({ node: _n, ...p }) => <pre tabIndex={0} {...p} />,
    a: ({ node: _n, href, children: c }) => <a href={href} {...(href?.startsWith("/") ? {} : { target: "_blank", rel: "noreferrer noopener" })}>{c}</a>,
  }}>{children}</ReactMarkdown></div>
);
