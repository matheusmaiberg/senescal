import { IAiService } from "../../domain/ports/IAiService";

export class AnalyzeDocUseCase {
  constructor(private aiService: IAiService) {}

  async execute(docTitle: string, docContent: string, prompt: string): Promise<string> {
    return this.aiService.analyze(docTitle, docContent, prompt);
  }
}
