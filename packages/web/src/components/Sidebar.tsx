import React, { useState } from "react";
import { BookOpen, ChevronRight, Layers, FileText, ChevronDown, Terminal, HelpCircle } from "lucide-react";
import { FileNode } from "../domain/models/types";

interface SidebarProps {
  tree: FileNode[];
  selectedPath: string;
  onSelect: (path: string) => void;
}

export default function Sidebar({ tree, selectedPath, onSelect }: SidebarProps) {
  return (
    <aside className="w-64 lg:w-72 border-r border-zinc-200 bg-white flex flex-col shrink-0">
      <div className="p-4 border-b border-zinc-100 flex flex-col items-center justify-center space-y-2">
        <div className="h-10 w-10 rounded-lg bg-zinc-900 flex items-center justify-center text-white font-mono font-bold text-xl shadow-sm">
          P
        </div>
        <h2 className="text-sm font-semibold text-zinc-900">Prismanage</h2>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-1">
        <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider mb-2 block px-2">Workspace</span>
        
        {tree.map(node => (
          <TreeNode 
            key={node.path} 
            node={node} 
            selectedPath={selectedPath} 
            onSelect={onSelect} 
            level={0}
          />
        ))}
        
        {tree.length === 0 && (
          <div className="text-xs text-zinc-400 p-2 italic">Nenhum documento encontrado.</div>
        )}
      </div>

      <div className="p-4 border-t border-zinc-100 bg-zinc-50/50">
        <div className="flex items-center space-x-2 text-xs text-zinc-500">
          <Terminal className="h-3.5 w-3.5 text-zinc-400" />
          <span className="font-mono truncate">packages/cli</span>
        </div>
      </div>
    </aside>
  );
}

function TreeNode({ node, selectedPath, onSelect, level }: { node: FileNode, selectedPath: string, onSelect: (path: string) => void, level: number }) {
  const [expanded, setExpanded] = useState(true);
  const isSelected = selectedPath === node.path;
  const isDir = node.type === "directory";

  const paddingLeft = `${(level * 12) + 8}px`;

  if (isDir) {
    return (
      <div className="flex flex-col">
        <button
          onClick={() => setExpanded(!expanded)}
          className="flex items-center justify-between w-full py-1.5 px-2 rounded text-xs font-semibold text-zinc-600 hover:bg-zinc-50 transition-colors"
          style={{ paddingLeft }}
        >
          <div className="flex items-center space-x-2 truncate">
            <Layers className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
            <span className="truncate uppercase tracking-wide text-[10px]">{node.name}</span>
          </div>
          {expanded ? (
            <ChevronDown className="h-3 w-3 text-zinc-400 shrink-0" />
          ) : (
            <ChevronRight className="h-3 w-3 text-zinc-400 shrink-0" />
          )}
        </button>
        
        {expanded && node.children && (
          <div className="flex flex-col mt-0.5">
            {node.children.map(child => (
              <TreeNode 
                key={child.path} 
                node={child} 
                selectedPath={selectedPath} 
                onSelect={onSelect} 
                level={level + 1} 
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  // Translate specific filenames for better UX, or keep them original if not specific
  let displayName = node.name.replace(".md", "");
  if (displayName.toLowerCase() === "context") displayName = "Contexto";
  else if (displayName.toLowerCase() === "decisions") displayName = "Decisões";
  else if (displayName.toLowerCase() === "tasks") displayName = "Tarefas";
  else if (displayName.toLowerCase() === "tests") displayName = "Testes";
  else if (displayName.toLowerCase() === "prd") displayName = "PRD";
  else if (displayName.toLowerCase() === "status") displayName = "Status";
  else if (displayName.toLowerCase() === "readme") displayName = "README";
  
  // Format others normally
  else displayName = displayName.split(/[_-]/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");

  return (
    <button
      onClick={() => onSelect(node.path)}
      className={`flex items-center w-full py-1.5 px-2 rounded text-xs font-medium transition-colors ${
        isSelected
          ? "bg-zinc-100 text-zinc-900 font-semibold"
          : "text-zinc-500 hover:bg-zinc-50 hover:text-zinc-800"
      }`}
      style={{ paddingLeft }}
      title={node.name}
    >
      <FileText className={`h-3 w-3 shrink-0 mr-2 ${isSelected ? "text-zinc-600" : "text-zinc-400"}`} />
      <span className="truncate">{displayName}</span>
    </button>
  );
}
