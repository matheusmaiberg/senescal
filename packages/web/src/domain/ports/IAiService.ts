export interface IAiService {
  analyze(docTitle: string, docContent: string, prompt: string): Promise<string>;
}
