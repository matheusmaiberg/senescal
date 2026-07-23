import React from "react";
import { BookOpen, Search, ArrowRight, Library, FileText, Blocks, Terminal, ChevronRight } from "lucide-react";
import { FileNode } from "../domain/models/types";

interface DashboardProps {
  tree: FileNode[];
  cliDocs: FileNode[];
  onSelectNode: (path: string) => void;
}

export default function Dashboard({ tree, cliDocs, onSelectNode }: DashboardProps) {
  // Count stats
  let totalDocs = 0;
  let totalDirs = 0;
  
  const countNodes = (nodes: FileNode[]) => {
    for (const node of nodes) {
      if (node.type === "directory") {
        totalDirs++;
        if (node.children) countNodes(node.children);
      } else {
        totalDocs++;
      }
    }
  };
  countNodes(tree);

  return (
    <div className="flex-1 overflow-y-auto bg-zinc-50 p-8">
      <div className="max-w-5xl mx-auto space-y-12 mt-12">
        {/* Stats / Search */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="col-span-1 md:col-span-2 bg-white rounded-xl p-6 border border-zinc-200 shadow-sm flex items-center">
            <Search className="text-zinc-400 h-6 w-6 mr-4" />
            <div className="flex-1">
              <h3 className="text-sm font-semibold text-zinc-800">Encontre rapidamente</h3>
              <p className="text-xs text-zinc-500 mt-1">Navegue pelas pastas ou clique em um documento abaixo.</p>
            </div>
          </div>
          <div className="bg-zinc-900 rounded-xl p-6 text-white shadow-sm flex items-center justify-between">
            <div>
              <p className="text-zinc-400 text-sm font-medium">Documentos Ativos</p>
              <p className="text-3xl font-bold mt-1">{totalDocs}</p>
            </div>
            <Library className="h-10 w-10 text-zinc-700" />
          </div>
        </div>

        {/* CLI Docs Section */}
        {cliDocs && cliDocs.length > 0 && (
          <div className="space-y-6">
            <h2 className="text-xl font-bold text-zinc-900 flex items-center space-x-2">
              <Terminal className="h-5 w-5 text-zinc-500" />
              <span>Documentação do CLI (Isolada)</span>
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {cliDocs.map(node => (
                <ModuleCard key={node.path} node={node} onSelect={onSelectNode} />
              ))}
            </div>
          </div>
        )}

        {/* Map of Workspace */}
        <div className="space-y-6">
          <h2 className="text-xl font-bold text-zinc-900 flex items-center space-x-2">
            <Blocks className="h-5 w-5 text-zinc-500" />
            <span>Todos os Módulos do Projeto</span>
          </h2>
          
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {tree.map(node => (
              <ModuleCard key={node.path} node={node} onSelect={onSelectNode} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function ModuleCard({ node, onSelect }: { node: FileNode, onSelect: (p: string) => void }) {
  if (node.type === "file") {
    return (
      <button 
        onClick={() => onSelect(node.path)}
        className="text-left bg-white p-5 rounded-xl border border-zinc-200 hover:border-zinc-300 hover:shadow-md transition-all group"
      >
        <div className="flex items-center justify-between mb-3">
          <div className="h-10 w-10 rounded-lg bg-zinc-50 flex items-center justify-center border border-zinc-100 group-hover:bg-zinc-100 transition-colors">
            <FileText className="h-5 w-5 text-zinc-500" />
          </div>
          <ArrowRight className="h-4 w-4 text-zinc-300 group-hover:text-zinc-500 transition-colors" />
        </div>
        <h3 className="font-semibold text-zinc-900 text-sm">{node.name}</h3>
        <p className="text-xs text-zinc-500 mt-1 truncate">{node.path}</p>
      </button>
    );
  }

  // Count inner files
  let fileCount = 0;
  const countFiles = (n: FileNode) => {
    if (n.type === "file") fileCount++;
    if (n.children) n.children.forEach(countFiles);
  };
  countFiles(node);

  let icon = <Library className="h-5 w-5 text-zinc-500" />;
  if (node.name.toLowerCase().includes("docs") || node.name.toLowerCase().includes("especificacoes")) {
    icon = <BookOpen className="h-5 w-5 text-zinc-500" />;
  } else if (node.name.toLowerCase().includes("cli") || node.name.toLowerCase().includes("packages")) {
    icon = <Terminal className="h-5 w-5 text-zinc-500" />;
  }

  return (
    <div className="bg-white p-5 rounded-xl border border-zinc-200 shadow-sm">
      <div className="flex items-center space-x-3 mb-4 border-b border-zinc-100 pb-4">
        <div className="h-10 w-10 rounded-lg bg-zinc-50 flex items-center justify-center border border-zinc-100">
          {icon}
        </div>
        <div>
          <h3 className="font-semibold text-zinc-900 capitalize">{node.name}</h3>
          <p className="text-xs text-zinc-500">{fileCount} documentos</p>
        </div>
      </div>
      
      <div className="space-y-1.5 max-h-48 overflow-y-auto pr-2 custom-scrollbar">
        {node.children && node.children.slice(0, 5).map(child => (
          <button
            key={child.path}
            onClick={() => {
              if (child.type === "file") onSelect(child.path);
            }}
            className={`w-full text-left px-3 py-2 rounded text-xs transition-colors flex items-center justify-between ${
              child.type === "file" ? "hover:bg-zinc-50 text-zinc-700" : "text-zinc-500 font-medium cursor-default"
            }`}
          >
            <span className="truncate pr-4">{child.name}</span>
            {child.type === "file" && <ChevronRight className="h-3 w-3 text-zinc-300 shrink-0" />}
          </button>
        ))}
        {node.children && node.children.length > 5 && (
          <div className="text-center pt-2 text-xs text-zinc-400 font-medium">
            + {node.children.length - 5} itens (use a barra lateral)
          </div>
        )}
      </div>
    </div>
  );
}
