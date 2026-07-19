import { HttpDocsRepository } from "../adapters/HttpDocsRepository";
import { HttpAiService } from "../adapters/HttpAiService";
import { GetDocsTreeUseCase } from "../../application/useCases/GetDocsTreeUseCase";
import { GetDocContentUseCase } from "../../application/useCases/GetDocContentUseCase";
import { AnalyzeDocUseCase } from "../../application/useCases/AnalyzeDocUseCase";
import { GetCliDocsUseCase } from "../../application/useCases/GetCliDocsUseCase";

export interface DIContainer {
  getDocsTreeUseCase: GetDocsTreeUseCase;
  getDocContentUseCase: GetDocContentUseCase;
  analyzeDocUseCase: AnalyzeDocUseCase;
  getCliDocsUseCase: GetCliDocsUseCase;
}

export function createContainer(): DIContainer {
  const docsRepository = new HttpDocsRepository();
  const aiService = new HttpAiService();

  return {
    getDocsTreeUseCase: new GetDocsTreeUseCase(docsRepository),
    getDocContentUseCase: new GetDocContentUseCase(docsRepository),
    analyzeDocUseCase: new AnalyzeDocUseCase(aiService),
    getCliDocsUseCase: new GetCliDocsUseCase(docsRepository),
  };
}

// Default export of a simple singleton for standard usage,
// although React Context could also be used to inject it.
export const container = createContainer();
