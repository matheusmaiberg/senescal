import React, { useState, useEffect } from "react";
import { Github, LayoutDashboard } from "lucide-react";
import { FileNode } from "./domain/models/types";
import Sidebar from "./components/Sidebar";
import Dashboard from "./pages/Dashboard";
import DocViewer from "./pages/DocViewer";
import { useContainer } from "./presentation/context/ContainerContext";

export default function App() {
  const [tree, setTree] = useState<FileNode[]>([]);
  const [cliDocs, setCliDocs] = useState<FileNode[]>([]);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const container = useContainer();

  useEffect(() => {
    async function loadTree() {
      try {
        const [data, cliData] = await Promise.all([
          container.getDocsTreeUseCase.execute(),
          container.getCliDocsUseCase.execute()
        ]);
        setTree(data);
        setCliDocs(cliData);
      } catch (err) {
        console.error(err);
      }
    }
    loadTree();
  }, [container]);

  return (
    <div className="h-screen flex flex-col font-sans bg-[#fafafa] selection:bg-zinc-200 overflow-hidden" id="prismanage-app">
      {/* Navbar Header */}
      <header className="h-14 border-b border-zinc-200 bg-white px-6 flex items-center justify-between shrink-0 z-20" id="header-nav">
        <div className="flex items-center space-x-4">
          <button 
            onClick={() => setSelectedPath(null)}
            className="flex items-center space-x-3 group text-left"
          >
            <div className="h-8 w-8 rounded-lg bg-zinc-900 flex items-center justify-center text-white font-mono font-bold text-sm shadow-sm transition-transform group-hover:scale-105">
              P
            </div>
            <div>
              <h1 className="text-sm font-semibold text-zinc-900 tracking-tight leading-tight group-hover:text-zinc-700 transition-colors">Prismanage Workspace</h1>
              <p className="text-[10px] text-zinc-500 font-medium">Controle de qualidade e contexto guiado por agentes</p>
            </div>
          </button>
        </div>
        
        <div className="flex items-center space-x-4">
          <button 
            onClick={() => setSelectedPath(null)}
            className={`flex items-center space-x-1.5 text-xs font-medium px-3 py-1.5 rounded-md transition-colors ${
              selectedPath === null ? "bg-zinc-100 text-zinc-900" : "text-zinc-600 hover:bg-zinc-50"
            }`}
          >
            <LayoutDashboard className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Visão Geral</span>
          </button>
          
          <div className="w-px h-4 bg-zinc-200"></div>
          <a 
            href="https://github.com/matheusmaiberg/prismanage.ai" 
            target="_blank" 
            rel="noreferrer"
            className="flex items-center space-x-1.5 text-xs text-zinc-600 hover:text-zinc-900 font-medium transition-colors"
          >
            <Github className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">GitHub</span>
          </a>
        </div>
      </header>

      {/* Main Workspace Grid */}
      <div className="flex-1 flex overflow-hidden" id="workspace-layout">
        {/* Left Sidebar */}
        <Sidebar 
          tree={tree} 
          selectedPath={selectedPath || ""} 
          onSelect={(path) => setSelectedPath(path)} 
        />
        {/* Content Area */}
        <div className="flex-1 flex flex-col min-w-0 bg-white relative">
          {selectedPath ? (
            <DocViewer filePath={selectedPath} />
          ) : (
            <Dashboard tree={tree} cliDocs={cliDocs} onSelectNode={(path) => setSelectedPath(path)} />
          )}
        </div>
      </div>
    </div>
  );
}
