import React from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

interface MarkdownRendererProps {
  content: string;
}

export default function MarkdownRenderer({ content }: MarkdownRendererProps) {
  if (!content) return <p className="text-zinc-400 italic">Documento vazio</p>;

  // Custom frontmatter parser to avoid gray-matter Buffer issues
  let properties: Record<string, any> = {};
  let body = content;
  
  if (content.startsWith("---")) {
    const endFm = content.indexOf("---", 3);
    if (endFm !== -1) {
      const fmText = content.substring(3, endFm);
      body = content.substring(endFm + 3).trim();
      
      const lines = fmText.split("\n");
      for (const line of lines) {
        const colonIndex = line.indexOf(":");
        if (colonIndex !== -1) {
          const key = line.substring(0, colonIndex).trim();
          let value = line.substring(colonIndex + 1).trim();
          
          // Remove comments
          const hashIndex = value.indexOf("#");
          if (hashIndex > -1) value = value.substring(0, hashIndex).trim();
          
          // Remove quotes or brackets
          if (value.startsWith('"') && value.endsWith('"')) value = value.substring(1, value.length - 1);
          else if (value.startsWith("'") && value.endsWith("'")) value = value.substring(1, value.length - 1);
          else if (value.startsWith("[") && value.endsWith("]")) {
            value = value.substring(1, value.length - 1);
            properties[key] = value.split(",").map(i => i.trim()).filter(Boolean);
            continue;
          }
          
          properties[key] = value;
        }
      }
    }
  }

  const renderFrontmatter = (props: Record<string, any>) => {
    if (Object.keys(props).length === 0) return null;
    const formatKey = (key: string) => key.split(/[_-]/).map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
    
    const getStatusStyle = (status: string) => {
      const s = String(status).toLowerCase().trim();
      if (s.includes("draft")) return "bg-zinc-100 text-zinc-600 border-zinc-200/80";
      if (s.includes("not-started") || s.includes("todo")) return "bg-amber-50 text-amber-700 border-amber-200/60";
      if (s.includes("progress")) return "bg-blue-50 text-blue-700 border-blue-200/60";
      if (s.includes("blocked")) return "bg-red-50 text-red-700 border-red-200/60";
      if (s.includes("ship") || s.includes("done") || s.includes("complete")) return "bg-emerald-50 text-emerald-700 border-emerald-200/60";
      return "bg-zinc-50 text-zinc-600 border-zinc-200/40";
    };

    return (
      <div className="mb-6 border border-zinc-200/80 bg-zinc-50/40 rounded-xl p-4 shadow-sm" key="obsidian-properties">
        <div className="flex items-center space-x-2 text-xs font-bold text-zinc-400 uppercase tracking-wider mb-3 pb-2 border-b border-zinc-200/50">
          <span>⚙️</span>
          <span>Propriedades do Obsidian</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3 text-sm">
          {Object.entries(props).map(([key, val]) => {
            const isStatus = key.toLowerCase() === "status";
            const isTags = key.toLowerCase() === "tags";
            const stringVal = String(val);
            
            return (
              <div key={key} className="flex flex-col md:flex-row md:items-center justify-between py-1 border-b border-zinc-100/50 last:border-0 md:border-0 gap-1 md:gap-4">
                <span className="text-zinc-500 font-medium text-xs tracking-tight shrink-0 md:w-28">{formatKey(key)}</span>
                <div className="flex-1 min-w-0 flex md:justify-end">
                  {isStatus ? (
                    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold tracking-wider border ${getStatusStyle(stringVal)}`}>
                      ● {stringVal.toUpperCase()}
                    </span>
                  ) : isTags ? (
                    <div className="flex flex-wrap gap-1.5">
                      {Array.isArray(val) ? val.map((tag: string) => (
                        <span key={tag} className="inline-flex items-center px-2 py-0.5 rounded bg-zinc-100/80 text-zinc-600 text-xs font-mono">
                          #{tag.trim()}
                        </span>
                      )) : stringVal.split(",").map(tag => (
                        <span key={tag} className="inline-flex items-center px-2 py-0.5 rounded bg-zinc-100/80 text-zinc-600 text-xs font-mono">
                          #{tag.trim()}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="font-mono text-xs text-zinc-800 bg-zinc-50 border border-zinc-200/50 px-2 py-1 rounded truncate max-w-full" title={stringVal}>
                      {stringVal}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="prose max-w-none text-sm md:text-base prose-headings:font-sans prose-headings:tracking-tight prose-a:text-blue-600 hover:prose-a:text-blue-800 prose-pre:bg-zinc-900 prose-pre:text-zinc-100 prose-pre:p-4 prose-pre:border prose-pre:border-zinc-800 prose-pre:shadow-sm prose-img:rounded-xl prose-img:border prose-img:border-zinc-200 prose-th:bg-zinc-50 prose-th:p-3 prose-td:p-3 prose-th:border prose-td:border prose-th:border-zinc-200 prose-td:border-zinc-200">
      {renderFrontmatter(properties)}
      
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          code: ({ node, className, children, ...props }: any) => {
            const match = /language-(\w+)/.exec(className || '');
            const isInline = !match && !String(children).includes('\n');
            if (isInline) {
              return (
                <code className="bg-zinc-100 text-zinc-800 px-1.5 py-0.5 rounded font-mono text-[0.875em] before:content-none after:content-none" {...props}>
                  {children}
                </code>
              );
            }
            return (
              <code className={`${className} bg-transparent text-inherit p-0 before:content-none after:content-none`} {...props}>
                {children}
              </code>
            );
          },
          blockquote: ({ node, children, ...props }) => {
            // Check for obsidian callouts like > [!info]
            const textContent = (node as any)?.children
              ?.map((child: any) => {
                if (child.type === 'paragraph') {
                  return child.children.map((c: any) => c.value).join('');
                }
                return '';
              })
              .join('\n') || '';
              
            const calloutMatch = textContent.match(/^\[!(info|warning|error|success|note|tip|important|caution|question|todo|quote|cite|example|abstract|summary|tldr)\](.*)/i);
            
            if (calloutMatch) {
              const type = calloutMatch[1].toLowerCase();
              const title = calloutMatch[2].trim() || type.toUpperCase();
              
              let bc = "border-blue-500", bg = "bg-blue-50/30", tc = "text-blue-950", icon = "ℹ️";
              if (["warning","caution","todo"].includes(type)) { bc = "border-amber-500"; bg = "bg-amber-50/30"; tc = "text-amber-950"; icon = "⚠️"; }
              else if (["error","danger"].includes(type)) { bc = "border-red-500"; bg = "bg-red-50/30"; tc = "text-red-950"; icon = "🛑"; }
              else if (["success","tip"].includes(type)) { bc = "border-emerald-500"; bg = "bg-emerald-50/30"; tc = "text-emerald-950"; icon = "✅"; }
              
              // We need to strip the first line with the [!type] marker
              const filteredChildren = React.Children.map(children, (child) => {
                if (React.isValidElement(child) && child.props.children) {
                  return React.cloneElement(child, {
                    ...child.props,
                    children: React.Children.map(child.props.children, (textNode) => {
                      if (typeof textNode === 'string') {
                        return textNode.replace(/^\[!.*?\].*?\n?/, '');
                      }
                      return textNode;
                    })
                  });
                }
                return child;
              });

              return (
                <div className={`border-l-4 ${bc} ${bg} p-4 my-5 rounded-r-lg shadow-sm not-prose`}>
                  <div className={`flex items-center space-x-2 font-bold text-xs md:text-sm ${tc} mb-2`}>
                    <span>{icon}</span>
                    <span className="uppercase tracking-wide">{title}</span>
                  </div>
                  <div className="text-zinc-700 text-sm space-y-1">
                    {filteredChildren}
                  </div>
                </div>
              );
            }

            return (
              <blockquote className="border-l-4 border-zinc-300 pl-4 py-1.5 my-4 italic text-zinc-600 bg-zinc-50 rounded-r" {...props}>
                {children}
              </blockquote>
            );
          },
          input: ({ node, ...props }) => {
            if (props.type === "checkbox") {
              return (
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 rounded border-zinc-300 text-zinc-950 focus:ring-zinc-500 cursor-default accent-zinc-900"
                  {...props}
                />
              );
            }
            return <input {...props} />;
          },
          li: ({ node, children, ...props }) => {
            if (props.className?.includes("task-list-item")) {
              return (
                <li className="flex items-start space-x-2.5 py-0.5 list-none ml-0" {...props}>
                  {children}
                </li>
              );
            }
            return <li {...props}>{children}</li>;
          },
          ul: ({ node, children, ...props }) => {
            if (props.className?.includes("contains-task-list")) {
              return (
                <ul className="pl-0 mb-4 space-y-1 text-zinc-700 list-none ml-0" {...props}>
                  {children}
                </ul>
              );
            }
            return <ul {...props}>{children}</ul>;
          },
          table: ({ node, children, ...props }) => (
            <div className="overflow-x-auto my-6 border border-zinc-200 rounded-lg shadow-sm not-prose">
              <table className="min-w-full divide-y divide-zinc-200 text-xs md:text-sm" {...props}>
                {children}
              </table>
            </div>
          ),
          th: ({ node, children, ...props }) => (
            <th className="px-4 py-3 text-left font-semibold text-zinc-900 border-r last:border-r-0 border-zinc-200 bg-zinc-50" {...props}>
              {children}
            </th>
          ),
          td: ({ node, children, ...props }) => (
            <td className="px-4 py-3 text-zinc-700 border-r last:border-r-0 border-zinc-200 bg-white" {...props}>
              {children}
            </td>
          ),
          tr: ({ node, children, ...props }) => (
            <tr className="hover:bg-zinc-50/50 transition-colors" {...props}>
              {children}
            </tr>
          ),
        }}
      >
        {body}
      </ReactMarkdown>
    </div>
  );
}
