import React, { useState } from "react";
import { Sparkles, Loader2, Send, BookOpen, AlertCircle } from "lucide-react";
import { useContainer } from "../presentation/context/ContainerContext";

interface AiPanelProps {
  docTitle: string;
  docContent: string;
  onClose?: () => void;
}

export default function AiPanel({ docTitle, docContent, onClose }: AiPanelProps) {
  const [prompt, setPrompt] = useState("");
  const [response, setResponse] = useState("");
  const [loading, setLoading] = useState(false);
  const container = useContainer();

  const handleAction = async (actionType: "summarize" | "test" | "custom") => {
    if (loading || (!prompt.trim() && actionType === "custom")) return;
    
    setLoading(true);
    setResponse("");
    
    const promptToSend = actionType === "summarize" 
      ? "Forneça um resumo executivo extremamente claro, focado em regras de negócio e design dessa especificação."
      : actionType === "test"
      ? "Identifique possíveis casos de borda (edge cases) e lacunas lógicas nessa especificação."
      : prompt;

    try {
      const res = await container.analyzeDocUseCase.execute(docTitle, docContent, promptToSend);
      setResponse(res);
      if (actionType === "custom") setPrompt("");
    } catch (err: any) {
      setResponse(`⚠️ Erro: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="w-72 lg:w-80 xl:w-96 border-l border-zinc-200 bg-white flex flex-col shrink-0">
      <div className="p-4 border-b border-zinc-200 bg-zinc-50/50 flex items-center justify-between">
        <div className="flex items-center space-x-2">
          <Sparkles className="text-amber-500 h-4.5 w-4.5" />
          <h3 className="text-sm font-semibold text-zinc-900">Análise Inteligente</h3>
        </div>
        <div className="flex items-center space-x-2">
          <span className="text-[10px] bg-amber-50 border border-amber-200 text-amber-700 px-1.5 py-0.5 rounded font-semibold font-mono">
            GEMINI SDK
          </span>
          {onClose && (
            <button onClick={onClose} className="text-zinc-400 hover:text-zinc-600 transition-colors">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 flex flex-col space-y-4">
        <div className="space-y-2 shrink-0">
          <p className="text-xs text-zinc-500 leading-relaxed">
            Use o poder do Gemini para analisar a especificação de negócio.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              disabled={loading || !docContent}
              onClick={() => handleAction("summarize")}
              className="px-3 py-2 bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 rounded text-xs font-medium text-zinc-700 flex items-center justify-center space-x-1.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>Resumo</span>
            </button>
            <button
              disabled={loading || !docContent}
              onClick={() => handleAction("test")}
              className="px-3 py-2 bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 rounded text-xs font-medium text-zinc-700 flex items-center justify-center space-x-1.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <AlertCircle className="h-3.5 w-3.5" />
              <span>Gaps</span>
            </button>
          </div>
        </div>

        <div className="border-t border-zinc-100 pt-4 flex-1 flex flex-col min-h-[250px]">
          <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider mb-2">Resposta</span>
          <div className="flex-1 bg-zinc-50 border border-zinc-100 rounded-lg p-3 text-xs leading-relaxed text-zinc-700 font-sans overflow-y-auto">
            {loading ? (
              <div className="flex flex-col items-center justify-center h-full space-y-2 py-10">
                <Loader2 className="h-5 w-5 animate-spin text-zinc-600" />
                <span className="text-[11px] text-zinc-400 font-medium">Analisando documento...</span>
              </div>
            ) : response ? (
              <div className="whitespace-pre-wrap font-sans prose prose-sm max-w-none">
                {response}
              </div>
            ) : (
              <span className="text-zinc-400 italic">Nenhuma análise executada ainda.</span>
            )}
          </div>
        </div>
      </div>

      <div className="p-4 border-t border-zinc-200 bg-zinc-50/50">
        <div className="flex items-center space-x-2">
          <input
            type="text"
            placeholder="Pergunte sobre esta especificação..."
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleAction("custom");
            }}
            disabled={loading || !docContent}
            className="flex-1 bg-white border border-zinc-200 rounded px-3 py-2 text-xs focus:outline-none focus:border-zinc-400 transition-colors disabled:opacity-60"
          />
          <button
            onClick={() => handleAction("custom")}
            disabled={loading || !docContent || !prompt.trim()}
            className="h-9 w-9 rounded bg-zinc-900 hover:bg-zinc-800 text-white flex items-center justify-center transition-colors disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </div>
    </section>
  );
}
