import React, { useState, useEffect } from "react";
import { Loader2, AlertCircle, Sparkles, X } from "lucide-react";
import MarkdownRenderer from "../components/MarkdownRenderer";
import AiPanel from "../components/AiPanel";
import { useContainer } from "../presentation/context/ContainerContext";

interface DocViewerProps {
  filePath: string;
}

export default function DocViewer({ filePath }: DocViewerProps) {
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isAiPanelOpen, setIsAiPanelOpen] = useState(false);
  const container = useContainer();

  useEffect(() => {
    let isMounted = true;
    async function loadContent() {
      setLoading(true);
      setError(null);
      try {
        const text = await container.getDocContentUseCase.execute(filePath);
        if (isMounted) setContent(text);
      } catch (err: any) {
        if (isMounted) setError(err.message);
      } finally {
        if (isMounted) setLoading(false);
      }
    }

    if (filePath) loadContent();
    return () => { isMounted = false; };
  }, [filePath, container]);

  return (
    <main className="flex-1 flex flex-col min-w-0 h-full bg-white" id="content-container">
      {/* Top Info Bar */}
      <div className="bg-white border-b border-zinc-200 px-4 py-2.5 flex items-center justify-between shrink-0 sticky top-0 z-10">
        <div className="flex items-center space-x-2 text-xs text-zinc-500">
          <span className="font-semibold text-zinc-800">Caminho:</span>
          <span className="font-mono bg-zinc-100 px-2 py-0.5 rounded text-zinc-700">
            {filePath}
          </span>
        </div>
        <button
          onClick={() => setIsAiPanelOpen(!isAiPanelOpen)}
          className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
            isAiPanelOpen 
              ? "bg-amber-100 text-amber-800 hover:bg-amber-200" 
              : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200"
          }`}
        >
          {isAiPanelOpen ? (
            <>
              <X className="h-3.5 w-3.5" />
              <span>Fechar Análise</span>
            </>
          ) : (
            <>
              <Sparkles className="h-3.5 w-3.5 text-amber-500" />
              <span>Análise Inteligente</span>
            </>
          )}
        </button>
      </div>

      <div className="flex-1 flex min-h-0 relative overflow-hidden">
        {/* Document Content View */}
        <div className="flex-1 overflow-y-auto px-8 md:px-12 py-8 bg-white">
          <div className="max-w-4xl w-full">
            {loading ? (
              <div className="flex flex-col items-center justify-center py-32 space-y-4">
                <Loader2 className="h-8 w-8 animate-spin text-zinc-400" />
                <p className="text-sm text-zinc-500 font-medium">Buscando documento...</p>
              </div>
            ) : error ? (
              <div className="flex items-start space-x-3 p-4 bg-red-50 text-red-800 border border-red-200 rounded-lg my-12">
                <AlertCircle className="h-5 w-5 shrink-0 mt-0.5" />
                <div>
                  <h4 className="font-semibold text-sm">Erro ao carregar arquivo</h4>
                  <p className="text-xs mt-1">{error}</p>
                </div>
              </div>
            ) : (
              <div className="font-sans antialiased text-zinc-800 pb-20">
                <MarkdownRenderer content={content} />
              </div>
            )}
          </div>
        </div>

        {/* Right Side - AI Assistant Panel */}
        {isAiPanelOpen && (
          <AiPanel docTitle={filePath} docContent={content} onClose={() => setIsAiPanelOpen(false)} />
        )}
      </div>
    </main>
  );
}
