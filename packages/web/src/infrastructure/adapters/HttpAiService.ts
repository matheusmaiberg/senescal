import { IAiService } from "../../domain/ports/IAiService";

export class HttpAiService implements IAiService {
  async analyze(docTitle: string, docContent: string, prompt: string): Promise<string> {
    const res = await fetch("/api/ai/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ docTitle, docContent, prompt })
    });
    if (!res.ok) {
      const errorData = await res.json();
      throw new Error(errorData.error || "Erro ao processar com a inteligência artificial");
    }
    const data = await res.json();
    return data.result;
  }
}
